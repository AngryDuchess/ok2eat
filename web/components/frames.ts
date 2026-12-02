// Live guidance for the cameras (M8): a few cheap measurements of the video frame, taken
// on a small copy (about 160 px wide) several times a second. No model, nothing leaves the
// phone. The barcode scanner and the label camera turn them into helper texts.

export interface FrameStats {
  /** mean brightness, 0–255 */
  brightness: number;
  /** mean change from the previous frame, 0–255: the phone is moving */
  motion: number;
  /** share of pixels on a strong edge (print, text), 0–1 */
  edges: number;
  /** barcode-likeness of the centre: stripes in one direction; `span` is their width as a share of the centre */
  bars: { score: number; span: number };
}

const W = 160;

/** A sampler keeps the previous frame, for `motion`. */
export function frameSampler() {
  let canvas: HTMLCanvasElement | null = null;
  let prev: Uint8ClampedArray | null = null;
  return (video: HTMLVideoElement): FrameStats | null => {
    if (!video.videoWidth || video.readyState < 2) return null;
    const h = Math.round((W * video.videoHeight) / video.videoWidth);
    canvas ??= document.createElement("canvas");
    if (canvas.width !== W || canvas.height !== h) {
      canvas.width = W;
      canvas.height = h;
      prev = null;
    }
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, W, h);
    const rgba = ctx.getImageData(0, 0, W, h).data;
    const g = new Uint8ClampedArray(W * h);
    for (let i = 0; i < g.length; i++) g[i] = (rgba[i * 4] * 77 + rgba[i * 4 + 1] * 150 + rgba[i * 4 + 2] * 29) >> 8;

    let sum = 0;
    let moved = 0;
    let strong = 0;
    for (let i = 0; i < g.length; i++) {
      sum += g[i];
      if (prev) moved += Math.abs(g[i] - prev[i]);
    }
    for (let y = 0; y < h - 1; y++) {
      for (let x = 0; x < W - 1; x++) {
        const i = y * W + x;
        if (Math.abs(g[i + 1] - g[i]) + Math.abs(g[i + W] - g[i]) > 48) strong++;
      }
    }
    const motion = prev ? moved / g.length : 0;
    prev = g;
    return {
      brightness: sum / g.length,
      motion,
      edges: strong / ((W - 1) * (h - 1)),
      bars: stripes(g, W, h),
    };
  };
}

/** Barcode bars change sharply across the stripes and hardly along them. Measured in the
 *  centre (where the on-screen frame is), both ways round in case the package is sideways. */
function stripes(g: Uint8ClampedArray, w: number, h: number): { score: number; span: number } {
  const x0 = Math.round(w * 0.1), x1 = Math.round(w * 0.9);
  const y0 = Math.round(h * 0.3), y1 = Math.round(h * 0.7);
  const cols = new Float32Array(x1 - x0);
  const rows = new Float32Array(y1 - y0);
  let gx = 0, gy = 0;
  for (let y = y0; y < y1 - 1; y++) {
    for (let x = x0; x < x1 - 1; x++) {
      const i = y * w + x;
      const dx = Math.abs(g[i + 1] - g[i]);
      const dy = Math.abs(g[i + w] - g[i]);
      gx += dx;
      gy += dy;
      cols[x - x0] += dx;
      rows[y - y0] += dy;
    }
  }
  const n = (x1 - x0) * (y1 - y0);
  gx /= n;
  gy /= n;
  const upright = gx >= gy;
  const score = (upright ? gx : gy) < 6 ? 0 : (upright ? gx : gy) / (Math.min(gx, gy) + 1);
  // the stripes' extent: where the profile across them is well above its mean
  const profile = upright ? cols : rows;
  const mean = profile.reduce((a, b) => a + b, 0) / profile.length;
  let first = -1, last = -1;
  for (let i = 0; i < profile.length; i++) {
    if (profile[i] > mean * 0.9) {
      if (first < 0) first = i;
      last = i;
    }
  }
  return { score, span: first < 0 ? 0 : (last - first + 1) / profile.length };
}
