// Serve the camera helpers from our own origin, so they work offline at the demo:
// the barcode decoder (zxing-wasm) and, for the label camera's curved-package hint (M8),
// the MediaPipe vision runtime and its object detector (EfficientDet-Lite0, Apache-2.0),
// downloaded once from Google's model storage.
import { access, copyFile, mkdir, writeFile } from "node:fs/promises";

const zxing = new URL("../public/zxing/", import.meta.url);
await mkdir(zxing, { recursive: true });
await copyFile(new URL("../node_modules/zxing-wasm/dist/reader/zxing_reader.wasm", import.meta.url),
  new URL("zxing_reader.wasm", zxing));

const mp = new URL("../public/mediapipe/", import.meta.url);
await mkdir(mp, { recursive: true });
for (const f of ["vision_wasm_internal.js", "vision_wasm_internal.wasm"]) {
  await copyFile(new URL(`../node_modules/@mediapipe/tasks-vision/wasm/${f}`, import.meta.url), new URL(f, mp));
}
const MODEL = "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite";
const model = new URL("efficientdet_lite0.tflite", mp);
try {
  await access(model);
} catch {
  try {
    const r = await fetch(MODEL);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    await writeFile(model, Buffer.from(await r.arrayBuffer()));
    console.log("downloaded the object detector model");
  } catch (e) {
    // offline: the label camera works without the curved-package hint
    console.warn(`object detector model not downloaded (${e.message}); the curved-package hint is off`);
  }
}
