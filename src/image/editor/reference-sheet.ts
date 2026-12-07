const SHEET_HEIGHT = 768;
const MAX_TILE_WIDTH = 768;

function load(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("A character reference could not be loaded for the reference sheet."));
    image.src = url;
  });
}

/** Combine character views into one reference image. Qwen 2.1 treats several
 * reference images as panels on some scenes; a single sheet keeps the scene
 * request as one image while preserving all three identity views. */
export async function referenceSheetCanvas(urls: string[]) {
  if (urls.length < 2) throw new Error("A reference sheet needs at least two views.");
  const images = await Promise.all(urls.map(load));
  const tiles = images.map(image => {
    const scale = Math.min(SHEET_HEIGHT / image.naturalHeight, MAX_TILE_WIDTH / image.naturalWidth);
    return {
      image,
      width: Math.max(1, Math.round(image.naturalWidth * scale)),
      height: Math.max(1, Math.round(image.naturalHeight * scale)),
    };
  });
  const canvas = document.createElement("canvas");
  canvas.width = tiles.reduce((total, tile) => total + tile.width, 0);
  canvas.height = Math.max(...tiles.map(tile => tile.height));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The reference sheet could not be created.");
  context.fillStyle = "#e9e9e9";
  context.fillRect(0, 0, canvas.width, canvas.height);
  let x = 0;
  for (const tile of tiles) {
    context.drawImage(tile.image, x, 0, tile.width, tile.height);
    x += tile.width;
  }
  return canvas;
}

/** A character sheet that keeps the photos as they are (user 2026-12-07,): each photographed view in its own
 *  panel, side by side on the sheet's mid-grey backdrop, 16:9, nothing redrawn. Used when the person chooses to keep
 *  a photo instead of having the AI redraw it (src/image/sheet-source.ts). */
export async function photoSheetCanvas(urls: string[], { width = 2560, height = 1440, background = "#808080" } = {}) {
  if (!urls.length) throw new Error("A photo sheet needs at least one photo.");
  const images = await Promise.all(urls.map(load));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The photo sheet could not be created.");
  context.fillStyle = background;
  context.fillRect(0, 0, width, height);
  for (const box of photoSheetLayout(images.map(image => ({ width: image.naturalWidth, height: image.naturalHeight })), width, height)) {
    context.drawImage(images[box.index], box.x, box.y, box.width, box.height);
  }
  return canvas;
}

/** Where each photo sits on the sheet: equal panels side by side, each photo fitted whole inside its panel with a
 *  margin, centred. Pure. */
export function photoSheetLayout(sizes: Array<{ width: number; height: number }>, width: number, height: number) {
  const panel = width / Math.max(1, sizes.length), margin = Math.round(height * 0.04);
  return sizes.map((size, index) => {
    const scale = Math.min((panel - 2 * margin) / Math.max(1, size.width), (height - 2 * margin) / Math.max(1, size.height));
    const w = Math.max(1, Math.round(size.width * scale)), h = Math.max(1, Math.round(size.height * scale));
    return { index, x: Math.round(index * panel + (panel - w) / 2), y: Math.round((height - h) / 2), width: w, height: h };
  });
}
