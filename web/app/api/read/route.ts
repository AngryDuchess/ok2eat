import { callService, reportsFor } from "@/lib/server/label";
import type { PhotoResult } from "@/lib/types";

// Label photos → Gemini transcription → the same parser and rules as /api/assess
// (pipeline/src/serve.py POST /read). The browser scales photos down first.
const MAX_IMAGES = 6;
const MAX_CHARS = 20 * 1024 * 1024;
// The service gives up after READ_BUDGET (120 s, pipeline/src/serve.py), then may spend
// LEARN_BUDGET (40 s) on unknown ingredients; wait a little longer so its answer (or its
// "busy") arrives instead of a dropped connection.
export const maxDuration = 180;

/** POST {images: [base64 JPEG]} → PhotoResult; 503 service down,
 *  502 {error: "busy"} model overloaded or too slow, 502 {error: "model"} model unreachable. */
export async function POST(request: Request) {
  let images: unknown;
  try {
    images = (await request.json()).images;
  } catch {
    return Response.json({ error: "expected JSON {images}" }, { status: 400 });
  }
  if (!Array.isArray(images) || !images.length || images.length > MAX_IMAGES ||
      !images.every((i) => typeof i === "string")) {
    return Response.json({ error: `1 to ${MAX_IMAGES} photos` }, { status: 400 });
  }
  if (images.reduce((n: number, i: string) => n + i.length, 0) > MAX_CHARS) {
    return Response.json({ error: "photos are too large" }, { status: 413 });
  }

  const r = await callService("/read", { images }, maxDuration * 1000);
  if (r === "timeout") return Response.json({ error: "busy" }, { status: 502 });
  if (!r) return Response.json({ error: "service" }, { status: 503 });
  if (r.status === 502) {
    const busy = ((await r.json()) as { error?: string }).error === "busy";
    return Response.json({ error: busy ? "busy" : "model" }, { status: 502 });
  }
  if (r.status === 400) return Response.json(await r.json(), { status: 400 }); // e.g. not a photo
  if (!r.ok) return Response.json({ error: `service: HTTP ${r.status}` }, { status: 502 });
  const result = (await r.json()) as Omit<PhotoResult, "reports">;
  return Response.json({ ...result, reports: reportsFor(result.label) } satisfies PhotoResult);
}
