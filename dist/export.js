"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.validateFBX = validateFBX;
exports.download = download;
const promises_1 = __importDefault(require("node:fs/promises"));
function validateFBX(bytes) {
    if (!bytes.toString("ascii", 0, 20).startsWith("Kaydara FBX Binary") ||
        !bytes.includes("AnimationCurve") ||
        !bytes.includes("AnimationStack") ||
        bytes.includes("Vertices"))
        throw Error("Expected a binary animated FBX without mesh geometry");
}
async function download(p, file) {
    await p
        .getByRole("button", { name: /^download$/i })
        .first()
        .click();
    const dialog = p.locator(".modal-content:visible");
    await dialog.waitFor();
    for (const pattern of [
        /fbx for unity/i,
        /without skin/i,
        /^30( fps)?$/i,
        /^none$/i,
    ]) {
        const selects = dialog
            .locator("select")
            .filter({ has: p.locator("option").filter({ hasText: pattern }) });
        const value = await selects
            .locator("option")
            .filter({ hasText: pattern })
            .first()
            .getAttribute("value");
        if (value === null)
            throw Error("Unavailable export setting " + pattern);
        await selects.selectOption(value);
    }
    const [fileDownload] = await Promise.all([
        p.waitForEvent("download", { timeout: 120000 }),
        dialog.getByRole("button", { name: /^download$/i }).click(),
    ]);
    await fileDownload.saveAs(file + ".part");
    validateFBX(await promises_1.default.readFile(file + ".part"));
    await promises_1.default.rename(file + ".part", file);
}
