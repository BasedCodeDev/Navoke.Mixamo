import type { Page } from "playwright";
import fs from "node:fs/promises";
export function validateFBX(bytes: Buffer) {
  if (
    !bytes.toString("ascii", 0, 20).startsWith("Kaydara FBX Binary") ||
    !bytes.includes("AnimationCurve") ||
    !bytes.includes("AnimationStack") ||
    bytes.includes("Vertices")
  )
    throw Error("Expected a binary animated FBX without mesh geometry");
}
export async function download(p: Page, file: string) {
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
    if (value === null) throw Error("Unavailable export setting " + pattern);
    await selects.selectOption(value);
  }
  const [fileDownload] = await Promise.all([
    p.waitForEvent("download", { timeout: 120000 }),
    dialog.getByRole("button", { name: /^download$/i }).click(),
  ]);
  await fileDownload.saveAs(file + ".part");
  validateFBX(await fs.readFile(file + ".part"));
  await fs.rename(file + ".part", file);
}
