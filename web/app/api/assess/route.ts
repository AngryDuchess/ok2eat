import { lookupReport } from "@/lib/server/db";
import type { LabelResult } from "@/lib/types";

// Label text is parsed and assessed by the Python service (pipeline/src/serve.py):
// the parser exists only in Python. Start it with `cd pipeline && python -m src.serve`.
const SERVICE = process.env.ASSESS_URL ?? "http://127.0.0.1:8765";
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

  let r: Response;
  try {
    r = await fetch(`${SERVICE}/assess`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }), signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return Response.json({ error: "service" }, { status: 503 });
  }
  if (!r.ok) return Response.json({ error: `service: HTTP ${r.status}` }, { status: 502 });
  const result = (await r.json()) as Omit<LabelResult, "reports">;

  const reports = result.label.reportNumbers.map((no) => ({
    no,
    products: lookupReport(no).map((p) => ({
      id: p.id, name: p.name, maker: p.maker, category: p.category, source: p.source ?? "c002",
    })),
  }));
  return Response.json({ ...result, reports } satisfies LabelResult);
}
