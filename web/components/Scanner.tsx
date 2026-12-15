"use client";
// Camera barcode scanner. Uses the browser's BarcodeDetector where it exists
// (Chrome on Android/macOS) and otherwise the zxing-wasm ponyfill, whose decoder
// is served from /zxing (scripts/copy-zxing.mjs) so it works offline.
/* eslint-disable @next/next/no-img-element -- static SVG icons from public/figma-exports */
import { useEffect, useRef, useState } from "react";
import { canonicalBarcode, validBarcode } from "@/lib/barcode";
import { frameSampler } from "./frames";
import { useTorch } from "./torch";
import { FullError } from "./ui";
import { Barcode, Camera, figmaAsset, Flash } from "./icons";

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
/** What the live frame looks like (components/frames.ts), as a helper text. */
type Hint = "point" | "closer" | "dark" | "steady" | "found" | "got";

const BARS = 2.2; // stripes this much stronger one way than the other: a barcode is in view
const SLOW_MS = 10_000; // no read by then: suggest the other ways

function hintOf(s: ReturnType<ReturnType<typeof frameSampler>>): Hint | null {
  if (!s) return null;
  if (s.brightness < 45) return "dark";
  if (s.bars.score > BARS) {
    if (s.bars.span < 0.3) return "closer";
    return s.motion > 12 ? "steady" : "found";
  }
  return "point";
}

export default function Scanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<Status>("starting");
  const [typed, setTyped] = useState("");
  const [photoMiss, setPhotoMiss] = useState(false);
  const gallery = useRef<HTMLInputElement>(null);
  const [fallback, setFallback] = useState(false); // no camera: the shopper chose to type the number
  const [hint, setHint] = useState<Hint>("point");
  const [slow, setSlow] = useState(false);
  const torch = useTorch();
  const attachTorch = torch.attach;

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let slowTimer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const sample = frameSampler();
    let pending: Hint | null = null; // a new hint shows once two frames in a row agree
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
      attachTorch(stream);
      const detector = await getDetector();
      setStatus("scanning");
      slowTimer = setTimeout(() => setSlow(true), SLOW_MS);
      let busy = false;
      timer = setInterval(async () => {
        if (busy || stopped || !video.current || video.current.readyState < 2) return;
        busy = true;
        try {
          const next = hintOf(sample(video.current));
          if (next && next === pending) setHint(next);
          pending = next;
          for (const { rawValue } of await detector.detect(video.current)) {
            const code = canonicalBarcode(rawValue);
            if (validBarcode(code)) {
              stopped = true;
              setHint("got");
              navigator.vibrate?.(60);
              setTimeout(() => onCode(code), 350); // let the shopper see it worked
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
      clearTimeout(slowTimer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onCode, attachTorch]);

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

  if ((status === "denied" || status === "unavailable") && !fallback) {
    return (
      <FullError tone="purple" kicker="Camera unavailable" title="We can’t find your camera" art={<Camera size={38} variant="Bulk" color="#5834cf" aria-hidden="true" />}
        body={status === "denied"
          ? "Camera access is blocked for this page. Allow it in your browser’s site settings, then try again."
          : "Your camera may be turned off or unavailable right now. Check your device settings, then come back and try again."}
        actions={[
          { label: "Try camera again", icon: <Camera size={19} variant="Bulk" color="#5834cf" aria-hidden="true" />, onClick: () => location.reload() },
          { label: "Use an ingredients photo", href: "/label" },
          { label: "Type the barcode number", onClick: () => setFallback(true) },
        ]}
        foot="OK2Eat only uses your camera while you’re scanning." />
    );
  }

  return (
    <div className="space-y-4">
      {(status === "starting" || status === "scanning") && (
        <div className="relative h-[366px] overflow-hidden rounded-3xl bg-accent-soft">
          <video ref={video} muted playsInline className="absolute inset-0 size-full object-cover" />
          <div className="absolute inset-0 bg-[rgba(33,19,51,0.14)]" />
          <span role="status" aria-live="polite"
            className={`absolute left-1/2 top-5 flex h-8 w-max -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-[30px] px-3 text-xs font-medium transition-colors ${
              status === "starting" ? "bg-accent-soft text-accent" : CHIP[hint]}`}>
            {hint === "got" && status === "scanning"
              ? <span aria-hidden="true" className="text-sm font-bold">✓</span>
              : <Barcode size={18} />}
            {status === "starting" ? "Starting the camera…" : hintText(hint, torch.supported)}
          </span>
          <div className={`absolute left-1/2 top-[112px] h-[138px] w-[302px] max-w-[85%] -translate-x-1/2 transition-transform duration-300 ${
            found(hint) ? "scale-[1.03]" : ""}`}>
            <img src={figmaAsset("barcode-framing")} alt="" className={`size-full ${found(hint) ? "drop-shadow-[0_0_6px_rgba(88,52,207,0.9)]" : ""}`} />
            {status === "scanning" && hint !== "got" && (
              <span aria-hidden="true" className={`scan-line absolute inset-x-3 h-0.5 rounded-full ${
                hint === "found" ? "scan-line-fast bg-white shadow-[0_0_10px_3px_rgba(255,255,255,0.8)]"
                  : "bg-accent shadow-[0_0_10px_3px_rgba(88,52,207,0.65)]"}`} />
            )}
          </div>
          {torch.supported && (
            <button type="button" onClick={torch.toggle}
              className="absolute bottom-5 left-1/2 flex w-max -translate-x-1/2 items-center gap-1.5 rounded-[30px] bg-white px-3.5 py-2 text-xs font-medium text-accent">
              <Flash size={16} aria-hidden="true" /> {torch.on ? "Turn off flash" : "Turn on flash"}
            </button>
          )}
        </div>
      )}
      <p className="text-center text-xs leading-[18px] text-muted">
        {slow && hint !== "found" && hint !== "got"
          ? "Still not scanning? Tilt the package a little to avoid glare, or type the number below."
          : TIP[hint]}
      </p>
      <details className="text-center text-xs text-muted" open={fallback || slow}>
        <summary className="cursor-pointer list-none underline">Barcode won’t scan?</summary>
        <div className="mt-3 flex gap-2">
          <input
            inputMode="numeric"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submitTyped()}
            placeholder="Type the barcode number"
            className="min-w-0 flex-1 rounded-lg border-[0.5px] border-line bg-white px-3 py-2 text-sm outline-none focus:border-accent"
          />
          <button type="button" onClick={submitTyped} disabled={!typedValid}
            className="rounded-[30px] bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-40">
            Look up
          </button>
        </div>
        <div className="mt-2 flex items-center justify-center gap-3">
          <button type="button" onClick={() => gallery.current?.click()} className="text-accent underline">
            Use a photo of the barcode
          </button>
          <input ref={gallery} type="file" accept="image/*" hidden
            onChange={(e) => { fromPhoto(e.target.files?.[0]); e.target.value = ""; }} />
          {photoMiss && <span className="text-avoid">No barcode found in that photo.</span>}
        </div>
        <button type="button" onClick={onClose} className="mt-2 text-muted underline">Close the camera</button>
      </details>
    </div>
  );
}

const found = (h: Hint) => h === "found" || h === "got";

const CHIP: Record<Hint, string> = {
  point: "bg-accent-soft text-accent",
  closer: "bg-accent-soft text-accent",
  steady: "bg-accent-soft text-accent",
  dark: "bg-caution-bg text-caution-ink",
  found: "bg-accent text-white",
  got: "bg-safe text-white",
};

function hintText(h: Hint, torch: boolean): string {
  return {
    point: "Point at the barcode",
    closer: "Move a little closer",
    dark: torch ? "Too dark: turn on the flash" : "Too dark: find more light",
    steady: "Hold steady",
    found: "Barcode found: hold steady",
    got: "Got it!",
  }[h];
}

const TIP: Record<Hint, string> = {
  point: "Fit the barcode inside the frame. We’ll scan it automatically.",
  closer: "The barcode looks small. Bring the phone closer until it fills the frame.",
  dark: "The picture is too dark to read the bars.",
  steady: "Keep the phone still for a moment.",
  found: "Reading the barcode…",
  got: "Looking up the product…",
};
