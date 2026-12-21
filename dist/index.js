"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createWorkflows = createWorkflows;
exports.resolveClip = resolveClip;
exports.loadMotion = loadMotion;
exports.cycleEndFrame = cycleEndFrame;
exports.pageWindow = pageWindow;
const record_1 = require("./record");
const export_1 = require("./export");
const promises_1 = __importDefault(require("node:fs/promises"));
const node_path_1 = __importDefault(require("node:path"));
const targetUrl = "https://www.mixamo.com/#/?page=1&type=Motion";
function createWorkflows(sdk) {
    const { z } = sdk.schema;
    const name = z.string().trim().min(1);
    const input = z.union([
        z
            .object({
            query: name,
            limit: z.number().int().min(1).max(10).default(3),
            offset: z.number().int().min(0).default(0),
        })
            .strict(),
        z
            .object({ animationName: name, reference: z.string().optional() })
            .strict(),
    ]);
    const output = z.object({
        summary: name,
        artifactIds: z.array(name),
        clips: z.array(z.object({
            name,
            description: z.string(),
            position: z.number(),
            reference: name,
            duration: z.number(),
            inPlace: z.boolean(),
            artifactId: name,
            format: name.optional(),
            fps: z.number().optional(),
            skin: z.boolean().optional(),
            keyframeReduction: name.optional(),
        })),
    });
    let active = false;
    return [true, false].map((preview) => {
        const id = "navoke.mixamo." + (preview ? "preview" : "download");
        const workflow = {
            manifest: {
                id,
                title: preview
                    ? "Mixamo Preview Animations"
                    : "Mixamo Download Animation",
                description: preview
                    ? "Record matching animations as separate videos"
                    : "Export one animation for Unity without skin",
                category: "mixamo",
                version: "0.1.6",
                concurrency: 1,
                requiresBrowser: true,
                targetUrl,
                uiCapabilities: ["browser.integrated"],
                outputKinds: [preview ? "download" : "model", "json", "screenshot"],
                inputFields: preview
                    ? [
                        { name: "query", type: "text", label: "Search", required: true },
                        {
                            name: "limit",
                            label: "Clips (1–10)",
                            type: "number",
                            defaultValue: 3,
                        },
                        {
                            name: "offset",
                            type: "number",
                            label: "Skip results",
                            defaultValue: 0,
                        },
                    ]
                    : [
                        {
                            name: "animationName",
                            label: "Exact animation name",
                            type: "text",
                            required: true,
                        },
                        {
                            name: "reference",
                            label: "Preview reference (optional)",
                            type: "text",
                        },
                    ],
            },
            inputSchema: input.options[preview ? 0 : 1],
            outputSchema: output,
            async run(data, ctx) {
                while (active) {
                    ctx.signal.throwIfAborted();
                    await new Promise((resolve) => setTimeout(resolve, 250));
                }
                active = true;
                try {
                    const lab = sdk.lab.forProject(ctx.paths.projectDir);
                    const tab = await sdk.browser.acquireManagedPage({
                        paths: ctx.paths,
                        backend: "integrated",
                        url: targetUrl,
                        runId: ctx.runId,
                        workflowId: id,
                        signal: ctx.signal,
                        artifactDir: ctx.artifactDir,
                    });
                    try {
                        lab.attachManagedPage(tab);
                        const p = tab.page;
                        try {
                            const parsed = workflow.inputSchema.parse(data);
                            const result = await execute(p, ctx, parsed, async (message) => tab.recoverVisible(async () => ctx.waitForManualAction(message)));
                            const file = node_path_1.default.join(ctx.artifactDir, "animations.json");
                            await promises_1.default.writeFile(file, JSON.stringify(result, null, 2));
                            result.artifactIds.push((await ctx.addArtifact({
                                kind: "json",
                                name: "animations.json",
                                path: file,
                            })).id);
                            return result;
                        }
                        catch (e) {
                            if (!ctx.signal.aborted &&
                                p.url().startsWith("https://www.mixamo.com/")) {
                                const file = node_path_1.default.join(ctx.artifactDir, "mixamo-error.png");
                                await p
                                    .screenshot({ path: file, timeout: 4000 })
                                    .then(() => ctx.addArtifact({
                                    kind: "screenshot",
                                    path: file,
                                    name: "mixamo-error.png",
                                }))
                                    .catch(() => { });
                            }
                            throw e;
                        }
                    }
                    finally {
                        try {
                            lab.detachManagedPage(tab.id);
                        }
                        finally {
                            await tab.close();
                        }
                    }
                }
                finally {
                    active = false;
                }
            },
        };
        return workflow;
    });
}
const normalize = (s) => s.trim().replace(/\s+/g, " ").toLowerCase();
function resolveClip(cards, name, id) {
    const matches = cards.filter((c) => normalize(c.name) === normalize(name) && (!id || id === c.id));
    if (matches.length !== 1)
        throw Error("Expected one exact match. Specify a preview reference. Candidates " +
            JSON.stringify(matches.length ? matches : cards.slice(0, 5)));
    return matches[0];
}
async function cardsOnPage(p) {
    return p.locator(".product-animation:visible").evaluateAll((items) => items.map((el, index) => ({
        name: el.querySelector(".product-info p")?.textContent?.trim() || "",
        description: el.querySelector(".product-metadata")?.textContent || "",
        id: el
            .querySelector("img[src*='/motions/']")
            ?.getAttribute("src")
            ?.split("/motions/")[1]
            .split("/")[0] || "",
        index,
    })));
}
async function execute(p, ctx, data, manual) {
    const preview = "query" in data;
    const ref = !preview && data.reference ? JSON.parse(data.reference) : null;
    const query = ref?.query ?? (preview ? data.query : data.animationName);
    const start = ref?.offset ?? (preview ? data.offset : 0);
    if (!Number.isSafeInteger(start) ||
        start < 0 ||
        typeof query !== "string" ||
        (ref && !/^\d+$/.test(ref.id)))
        throw Error("Invalid preview reference");
    const count = preview ? data.limit : 1;
    const clips = [];
    const artifactIds = [];
    await ctx.step("Searching Mixamo", 5);
    const search = p.locator('[placeholder="Search"]');
    const challenge = p
        .getByText(/verify (you are|that you are) human|complete the security check/i)
        .first();
    await search.or(challenge).first().waitFor({ timeout: 90000 });
    if (await challenge.isVisible())
        await manual("Complete Mixamo verification and resume.");
    await search.waitFor({ timeout: 90000 });
    if (!preview &&
        (await p
            .getByText(/^log in$/i)
            .first()
            .isVisible())) {
        await manual("Sign in to Adobe in Mixamo, then resume.");
        await p.goto(targetUrl);
        await search.waitFor({ timeout: 90000 });
        if (await p
            .getByText(/^log in$/i)
            .first()
            .isVisible())
            throw Error("Mixamo sign-in required");
    }
    await p.locator(".product-animation").first().waitFor({ state: "attached" });
    const prior = await cardsOnPage(p);
    await search.fill(query);
    await search.press("Enter");
    await p.mouse.click(5, 52); // Dismiss the advanced search overlay outside the results.
    await p.waitForFunction((old) => {
        const titles = Array.from(document.querySelectorAll(".product-animation .product-info p"))
            .map((el) => el.textContent)
            .join("|");
        return ((titles && titles !== old) ||
            /no results|no animations found/i.test(document.body.innerText));
    }, prior.map((c) => c.name).join("|"));
    let offset = 0;
    while (clips.length < count) {
        ctx.signal.throwIfAborted();
        const cards = await cardsOnPage(p);
        if (!cards.length)
            break;
        const picks = preview
            ? pageWindow(cards, start, count, offset)
            : start < offset + cards.length
                ? [resolveClip(cards, data.animationName, ref?.id)]
                : [];
        for (const card of picks) {
            if (!card.name || !card.id)
                throw Error("Missing Mixamo card identity");
            await ctx.step("Loading " + card.name, 10 + Math.floor((80 * clips.length) / count));
            await ctx.pauseIfRequested("Paused before selecting animation");
            const tile = p.locator(".product-animation:visible").nth(card.index);
            if (!(await tile.locator('img[src*="/motions/' + card.id + '/"]').count()))
                throw Error("Search results changed. Search again.");
            await loadMotion(p, async () => {
                await tile.click();
                await p.waitForFunction((title) => document.body.innerText
                    .toLowerCase()
                    .includes("\n" + title + " on "), normalize(card.name));
                if (await p
                    .getByText(/please select a character/i)
                    .first()
                    .isVisible()) {
                    await manual("Select a Mixamo character and resume.");
                }
            });
            const option = p.getByText(/^\s*in place\s*$/i).last();
            const inPlace = await option.isVisible();
            if (inPlace) {
                const check = option
                    .locator("xpath=ancestor-or-self::*[.//input[@type='checkbox']][1]//input[@type='checkbox']")
                    .last();
                if (!(await check.isChecked({ timeout: 3000 }))) {
                    await loadMotion(p, () => option.click());
                    await check.waitFor({ state: "attached" });
                    if (!(await check.isChecked()))
                        throw Error("Could not enable In Place");
                }
            }
            const duration = (await cycleEndFrame(p)) / 30;
            const position = offset + card.index;
            const fileName = card.name.replace(/[^a-z0-9_-]+/gi, "-") +
                "-" +
                card.id +
                (preview ? ".webm" : ".fbx");
            const file = node_path_1.default.join(ctx.artifactDir, fileName);
            await ctx.step((preview ? "Recording " : "Exporting ") + card.name, 15 + Math.floor((80 * clips.length) / count));
            if (preview) {
                const canvas = p.locator("#editor canvas");
                const reset = p.locator('[data-cooltip="Reset Camera"]');
                if (await reset.isVisible())
                    await reset.click();
                await canvas.hover();
                for (let step = 0; step < (inPlace ? 2 : 16); step++) {
                    await p.mouse.wheel(0, 120);
                    await p.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
                }
                await p.mouse.move(0, 0);
                await promises_1.default.writeFile(file, await (0, record_1.record)(p, canvas, Math.max(3.2, duration + 0.75), ctx.signal));
            }
            else
                await (0, export_1.download)(p, file);
            const metadata = {
                name: card.name,
                description: card.description,
                position,
                reference: JSON.stringify({ query, offset: position, id: card.id }),
                duration,
                inPlace,
                ...(preview
                    ? {}
                    : {
                        format: "FBX for Unity",
                        skin: false,
                        fps: 30,
                        keyframeReduction: "None",
                    }),
            };
            const artifact = await ctx.addArtifact({
                kind: preview ? "download" : "model",
                path: file,
                name: fileName,
                mimeType: preview ? "video/webm" : "application/octet-stream",
                metadata,
            });
            artifactIds.push(artifact.id);
            clips.push({ ...metadata, artifactId: artifact.id });
        }
        if (clips.length >= count)
            break;
        const next = p
            .locator(".pagination li.active + li:not(.disabled) a")
            .first();
        if (!(await next.isVisible()))
            break;
        offset += cards.length;
        await next.click();
        await p.waitForFunction((id) => {
            const img = document.querySelector(".product-animation img");
            return img && !img.getAttribute("src")?.includes("/" + id + "/");
        }, cards[0].id);
    }
    if (!preview && !clips.length)
        throw Error("Animation not found");
    return {
        clips,
        artifactIds,
        summary: preview
            ? "Recorded " + clips.length + " Mixamo previews"
            : "Exported " + data.animationName,
    };
}
// The title changes before the previous clip stops. Observe a fresh loading
// transition for both clip selection and the In Place retarget.
async function loadMotion(p, select) {
    const loading = p.locator(".editor-loading-screen");
    await loading.waitFor({ state: "hidden", timeout: 90000 });
    await Promise.all([
        loading.waitFor({ state: "attached", timeout: 30000 }),
        select(),
    ]);
    await loading.waitFor({ state: "hidden", timeout: 90000 });
    await p
        .locator(".playback-frames-current:enabled")
        .waitFor({ timeout: 90000 });
}
// The last frame index grows while the motion streams in. Read it only
// when playback loops, never while the first pass is still buffering.
async function cycleEndFrame(p) {
    const state = await p.evaluateHandle(() => ({ previous: -1 }));
    try {
        const end = await p.waitForFunction((state) => {
            const field = document.querySelector(".playback-frames-current");
            const last = Number(document.querySelector(".playback-frames-total")?.textContent);
            if (!field ||
                field.disabled ||
                !field.value ||
                !Number.isInteger(last) ||
                last < 1 ||
                document.querySelector(".editor-loading-screen")) {
                state.previous = -1;
                return false;
            }
            const current = Number(field.value);
            const looped = current < state.previous && state.previous >= last * 0.75;
            state.previous = current;
            return looped ? last : false;
        }, state, { timeout: 130000 });
        const frames = await end.jsonValue();
        if (!frames || frames > 3600)
            throw Error("Invalid frame count " + frames);
        return frames;
    }
    finally {
        await state.dispose();
    }
}
function pageWindow(cards, start, count, offset) {
    return cards.slice(Math.max(0, start - offset), Math.max(0, start + count - offset));
}
