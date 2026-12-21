"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.record = record;
// Sample the same stream fed to the encoder. A WebGL canvas can be
// present and advancing while its capture stream is entirely black.
async function record(page, canvas, seconds, signal) {
    for (const fallback of [false, true]) {
        signal.throwIfAborted();
        try {
            await canvas.evaluate((source, copy) => {
                const surface = copy ? document.createElement("canvas") : source;
                if (copy) {
                    surface.width = source.width;
                    surface.height = source.height;
                }
                const stream = surface.captureStream(30);
                const recorder = new MediaRecorder(stream, {
                    mimeType: "video/webm;codecs=vp8",
                });
                const chunks = [];
                recorder.ondataavailable = (e) => chunks.push(e.data);
                const finished = new Promise((resolve, reject) => {
                    recorder.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
                    recorder.onerror = () => reject(Error("Video encoder failed"));
                });
                const video = document.createElement("video");
                video.muted = true;
                video.srcObject = stream;
                const sample = document.createElement("canvas");
                sample.width = 96;
                sample.height = 96;
                const ctx = sample.getContext("2d");
                const motion = (async () => {
                    await video.play();
                    const deadline = performance.now() + 5000;
                    let first = "";
                    while (video.srcObject &&
                        !video.ended &&
                        performance.now() < deadline) {
                        ctx.drawImage(video, 0, 0, 96, 96);
                        const frame = sample.toDataURL();
                        if (first && frame !== first) {
                            return true;
                        }
                        first = frame;
                        await new Promise((resolve) => setTimeout(resolve, 100));
                    }
                    return false;
                })().catch(() => false);
                recorder.start(500);
                Object.assign(window, {
                    mixamoCapture: { surface, recorder, finished, stream, motion, video },
                });
            }, fallback);
            const start = Date.now();
            while (Date.now() - start < seconds * 1000) {
                signal.throwIfAborted();
                if (fallback) {
                    const frame = await canvas.screenshot({
                        type: "jpeg",
                        quality: 88,
                        timeout: 4000,
                    });
                    await page.evaluate(async (data) => {
                        const img = new Image();
                        img.src = "data:image/jpeg;base64," + data;
                        await img.decode();
                        const c = window.mixamoCapture.surface;
                        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
                    }, frame.toString("base64"));
                }
                else
                    await page.waitForTimeout(100);
            }
            const encoded = await page.evaluate(async () => {
                const { recorder, finished, motion } = window.mixamoCapture;
                recorder.stop();
                const blob = await finished;
                if (!(await motion))
                    throw Error("No moving frames in preview");
                if (blob.size < 1024)
                    throw Error("Empty WebM");
                return await new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(String(reader.result).split(",")[1]);
                    reader.onerror = reject;
                    reader.readAsDataURL(blob);
                });
            });
            return Buffer.from(encoded, "base64");
        }
        catch (error) {
            if (fallback)
                throw error;
        }
        finally {
            await page
                .evaluate(() => {
                const w = window;
                if (w.mixamoCapture)
                    w.mixamoCapture.video.srcObject = null;
                w.mixamoCapture?.stream
                    .getTracks()
                    .forEach((t) => t.stop());
                delete w.mixamoCapture;
            })
                .catch(() => { });
        }
    }
    throw Error("Recording failed");
}
