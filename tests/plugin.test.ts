import { it, expect } from "vitest";
import { chromium } from "playwright";
import { z } from "zod";
import { createWorkflows, resolveClip } from "../dist/index";
import { record } from "../dist/record";
import { validateFBX } from "../dist/export";
import manifest from "../plugin.json";
it("registers separate workflows and validates inputs", () => {
  const defs = createWorkflows({ schema: { z } });
  expect(defs.map((d) => d.manifest.id)).toEqual(manifest.workflows);
  expect(defs[0].inputSchema.parse({ query: "jump" })).toEqual({
    query: "jump",
    limit: 3,
    offset: 0,
  });
  for (const invalid of [
    { query: " " },
    { query: "x", limit: 11 },
    { query: "x", offset: -1 },
    { animationName: "walk" },
  ])
    expect(defs[0].inputSchema.safeParse(invalid).success).toBe(false);
  expect(defs[1].inputSchema.safeParse({ animationName: "" }).success).toBe(
    false,
  );
});
it("disambiguates titles", () => {
  const clips = [
    { name: "Jump", id: "1" },
    { name: "Jump", id: "2" },
  ];
  expect(() => resolveClip(clips, "jump")).toThrow();
  expect(resolveClip(clips, "JUMP", "2")).toBe(clips[1]);
  expect(() => resolveClip(clips, "Jumping", "2")).toThrow();
});
it("rejects invalid downloads", () => {
  for (const text of [
    "<html>login",
    "Kaydara FBX Binary",
    "Kaydara FBX Binary AnimationCurve AnimationStack Vertices",
  ])
    expect(() => validateFBX(Buffer.from(text))).toThrow();
});
it("records moving canvas frames", async () => {
  const b = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const page = await b.newPage();
    await page.setContent(
      '<canvas></canvas><script>let x=0,c=document.querySelector("canvas").getContext("2d");setInterval(()=>{c.fillStyle=x++%2?"blue":"red";c.fillRect(0,0,100,100)},73)</script>',
    );
    const video = await record(
      page,
      page.locator("canvas"),
      1,
      new AbortController().signal,
    );
    expect(video.readUInt32BE(0)).toBe(0x1a45dfa3);
  } finally {
    await b.close();
  }
}, 20000);
it("sets Unity export controls and waits for the browser download", async () => {
  const { download } = await import("../dist/export.js");
  const b = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  const fs = await import("node:fs/promises");
  await fs.mkdir(".tmp", { recursive: true });
  const file = ".tmp/test.fbx";
  try {
    const page = await b.newPage();
    await page.setContent(`<button>Download</button><div class="modal-content">
 ${["FBX for Unity", "Without Skin", "30", "None"].map((text) => '<select><option>other</option><option value="yes">' + text + "</option></select>").join("")}
 <button onclick="const a=document.createElement('a');a.href='data:application/octet-stream,K a';a.download='clip.fbx';a.click()">Download</button></div>`);
    await expect(download(page, file)).rejects.toThrow("Expected a binary");
    expect(
      await page
        .locator("select")
        .evaluateAll((list) => list.map((el) => el.value)),
    ).toEqual(Array(4).fill("yes"));
  } finally {
    await fs.rm(file + ".part", { force: true });
    await b.close();
  }
}, 15000);
it("selects a window crossing pages", async () => {
  const { pageWindow } = await import("../dist/index.js");
  expect(pageWindow([0, 1, 2], 2, 3, 0)).toEqual([2]);
  expect(pageWindow([3, 4, 5], 2, 3, 3)).toEqual([3, 4]);
  expect(pageWindow([0, 1, 2], 4, 1, 0)).toEqual([]);
});

it("waits for the new motion and its full timeline after a stale playing clip", async () => {
  const { loadMotion, cycleEndFrame } = await import("../dist/index.js");
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const page = await browser.newPage();
    await page.setContent(
      '<input class="playback-frames-current" value="24"><span class="playback-frames-total">28</span>',
    );
    await loadMotion(page, () =>
      page.evaluate(() => {
        const current = document.querySelector<HTMLInputElement>("input")!;
        const total = document.querySelector("span")!;
        current.value = "25";
        setTimeout(() => {
          const loading = document.createElement("div");
          loading.className = "editor-loading-screen";
          document.body.append(loading);
          current.disabled = true;
          total.textContent = "0";
          setTimeout(() => {
            loading.remove();
            current.disabled = false;
            current.value = "1";
            total.textContent = "12";
            let i = 0;
            const samples = [
              [5, 24],
              [14, 32],
              [38, 72],
              [75, 95],
              [94, 95],
              [0, 95],
            ];
            setInterval(() => {
              const [frame, last] = samples[i++ % samples.length];
              current.value = String(frame);
              total.textContent = String(last);
            }, 65);
          }, 250);
        }, 100);
      }),
    );
    expect(await page.locator(".playback-frames-total").textContent()).not.toBe(
      "28",
    );
    expect(await cycleEndFrame(page)).toBe(95);
  } finally {
    await browser.close();
  }
}, 10000);
