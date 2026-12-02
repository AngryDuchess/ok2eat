// Which product a label scan is: shoppers photograph the ingredient list, not the front,
// so the identity comes from what the read found on it (app/api/read).
// In order: the barcode digits, the 품목보고번호, Open Food Facts for a barcode we don't
// have, then the name and maker as printed. A front photo is asked for only when
// none of these is enough ("unsure").
import { canonicalBarcode, validBarcode } from "./barcode";
import type { Product, RawItem, ReadFields } from "./types";

/** matched: a record in our data · named: a name and maker, but no record · unsure: neither */
export type IdentityKind = "matched" | "named" | "unsure";

export interface Identity {
  kind: IdentityKind;
  /** where the name and maker came from */
  via: "barcode" | "report" | "openfoodfacts" | "label";
  name: string;
  maker: string;
  /** the barcode read off the photo, canonical, when its check digit is right */
  barcode?: string;
  /** matched: the record, with its items, for comparing the two ingredient lists */
  record?: Product;
}

export interface Lookups {
  barcode: (code: string) => Product[];
  report: (no: string) => Product[];
  /** name and brand from Open Food Facts; undefined when it has none or doesn't answer */
  openFoodFacts: (code: string) => Promise<{ name: string; brand: string } | undefined>;
}

/** `reportNumbers`: the parsed ones (LabelRead.reportNumbers, digits only); the read's own
 *  keep factory names such as "안산공장(F3):19760262002296". */
export async function identify(
  fields: ReadFields, label: Product, reportNumbers: string[], lookups: Lookups,
): Promise<Identity> {
  const name = (fields.product_name ?? "").trim();
  const maker = (fields.maker ?? "").trim();
  const code = canonicalBarcode(fields.barcode ?? "");
  const barcode = validBarcode(code) ? code : undefined;

  const byBarcode = barcode ? lookups.barcode(barcode) : [];
  const byReport = reportNumbers.flatMap((no) => lookups.report(no));
  const records = byBarcode.length ? byBarcode : byReport;
  if (records.length) {
    const record = closest(label, records);
    // the printed name wins: one code can reach a related product (큰컵 치즈불닭볶음면's code
    // reaches 치즈불닭볶음면)
    return { kind: "matched", via: byBarcode.length ? "barcode" : "report", name: name || record.name,
      maker: record.maker, barcode, record };
  }

  const off = barcode && !(name && maker) ? await lookups.openFoodFacts(barcode) : undefined;
  if (off && (off.name || name) && (off.brand || maker)) {
    return { kind: "named", via: "openfoodfacts", name: name || off.name, maker: maker || off.brand, barcode };
  }
  return { kind: name && maker ? "named" : "unsure", via: "label", name, maker, barcode };
}

/** A scan of a product we don't have, kept for review (lib/server/scans.ts): its barcode isn't
 *  in our data, or it has none. A report-number match with a barcode is kept too: approving
 *  it lets the next scan of that barcode find the label. */
export function keepForReview(identity: Identity): boolean {
  if (identity.kind !== "matched") return true;
  return identity.via === "report" && identity.barcode !== undefined;
}

/** The record whose ingredients are most like the label's: a code or report number often
 *  reaches several factory reports or an older recipe. */
function closest(label: Product, records: Product[]): Product {
  const keys = new Set(topLevel(label).keys());
  const score = (p: Product) => {
    const other = new Set(topLevel(p).keys());
    const shared = [...keys].filter((k) => other.has(k)).length;
    return shared / (new Set([...keys, ...other]).size || 1);
  };
  return records.reduce((best, p) => (score(p) > score(best) ? p : best));
}

export interface ListDiff {
  same: boolean;
  /** on the label, not in the record */
  added: string[];
  /** in the record, not on the label */
  missing: string[];
}

/** The label's top-level ingredients against the record's, by ontology entry (설탕 and 백설탕
 *  are one); unrecognised items by their text without origin, brackets or percentage. */
export function compareLists(label: Product, record: Product): ListDiff {
  const a = topLevel(label);
  const b = topLevel(record);
  const added = [...a].filter(([k]) => !b.has(k)).map(([, shown]) => shown);
  const missing = [...b].filter(([k]) => !a.has(k)).map(([, shown]) => shown);
  return { same: !added.length && !missing.length, added, missing };
}

/** Two reads of one barcode agree: the same ingredients by ontology entry, and the same
 *  allergen declaration. With clean checks, the newer one is approved without the reviewer. */
export function readsAgree(a: Product, b: Product): boolean {
  const declared = (p: Product) =>
    [...new Set(p.items.filter((it) => it.d).map((it) => it.m?.[0]?.[0] ?? it.r.replace(/\s+/g, "")))].sort().join("|");
  return compareLists(a, b).same && declared(a) === declared(b);
}

/** An item as shown, without origin, brackets or percentage. */
const shownText = (r: string) => r.normalize("NFKC").replace(/[([{].*$/, "").replace(/\s*\d+(\.\d+)?\s*%/g, "").trim();

/** Which ingredient an item is: its ontology entry (설탕 and 백설탕 are one), else its text as shown. */
export function ingredientKey(it: Pick<RawItem, "r" | "m">): string {
  return it.m?.[0]?.[0] ?? shownText(it.r).replace(/\s+/g, "");
}

/** key → the item as shown (first occurrence); the allergen declaration's items aren't part of the list */
function topLevel(p: Product): Map<string, string> {
  const out = new Map<string, string>();
  for (const it of p.items) {
    if (it.p !== undefined || it.d) continue;
    const key = ingredientKey(it);
    if (key && !out.has(key)) out.set(key, shownText(it.r) || it.r);
  }
  return out;
}
