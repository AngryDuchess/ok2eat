"use client";
// Photos of one package's label (Figma "Ingredients capture"): from the live camera or the
// gallery. No reading happens here: each shot goes to the review step (LabelView), where the
// shopper proceeds, retakes, or adds another photo when the label wraps around.
/* eslint-disable @next/next/no-img-element -- static SVG icons from public/figma-exports */
import { useEffect, useRef, useState } from "react";
import { fileToJpeg, toJpeg } from "@/lib/image";
import { useCurved } from "./curved";
import { frameSampler } from "./frames";
import { useTorch } from "./torch";
import { FullError } from "./ui";
import { Camera, figmaAsset, Flash } from "./icons";

export const MAX_SHOTS = 6;

type Status = "starting" | "live" | "denied" | "unavailable";
/** The live frame as a helper text (components/frames.ts): only a guide, the shutter always works. */
type Hint = "frame" | "dark" | "moving" | "far" | "ready";

export default function LabelCamera({ shots, onShots, onText, onCurved }: {
  shots: string[];
  onCurved?: () => void; // a bottle or cup is in view: its label wraps around
  onShots: (shots: string[]) => void; // called with the new list after a shot or a gallery pick
  onText?: () => void; // no camera: paste the label text instead
}) {
  const video = useRef<HTMLVideoElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<Status>("starting");
  const [flash, setFlash] = useState(false);
  const [hint, setHint] = useState<Hint>("frame");
  const torch = useTorch();
  const attachTorch = torch.attach;
  const full = shots.length >= MAX_SHOTS;
  const curved = useCurved(video, status === "live");
  useEffect(() => {
    if (curved) onCurved?.();
  }, [curved, onCurved]);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let stopped = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) return setStatus("unavailable");
      try {
        // ask for the camera's full resolution: small print needs it
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment", width: { ideal: 3840 }, height: { ideal: 2160 } }, audio: false,
        });
      } catch (e) {
        return setStatus((e as Error).name === "NotAllowedError" ? "denied" : "unavailable");
      }
      if (stopped || !video.current) return stream.getTracks().forEach((t) => t.stop());
      video.current.srcObject = stream;
      await video.current.play().catch(() => {});
      attachTorch(stream);
      setStatus("live");
    })();
    return () => {
      stopped = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [attachTorch]);

  useEffect(() => {
    if (status !== "live") return;
    const sample = frameSampler();
    let pending: Hint | null = null; // a new hint shows once two frames in a row agree
    let still = 0; // frames in a row without movement
    const timer = setInterval(() => {
      const st = video.current && sample(video.current);
      if (!st) return;
      still = st.motion > 9 ? 0 : still + 1;
      const next: Hint = st.brightness < 50 ? "dark"
        : st.motion > 9 ? "moving"
          : st.edges < 0.035 ? "far"
            : still >= 3 ? "ready" : "frame";
      if (next === pending) setHint(next);
      pending = next;
    }, 300);
    return () => clearInterval(timer);
  }, [status]);

  const take = () => {
    const v = video.current;
    if (!v || !v.videoWidth || full) return;
    setFlash(true);
    setTimeout(() => setFlash(false), 150);
    onShots([...shots, toJpeg(v, v.videoWidth, v.videoHeight)]);
  };

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const added = await Promise.all([...files].slice(0, MAX_SHOTS - shots.length).map(fileToJpeg));
    if (gallery.current) gallery.current.value = "";
    onShots([...shots, ...added]);
  };
  const pick = (
    <>
      <button type="button" onClick={() => gallery.current?.click()} disabled={full}
        className="text-xs text-accent underline disabled:opacity-40">
        Add from gallery
      </button>
      <input ref={gallery} type="file" accept="image/*" multiple hidden onChange={(e) => addFiles(e.target.files)} />
    </>
  );

  if (status === "denied" || status === "unavailable") {
    return (
      <>
        <FullError tone="purple" kicker="Camera unavailable" title="We can’t find your camera" art={<Camera size={38} variant="Bulk" color="#5834cf" aria-hidden="true" />}
          body={status === "denied"
            ? "Camera access is blocked for this page. Allow it in your browser’s site settings, then try again."
            : "Your camera may be turned off or unavailable right now. Check your device settings, then come back and try again."}
          actions={[
            { label: "Try camera again", icon: <Camera size={19} variant="Bulk" color="#5834cf" aria-hidden="true" />, onClick: () => location.reload() },
            { label: "Choose a photo from the gallery", onClick: () => gallery.current?.click() },
            ...(onText ? [{ label: "Paste the label text instead", onClick: onText }] : []),
          ]}
          foot="OK2Eat only uses your camera while you’re scanning." />
        <input ref={gallery} type="file" accept="image/*" multiple hidden onChange={(e) => addFiles(e.target.files)} />
      </>
    );
  }

  return (
    <div className="space-y-4">
      <div className="relative h-[350px] overflow-hidden rounded-3xl bg-accent-soft">
        <video ref={video} muted playsInline className="absolute inset-0 size-full object-cover" />
        <div className="absolute inset-0 bg-[rgba(33,19,51,0.09)]" />
        {flash && <div className="absolute inset-0 bg-white/70" />}
        <img src={figmaAsset("focus-corners")} alt=""
          className="absolute left-1/2 top-[calc(50%+6px)] h-[198px] w-[302px] max-w-[85%] -translate-x-1/2 -translate-y-1/2" />
        <span role="status" aria-live="polite"
          className={`absolute left-1/2 top-5 flex w-max -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-[30px] px-3 py-[7px] text-xs font-medium transition-colors ${
            status === "live" ? CHIP[hint] : "bg-accent-soft text-accent"}`}>
          {status === "live" && hint === "ready"
            ? <span aria-hidden="true" className="text-sm font-bold">✓</span>
            : <Camera size={18} variant="Bulk" aria-hidden="true" />}
          {status === "starting" ? "Starting the camera…"
            : hint === "frame" ? (shots.length ? `Photo ${shots.length + 1}: the rest of the label` : "Fit the full ingredients label")
              : hintText(hint, torch.supported)}
        </span>
        {curved && (
          <p role="status" className={`absolute inset-x-4 rounded-2xl bg-white/95 px-3 py-2 text-center text-xs leading-[17px] text-ink shadow ${
            torch.supported ? "bottom-[66px]" : "bottom-4"}`}>
            <span className="font-semibold text-accent">This looks like a curved package.</span> Take a photo, turn it a
            little, and take another, so we can read the full ingredients list.
          </p>
        )}
        {torch.supported && (
          <button type="button" onClick={torch.toggle}
            className="absolute bottom-5 left-1/2 flex w-max -translate-x-1/2 items-center gap-1.5 rounded-[30px] bg-white px-3.5 py-[9px] text-xs font-medium text-accent">
            <Flash size={16} aria-hidden="true" /> {torch.on ? "Turn off flash" : "Turn on flash"}
          </button>
        )}
      </div>
      <p className="text-center text-xs leading-[18px] text-muted">
        {shots.length ? "Turn the package so the next part of the list is in view." : "Keep all text in frame and avoid glare."}
        <br />Hold steady, then tap the shutter.
      </p>
      <div className="flex flex-col items-center gap-1.5">
        <button type="button" onClick={take} disabled={status !== "live" || full} aria-label="Take photo"
          className="size-16 disabled:opacity-40">
          <img src={figmaAsset("shutter")} alt="" width={64} height={64} />
        </button>
        <p className="text-[11px] text-muted">The ingredients list and the allergen box</p>
        {pick}
      </div>
    </div>
  );
}

const CHIP: Record<Hint, string> = {
  frame: "bg-accent-soft text-accent",
  far: "bg-accent-soft text-accent",
  moving: "bg-accent-soft text-accent",
  dark: "bg-caution-bg text-caution-ink",
  ready: "bg-safe text-white",
};

function hintText(h: Exclude<Hint, "frame">, torch: boolean): string {
  return {
    dark: torch ? "Too dark: turn on the flash" : "Too dark: find more light",
    moving: "Hold still",
    far: "Move closer to the ingredients list",
    ready: "Looks good: take the photo",
  }[h];
}
