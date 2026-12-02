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

// --- label text (app/label) ---

/** Assesses pasted label text; "service" when the Python assess service isn't running.
 *  `scanId`: the text corrects a photo read kept for review (PhotoResult.scanId). */
export async function assessLabel(text: string, scanId?: number): Promise<LabelResult | "service"> {
  const r = await fetch("/api/assess", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, scanId }),
  });
  if (r.status === 503) return "service";
  if (!r.ok) throw new Error(`assess: HTTP ${r.status}`);
  return r.json();
}

/** Reads label photos (base64 JPEGs, all of one package): "service" when the Python
 *  service isn't running, "busy" when the vision model is overloaded or too slow,
 *  "model" when it can't be reached or refuses the photos. */
/** `code`: the barcode the shopper scanned, when it wasn't in our data. `refine`: the label of a
 *  product we have, so the read isn't kept for review. */
export async function readLabelPhotos(images: string[], code = "", refine = false):
  Promise<PhotoResult | "service" | "busy" | "model"> {
  const r = await fetch("/api/read", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ images, code, refine }),
  });
  if (r.status === 503) return "service";
  if (r.status === 502) return ((await r.json()) as { error?: string }).error === "busy" ? "busy" : "model";
  if (!r.ok) throw new Error(`read: HTTP ${r.status}`);
  return r.json();
}

// --- English names (app/api/names) ---

export interface English {
  name: string;
  maker: string;
  category: string;
  terms: Record<string, string>; // Korean ingredient name -> English
}

const englishCache = new Map<string, Promise<English | undefined>>();
/** English for a product's name, maker, category and the given ingredient names; undefined
 *  when it isn't available (service down, model failed). Cached per page load. */
export function loadEnglish(name: string, maker: string, category: string, terms: string[]):
  Promise<English | undefined> {
  const key = JSON.stringify([name, maker, category, terms]);
  let p = englishCache.get(key);
  if (!p) {
    p = fetch("/api/names", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, maker, category, terms }),
    }).then((r) => (r.ok ? (r.json() as Promise<English>) : undefined), () => undefined);
    p.then((v) => v || englishCache.delete(key)); // let a later view try again
    englishCache.set(key, p);
  }
  return p;
}
