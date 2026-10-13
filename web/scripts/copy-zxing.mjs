// Serve the barcode decoder (zxing-wasm) from our own origin, so scanning works
// offline at the demo instead of fetching the .wasm from a CDN.
import { copyFile, mkdir } from "node:fs/promises";

const src = new URL("../node_modules/zxing-wasm/dist/reader/zxing_reader.wasm", import.meta.url);
const dir = new URL("../public/zxing/", import.meta.url);
await mkdir(dir, { recursive: true });
await copyFile(src, new URL("zxing_reader.wasm", dir));
