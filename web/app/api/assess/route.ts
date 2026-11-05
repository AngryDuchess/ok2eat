import { callService, reportsFor } from "@/lib/server/label";
import type { LabelResult } from "@/lib/types";

// Label text is parsed and assessed by the Python service (pipeline/src/serve.py):
// the parser exists only in Python. Start it with `cd pipeline && python -m src.serve`.
const MAX_TEXT = 20_000;

/** POST {text} → LabelResult; 503 when the assess service isn't running. */
export async function POST(request: Request) {
  let text: unknown;
  try {
    text = (await request.json()).text;
  } catch {
    return Response.json({ error: "expected JSON {text}" }, { status: 400 });
  }
  if (typeof text !== "string" || !text.trim()) return Response.json({ error: "text is empty" }, { status: 400 });
  if (text.length > MAX_TEXT) return Response.json({ error: "text is too long" }, { status: 413 });

  // unknown ingredients may be described by the model first (LEARN_BUDGET, 40 s)
  const r = await callService("/assess", { text }, 60_000);
  if (!r) return Response.json({ error: "service" }, { status: 503 });
  if (r === "timeout") return Response.json({ error: "service: no answer" }, { status: 502 });
  if (!r.ok) return Response.json({ error: `service: HTTP ${r.status}` }, { status: 502 });
  const result = (await r.json()) as Omit<LabelResult, "reports">;
  return Response.json({ ...result, reports: reportsFor(result.label) } satisfies LabelResult);
}
