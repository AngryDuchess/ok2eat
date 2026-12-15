import { after } from "next/server";
import { canonicalBarcode, validBarcode } from "@/lib/barcode";
import { identify, keepForReview, type Identity } from "@/lib/identity";
import { lookupBarcode, lookupReport } from "@/lib/server/db";
import { callService, reportsFor } from "@/lib/server/label";
import { allowed } from "@/lib/server/limit";
import { openFoodFacts } from "@/lib/server/openfoodfacts";
import { checkScan } from "@/lib/server/review";
import { saveScan } from "@/lib/server/scans";
import type { PhotoResult, ReadFields } from "@/lib/types";

// Label photos → Gemini transcription → the same parser and rules as /api/assess
// (pipeline/src/serve.py POST /read). The browser scales photos down first.
const MAX_IMAGES = 6;
const MAX_CHARS = 20 * 1024 * 1024;
// The service gives up after READ_BUDGET (120 s, pipeline/src/serve.py), then may spend
// LEARN_BUDGET (40 s) on unknown ingredients; wait a little longer so its answer (or its
// "busy") arrives instead of a dropped connection.
export const maxDuration = 180;

/** POST {images: [base64 JPEG], code?: scanned barcode not in our data, refine?: true when checking the
 *  label of a product we have} → PhotoResult; 503 service down, 502 {error: "busy"} model overloaded or
 *  too slow, 502 {error: "model"} model unreachable. A product we don't have is kept for review. */
export async function POST(request: Request) {
  let images: unknown;
  let code = "";
  let refine = false;
  try {
    const body = await request.json();
    images = body.images;
    refine = body.refine === true;
    if (typeof body.code === "string" && validBarcode(canonicalBarcode(body.code))) code = canonicalBarcode(body.code);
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

  // over the allowance (lib/server/limit.ts): the shopper sees the same "try again later"
  if (!allowed(request, "read")) return Response.json({ error: "busy" }, { status: 502 });
  const r = await callService("/read", { images }, maxDuration * 1000);
  if (r === "timeout") return Response.json({ error: "busy" }, { status: 502 });
  if (!r) return Response.json({ error: "service" }, { status: 503 });
  if (r.status === 502) {
    const busy = ((await r.json()) as { error?: string }).error === "busy";
    return Response.json({ error: busy ? "busy" : "model" }, { status: 502 });
  }
  if (r.status === 400) return Response.json(await r.json(), { status: 400 }); // e.g. not a photo
  if (!r.ok) return Response.json({ error: `service: HTTP ${r.status}` }, { status: 502 });
  const result = (await r.json()) as Omit<PhotoResult, "reports" | "identity">;
  // a scanned barcode is surer than digits read off a photo
  const fields = code ? { ...result.read.fields, barcode: code } : result.read.fields;
  const identity = await identify(fields, result.product, result.label.reportNumbers,
    { barcode: lookupBarcode, report: lookupReport, openFoodFacts });
  const scanId = !refine && keepForReview(identity) ? keep(identity, result, fields, images as string[]) : undefined;
  // the reviewer's second look runs once the shopper has the answer
  if (scanId !== undefined) after(() => checkScan(scanId));
  return Response.json({ ...result, reports: reportsFor(result.label), identity, scanId } satisfies PhotoResult);
}

/** Saves the read for review; the shopper's result never waits on it or fails because of it. */
function keep(identity: Identity, result: Omit<PhotoResult, "reports" | "identity">, fields: ReadFields,
  images: string[]): number | undefined {
  try {
    return saveScan({ identity, text: result.text, fields, product: result.product, entries: result.entries, images });
  } catch (e) {
    console.error("saving the scan for review failed:", e);
    return undefined;
  }
}
