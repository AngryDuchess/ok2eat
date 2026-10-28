"use client";
// Camera barcode scanner. Uses the browser's BarcodeDetector where it exists
// (Chrome on Android/macOS) and otherwise the zxing-wasm ponyfill, whose decoder
// is served from /zxing (scripts/copy-zxing.mjs) so it works offline.
import { useEffect, useRef, useState } from "react";
import { canonicalBarcode, validBarcode } from "@/lib/barcode";

const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e"];

interface Detector {
  detect(source: HTMLVideoElement | ImageBitmap): Promise<{ rawValue: string }[]>;
}

let detectorPromise: Promise<Detector> | null = null;
const getDetector = () => (detectorPromise ??= makeDetector().catch((e) => {
  detectorPromise = null; // allow a retry
  throw e;
}));

async function makeDetector(): Promise<Detector> {
  const native = (globalThis as { BarcodeDetector?: { new (o: object): Detector;
    getSupportedFormats(): Promise<string[]> } }).BarcodeDetector;
  if (native && (await native.getSupportedFormats()).includes("ean_13")) {
    return new native({ formats: FORMATS });
  }
  const { BarcodeDetector, prepareZXingModule } = await import("barcode-detector/ponyfill");
  prepareZXingModule({
    overrides: { locateFile: (path: string, prefix: string) =>
      path.endsWith(".wasm") ? `/zxing/${path}` : prefix + path },
  });
  return new BarcodeDetector({ formats: FORMATS as never });
}

type Status = "starting" | "scanning" | "denied" | "unavailable";

export default function Scanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<Status>("starting");
  const [typed, setTyped] = useState("");
  const [photoMiss, setPhotoMiss] = useState(false);
  const gallery = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let stopped = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus("unavailable"); // e.g. a phone on plain http (camera needs https or localhost)
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" }, audio: false,
        });
      } catch (e) {
        setStatus((e as Error).name === "NotAllowedError" ? "denied" : "unavailable");
        return;
      }
      if (stopped || !video.current) return;
      video.current.srcObject = stream;
      await video.current.play().catch(() => {});
      const detector = await getDetector();
      setStatus("scanning");
      let busy = false;
      timer = setInterval(async () => {
        if (busy || stopped || !video.current || video.current.readyState < 2) return;
        busy = true;
        try {
          for (const { rawValue } of await detector.detect(video.current)) {
            const code = canonicalBarcode(rawValue);
            if (validBarcode(code)) {
              stopped = true;
              onCode(code);
              break;
            }
          }
        } catch {
          // a frame that can't be decoded; try the next one
        } finally {
          busy = false;
        }
      }, 250);
    })();
    return () => {
      stopped = true;
      clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onCode]);

  const submitTyped = () => {
    const code = canonicalBarcode(typed);
    if (validBarcode(code)) onCode(code);
  };
  const typedValid = validBarcode(canonicalBarcode(typed));

  /** A photo of the barcode from the gallery, for when the live camera can't focus or isn't there. */
  const fromPhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhotoMiss(false);
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      const found = await (await getDetector()).detect(bitmap).finally(() => bitmap.close());
      const code = found.map((f) => canonicalBarcode(f.rawValue)).find(validBarcode);
      if (code) return onCode(code);
    } catch {
      // not an image the browser can decode
    }
    setPhotoMiss(true);
  };

  return (
    <div className="space-y-3 rounded-lg border border-line p-4">
      <div className="flex items-center justify-between">
        <h2 className="font-bold text-navy">Scan a barcode <span className="font-normal text-muted">바코드</span></h2>
        <button type="button" onClick={onClose} className="text-sm text-muted hover:text-ink">Close</button>
      </div>
      {(status === "starting" || status === "scanning") && (
        <div className="relative overflow-hidden rounded-md bg-black">
          <video ref={video} muted playsInline className="aspect-[4/3] w-full object-cover" />
          <div className="pointer-events-none absolute inset-x-8 top-1/2 h-24 -translate-y-1/2 rounded border-2 border-white/80" />
          <p className="absolute inset-x-0 bottom-2 text-center text-xs text-white/90">
            {status === "starting" ? "Starting the camera…" : "Hold the barcode inside the frame"}
          </p>
        </div>
      )}
      {status === "denied" && (
        <p className="text-sm text-avoid">Camera access was blocked. Allow it in the browser, or type the number below.</p>
      )}
      {status === "unavailable" && (
        <p className="text-sm text-muted">
          No camera available here (on a phone the page must be opened over https). Type the number below.
        </p>
      )}
      <div className="flex gap-2">
        <input
          inputMode="numeric"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submitTyped()}
          placeholder="Or type the barcode number"
          className="min-w-0 flex-1 rounded-lg border border-line px-3 py-2 outline-none focus:border-accent"
        />
        <button
          type="button"
          onClick={submitTyped}
          disabled={!typedValid}
          className="rounded-lg bg-accent px-4 py-2 font-semibold text-white disabled:opacity-40"
        >
          Look up
        </button>
      </div>
      <div className="flex items-center gap-3 text-sm">
        <button type="button" onClick={() => gallery.current?.click()} className="text-accent hover:underline">
          Use a photo of the barcode
        </button>
        <input ref={gallery} type="file" accept="image/*" hidden
          onChange={(e) => { fromPhoto(e.target.files?.[0]); e.target.value = ""; }} />
        {photoMiss && <span className="text-avoid">No barcode found in that photo.</span>}
      </div>
    </div>
  );
}
