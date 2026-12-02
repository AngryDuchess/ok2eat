// "Turn on flash": the camera torch, where the browser exposes it (Chrome on Android).
import { useCallback, useState } from "react";

type TorchTrack = Omit<MediaStreamTrack, "getCapabilities"> & {
  getCapabilities?: () => { torch?: boolean };
  applyConstraints: MediaStreamTrack["applyConstraints"];
};

export function useTorch() {
  const [track, setTrack] = useState<TorchTrack | null>(null);
  const [on, setOn] = useState(false);
  const attach = useCallback((stream: MediaStream | null) => {
    const t = (stream?.getVideoTracks()[0] ?? null) as TorchTrack | null;
    setTrack(t?.getCapabilities?.().torch ? t : null);
    setOn(false);
  }, []);
  const toggle = useCallback(() => {
    if (!track) return;
    const next = !on;
    track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] }).then(() => setOn(next), () => {});
  }, [track, on]);
  return { supported: !!track, on, attach, toggle };
}
