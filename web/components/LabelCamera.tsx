"use client";
// Photos of one package's label: from the live camera or the gallery, several
// shots when the label wraps around. No reading happens here: the shopper
// takes the photos, then asks for them to be read (no OCR on every frame).
import { useEffect, useRef, useState } from "react";
import { fileToJpeg, toJpeg } from "@/lib/image";

export const MAX_SHOTS = 6;

type Status = "starting" | "live" | "denied" | "unavailable";

export default function LabelCamera({ shots, onShots, onRead }: {
  shots: string[];
  onShots: (shots: string[]) => void;
  onRead: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<Status>("starting");
  const [flash, setFlash] = useState(false);
  const full = shots.length >= MAX_SHOTS;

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
      setStatus("live");
    })();
    return () => {
      stopped = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const take = () => {
    const v = video.current;
    if (!v || !v.videoWidth || full) return;
    onShots([...shots, toJpeg(v, v.videoWidth, v.videoHeight)]);
    setFlash(true);
    setTimeout(() => setFlash(false), 150);
  };

  const addFiles = async (files: FileList | null) => {
    if (!files) return;
    const added = await Promise.all([...files].slice(0, MAX_SHOTS - shots.length).map(fileToJpeg));
    onShots([...shots, ...added]);
    if (gallery.current) gallery.current.value = "";
  };

  return (
    <div className="space-y-3 rounded-lg border border-line p-4">
      {(status === "starting" || status === "live") && (
        <div className="relative overflow-hidden rounded-md bg-black">
          <video ref={video} muted playsInline className="aspect-[3/4] max-h-[60vh] w-full object-cover" />
          {flash && <div className="absolute inset-0 bg-white/70" />}
          <p className="absolute inset-x-0 top-2 text-center text-xs text-white/90">
            {status === "starting" ? "Starting the camera…"
              : "Fill the frame with the ingredient list (원재료명) and the allergen box (…함유)"}
          </p>
          <button
            type="button"
            onClick={take}
            disabled={status !== "live" || full}
            aria-label="Take photo"
            className="absolute bottom-3 left-1/2 h-16 w-16 -translate-x-1/2 rounded-full border-4 border-white bg-white/30 disabled:opacity-40"
          />
        </div>
      )}
      {status === "denied" && (
        <p className="text-sm text-avoid">Camera access was blocked. Allow it in the browser, or add photos from the gallery.</p>
      )}
      {status === "unavailable" && (
        <p className="text-sm text-muted">
          No camera available here (on a phone the page must be opened over https). Add photos from the gallery.
        </p>
      )}

      {shots.length > 0 && (
        <ul className="flex gap-2 overflow-x-auto">
          {shots.map((s, i) => (
            <li key={s.slice(-40) + i} className="relative shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element -- local data URL */}
              <img src={s} alt={`Photo ${i + 1}`} className="h-20 w-16 rounded border border-line object-cover" />
              <button
                type="button"
                onClick={() => onShots(shots.filter((_, j) => j !== i))}
                aria-label={`Remove photo ${i + 1}`}
                className="absolute -right-1.5 -top-1.5 h-5 w-5 rounded-full bg-ink text-xs leading-5 text-white"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => gallery.current?.click()}
          disabled={full}
          className="rounded-lg border border-line px-3 py-2 text-sm font-semibold text-ink hover:border-accent disabled:opacity-40"
        >
          Add from gallery
        </button>
        <input ref={gallery} type="file" accept="image/*" multiple hidden onChange={(e) => addFiles(e.target.files)} />
        <button
          type="button"
          onClick={onRead}
          disabled={!shots.length}
          className="flex-1 rounded-lg bg-accent px-4 py-2 font-semibold text-white hover:bg-navy disabled:opacity-40"
        >
          {shots.length ? `Read label (${shots.length} photo${shots.length === 1 ? "" : "s"})` : "Take a photo first"}
        </button>
      </div>
      <p className="text-xs text-muted">
        {shots.length > 0 && !full && "Label wraps around the package? Take another photo of the rest. "}
        Photos are sent to Google Gemini to read the text; our rules make the decision.
      </p>
    </div>
  );
}
