// Client-side access to the API routes (app/api/*), which read data/app.db.
import type { LabelResult, Meta, PhotoResult, Product, SearchHit } from "./types";

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

let metaPromise: Promise<Meta> | null = null;
export function loadMeta(): Promise<Meta> {
  metaPromise ??= getJson<Meta>("/api/meta").catch((e) => {
    metaPromise = null; // allow a retry
    throw e;
  });
  return metaPromise;
}

export async function loadProduct(id: string): Promise<Product | undefined> {
  const r = await fetch(`/api/product?id=${encodeURIComponent(id)}`);
  if (r.status === 404) return undefined;
  if (!r.ok) throw new Error(`product ${id}: HTTP ${r.status}`);
  return r.json();
}

export const searchProducts = (q: string, signal?: AbortSignal) =>
  getJson<SearchHit[]>(`/api/search?q=${encodeURIComponent(q)}`, signal);

// The scan screen looks a code up and the product page needs the same records:
// keep recent lookups so client-side navigation doesn't fetch them twice.
const lookups = new Map<string, Promise<Product[]>>();
export function lookupBarcode(code: string): Promise<Product[]> {
  let p = lookups.get(code);
  if (!p) {
    p = getJson<Product[]>(`/api/barcode?code=${encodeURIComponent(code)}`).catch((e) => {
      lookups.delete(code); // allow a retry
      throw e;
    });
    lookups.set(code, p);
    if (lookups.size > 20) lookups.delete(lookups.keys().next().value!);
  }
  return p;
}

// --- barcode-miss flow (components/MissRecovery.tsx) ---

export const lookupReport = (no: string) =>
  getJson<Product[]>(`/api/report?no=${encodeURIComponent(no)}`);

export const makerHint = (code: string) =>
  getJson<{ maker: string; prefix: string; makers: string[] } | null>(`/api/miss?hint=${encodeURIComponent(code)}`);

/** `code`: only the makers under that barcode's company prefix ("" for everyone). */
export const searchAll = (q: string, code: string, signal?: AbortSignal) =>
  getJson<SearchHit[]>(`/api/miss?q=${encodeURIComponent(q)}&code=${encodeURIComponent(code)}`, signal);

/** Saves barcode → product (unconfirmed until reviewed) and drops the cached lookup. */
export async function linkBarcode(code: string, productId: string, method: "report_no" | "pick"):
  Promise<"unconfirmed" | "confirmed" | "rejected"> {
  const r = await fetch("/api/link", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, productId, method }),
  });
  if (!r.ok) throw new Error(`link: HTTP ${r.status}`);
  lookups.delete(code);
  return (await r.json()).status;
}

// --- label text (app/label) ---

/** Assesses pasted label text; "service" when the Python assess service isn't running. */
export async function assessLabel(text: string): Promise<LabelResult | "service"> {
  const r = await fetch("/api/assess", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }),
  });
  if (r.status === 503) return "service";
  if (!r.ok) throw new Error(`assess: HTTP ${r.status}`);
  return r.json();
}

/** Reads label photos (base64 JPEGs, all of one package): "service" when the Python
 *  service isn't running, "busy" when the vision model is overloaded or too slow,
 *  "model" when it can't be reached or refuses the photos. */
export async function readLabelPhotos(images: string[]): Promise<PhotoResult | "service" | "busy" | "model"> {
  const r = await fetch("/api/read", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ images }),
  });
  if (r.status === 503) return "service";
  if (r.status === 502) return ((await r.json()) as { error?: string }).error === "busy" ? "busy" : "model";
  if (!r.ok) throw new Error(`read: HTTP ${r.status}`);
  return r.json();
}
