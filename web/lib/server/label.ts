// Shared by app/api/assess and app/api/read: both forward to the Python assess
// service (pipeline/src/serve.py), the only place label text is parsed.
import { lookupReport } from "./db";
import type { LabelRead, LabelResult } from "../types";

export const SERVICE = process.env.ASSESS_URL ?? "http://127.0.0.1:8765";

/** POSTs JSON to the service; undefined when it isn't running. */
export async function callService(path: string, body: unknown, timeoutMs: number): Promise<Response | undefined> {
  try {
    return await fetch(`${SERVICE}${path}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return undefined;
  }
}

/** Each printed report number and the records it reaches. */
export function reportsFor(label: LabelRead): LabelResult["reports"] {
  return label.reportNumbers.map((no) => ({
    no,
    products: lookupReport(no).map((p) => ({
      id: p.id, name: p.name, maker: p.maker, category: p.category, source: p.source ?? "c002",
    })),
  }));
}
