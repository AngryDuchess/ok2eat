// Client-side access to the API routes (app/api/*), which read data/app.db.
import type { Meta, Product, SearchHit } from "./types";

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

export const lookupBarcode = (code: string) =>
  getJson<SearchHit[]>(`/api/barcode?code=${encodeURIComponent(code)}`);
