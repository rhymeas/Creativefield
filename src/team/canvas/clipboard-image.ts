/** Copies a Canvas picture onto the OS clipboard as real PNG bytes while keeping an optional
 *  CreativeField marker so pasting right back into Canvas duplicates the board card. */
export const WEB_CANVAS_CLIP_MIME = "web application/x-creativefield-canvas";

export async function imagePngBlob(imageUrl: string, fetchImpl: typeof fetch = fetch): Promise<Blob> {
  const response = await fetchImpl(imageUrl, { credentials: "same-origin" });
  if (!response.ok) throw new Error(`Could not load image (${response.status})`);
  const blob = await response.blob();
  if (blob.type === "image/png") return blob;
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas context unavailable");
    context.drawImage(bitmap, 0, 0);
    return await canvas.convertToBlob({ type: "image/png" });
  } finally {
    bitmap.close();
  }
}

export type ClipboardImageDeps = {
  clipboard?: Pick<Clipboard, "write">;
  ClipboardItemCtor?: typeof ClipboardItem;
  fetchImpl?: typeof fetch;
};

/** Writes a PNG image onto the OS clipboard immediately (passing the Blob promise straight into
 *  ClipboardItem keeps Chromium's user activation alive across the async fetch). */
export async function writeImageToClipboard(
  imageUrl: string,
  canvasToken?: string,
  deps: ClipboardImageDeps = {},
): Promise<boolean> {
  const clipboard = deps.clipboard ?? (typeof navigator !== "undefined" ? navigator.clipboard : undefined);
  const Item = deps.ClipboardItemCtor ?? (typeof ClipboardItem !== "undefined" ? ClipboardItem : undefined);
  if (!clipboard?.write || !Item) return false;
  const pngPromise = imagePngBlob(imageUrl, deps.fetchImpl);
  if (canvasToken) {
    try {
      await clipboard.write([
        new Item({
          "image/png": pngPromise,
          [WEB_CANVAS_CLIP_MIME]: new Blob([canvasToken], { type: "text/plain" }),
        }),
      ]);
      return true;
    } catch {
      // Some browsers reject custom "web " MIME types; retry with standard PNG only.
    }
  }
  try {
    await clipboard.write([new Item({ "image/png": pngPromise })]);
    return true;
  } catch {
    return false;
  }
}
