"use client";
// Curved packages on the label camera (M8): MediaPipe's object detector (EfficientDet-Lite0,
// COCO classes, Apache-2.0) runs on the phone and spots a bottle, cup or bowl, whose label
// wraps around and rarely fits one photo. Served from /mediapipe (scripts/copy-zxing.mjs);
// loaded only once the camera is live. Nothing leaves the phone. If the model can't load,
// the camera works as before and the reader's own check (list_continues) still applies.
import { useEffect, useState, type RefObject } from "react";

const CURVED = ["bottle", "cup", "bowl", "wine glass", "vase"];
const MIN_WIDTH = 0.2; // share of the frame: the object the shopper is pointing at, not one in the background
const EVERY_MS = 600;
const HITS = 2; // frames in a row before the hint shows

interface Detector {
  detectForVideo(video: HTMLVideoElement, ts: number): {
    detections: { categories: { categoryName: string; score: number }[]; boundingBox?: { width: number } }[];
  };
  close(): void;
}

let detectorPromise: Promise<Detector> | null = null;
function getDetector(): Promise<Detector> {
  detectorPromise ??= (async () => {
    const { FilesetResolver, ObjectDetector } = await import("@mediapipe/tasks-vision");
    const files = await FilesetResolver.forVisionTasks("/mediapipe");
    // CPU: the GPU delegate returned no detections in testing (2026-12-02), and one frame
    // every EVERY_MS is light enough. 0.3: lower scores flagged pouches as cups and still
    // missed close-up bottles, so the hint stays rare and right; the reader check covers the rest.
    return (await ObjectDetector.createFromOptions(files, {
      baseOptions: { modelAssetPath: "/mediapipe/efficientdet_lite0.tflite", delegate: "CPU" },
      runningMode: "VIDEO", scoreThreshold: 0.3, maxResults: 3, categoryAllowlist: CURVED,
    })) as unknown as Detector;
  })().catch((e) => {
    detectorPromise = null;
    throw e;
  });
  return detectorPromise;
}

/** True once a curved package has been seen in the live camera (stays true for this camera). */
export function useCurved(video: RefObject<HTMLVideoElement | null>, live: boolean): boolean {
  const [curved, setCurved] = useState(false);
  useEffect(() => {
    if (!live || curved) return;
    let stopped = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    let hits = 0;
    getDetector().then((d) => {
      if (stopped) return;
      timer = setInterval(() => {
        const v = video.current;
        if (!v || v.readyState < 2 || !v.videoWidth) return;
        try {
          const { detections } = d.detectForVideo(v, performance.now());
          const big = detections.some((x) => (x.boundingBox?.width ?? 0) / v.videoWidth >= MIN_WIDTH);
          hits = big ? hits + 1 : 0;
          if (hits >= HITS) {
            clearInterval(timer);
            setCurved(true);
          }
        } catch {
          // a frame the detector couldn't take; try the next
        }
      }, EVERY_MS);
    }, () => undefined); // no model (offline, old phone): no hint
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [video, live, curved]);
  return curved;
}
