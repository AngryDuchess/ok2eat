// Label photos are scaled down in the browser before upload: phone photos are
// 3–5 MB, and the reader gets them at 2400 px on the long side anyway (the size
// the benchmark used, pipeline/src/label_vision.py --long-side).
export const LONG_SIDE = 2400;

/** Draws a frame or image at most LONG_SIDE px on its long side → JPEG data URL. */
export function toJpeg(source: CanvasImageSource, width: number, height: number): string {
  const scale = Math.min(1, LONG_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.9);
}

/** A photo file (camera roll or gallery), upright → JPEG data URL. */
export async function fileToJpeg(file: File): Promise<string> {
  // createImageBitmap applies the EXIF orientation, so phone photos come out upright
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    return toJpeg(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}
