import { ProductImage } from '@packages/domain-catalog';

/**
 * Turning a photo on the till into an item picture, with no network.
 *
 * A shop on a slow connection cannot upload a 4 MB phone photo, and an offline
 * install cannot upload anything at all. So the picture is captured on the device
 * and stored as an image data URI inside the product record, which syncs with the
 * rest of the record when the device next reaches the server.
 *
 * The budget is the same one the API enforces (ProductImage.MAX_DATA_URI_LENGTH,
 * 512 KB of base64). To stay inside it the image is redrawn to a till-sized
 * bitmap — 512 px on the long edge, which is more than a catalog tile or a receipt
 * preview ever shows — and re-encoded as JPEG. If the result is still too large the
 * long edge steps down and it is re-encoded, down to 160 px, and then it is refused
 * rather than stored oversized.
 */
export const MAX_LONG_EDGE = 512;
export const MIN_LONG_EDGE = 160;
export const JPEG_QUALITY = 0.8;

export type ProductImageResult =
  | { ok: true; imageUrl: string }
  | { ok: false; reason: string };

/** The next long edge to try after one that produced an image over budget. */
export function nextLongEdge(current: number): number | null {
  const next = Math.floor(current * 0.75);
  return next >= MIN_LONG_EDGE ? next : null;
}

/** Whether an encoded data URI is inside the budget the API accepts. */
export function withinBudget(dataUri: string): boolean {
  return dataUri.length <= ProductImage.MAX_DATA_URI_LENGTH;
}

/** Scales a source size down so its long edge is at most `longEdge`. */
export function scaledSize(
  width: number,
  height: number,
  longEdge: number,
): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= longEdge) return { width, height };
  const ratio = longEdge / longest;
  return { width: Math.round(width * ratio), height: Math.round(height * ratio) };
}

/** Reads a file the person picked and returns a product image, or why it cannot. */
export async function readProductImage(file: File): Promise<ProductImageResult> {
  if (!file.type.startsWith('image/')) {
    return { ok: false, reason: 'the file is not an image' };
  }

  const bitmap = await loadBitmap(file);
  if (!bitmap) return { ok: false, reason: 'the image could not be read' };

  let longEdge = MAX_LONG_EDGE;
  while (true) {
    const { width, height } = scaledSize(bitmap.width, bitmap.height, longEdge);
    const dataUri = drawToDataUri(bitmap.source, width, height);
    if (dataUri && withinBudget(dataUri)) {
      // The same value object the API validates with, so a picture that passes
      // here cannot be refused on the way out.
      const parsed = ProductImage.parse(dataUri);
      if (parsed.ok) return { ok: true, imageUrl: parsed.image.value as string };
      return { ok: false, reason: parsed.reason };
    }

    const next = nextLongEdge(longEdge);
    if (next === null) {
      return { ok: false, reason: 'the image is too large; try a smaller or simpler photo' };
    }
    longEdge = next;
  }
}

interface LoadedBitmap {
  source: CanvasImageSource;
  width: number;
  height: number;
}

async function loadBitmap(file: File): Promise<LoadedBitmap | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return { source: bitmap, width: bitmap.width, height: bitmap.height };
    } catch {
      return null;
    }
  }

  // Fallback for a WebView without createImageBitmap: an <img> over an object URL.
  if (typeof document === 'undefined') return null;
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ source: image, width: image.naturalWidth, height: image.naturalHeight });
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    image.src = url;
  });
}

function drawToDataUri(source: CanvasImageSource, width: number, height: number): string | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  // JPEG has no alpha: a transparent PNG would come out black without a matte.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(source, 0, 0, width, height);
  return canvas.toDataURL('image/jpeg', JPEG_QUALITY);
}
