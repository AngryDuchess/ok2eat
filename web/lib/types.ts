// Shapes of the files written by pipeline/src/export.py.
import type { Identity } from "./identity";

export type Level = "violation" | "possible" | "gap" | "note";
export type Overall = "회피" | "주의" | "확인 불가" | "안전";
export type Severity = "회피" | "주의" | "확인 불가" | "참고";

/** [entry key, match type, matched text, confidence] */
export type Match = [string, string, string, string];

/** [rule index (-1 = every allergen rule not listed), level index, reason index, match index (-1 = none)] */
export type EncodedHit = [number, number, number, number];

export interface RawItem {
  r: string; // the item exactly as on the label
  p?: number; // index of the enclosing item, nested items only
  k?: 1; // recognised (matched other than by a risk root alone)
  m?: Match[];
  h: EncodedHit[];
  d?: 1; // label text only: from the allergen declaration (…함유), not the ingredient list
}

/** Where the ingredient list comes from: the manufacturer's report to MFDS
 *  (C002 food, C006 meat/dairy), the product's current 푸드QR label, label
 *  text the shopper entered (pipeline/src/serve.py), or a shopper's label photos
 *  that the reviewer approved (lib/server/scans.ts). */
export type Source = "c002" | "c006" | "foodqr" | "label" | "scan";

export interface Product {
  id: string; // 품목제조보고번호, or "qr:<barcode>" for a 푸드QR label
  name: string;
  maker: string;
  category: string;
  ingredients: string; // the full 원재료명 string
  items: RawItem[];
  source?: Source;
  reportNo?: string;
  updated?: string; // YYYYMMDD
  barcodes?: string[];
  /** Records from reports.db index into their own reason list instead of meta.reasons. */
  reasons?: string[];
  /** Set when a scanned barcode reached this product through a link made in the miss flow. */
  link?: { method: "report_no" | "pick"; status: "unconfirmed" | "confirmed" };
  /** Approved label scans: ingredients learned at runtime, as in LabelResult.entries */
  entries?: Record<string, [string, string]>;
}

export interface SearchHit {
  id: string;
  name: string;
  maker: string;
  category: string;
  source: Source;
}

export interface Meta {
  generated: string;
  products: number;
  rules: string[];
  levels: Level[];
  allergens: string[];
  reasons: string[];
  entries: Record<string, [string, string]>; // key -> [English name, note]
  roots: Record<string, [string, string]>;
  caveats: { noIngredients: string; incomplete: string; notCertified: string };
}

export interface Profile {
  halal: boolean;
  avoidPork: boolean;
  avoidAlcohol: boolean;
  vegetarian: boolean;
  vegan: boolean;
  allergens: string[];
}

export interface Hit {
  rule: string;
  level: Level;
  reason: string;
  via: string; // "entry key (match type)", "" when unrecognised
}

export interface Finding {
  raw: string;
  path: string[];
  severity: Severity;
  hits: Hit[];
  matches: Match[];
  declared?: boolean; // named in the label's allergen declaration (…함유)
  /** Label and report combined (lib/combine.ts): only on the label, or only in the maker's report */
  source?: "label" | "report";
}

export interface Completeness {
  items: number;
  recognised: number;
  unassessed: number;
  complete: boolean;
}

export interface Verdict {
  overall: Overall;
  findings: Finding[];
  completeness: Completeness;
  caveats: string[];
}

/** What pipeline/src/serve.py read from label text, besides the assessed product. */
export interface LabelRead {
  ingredients: string; // the 원재료명 part
  declared: string[]; // allergen names from the …함유 declaration
  declaredRaw: string;
  crossContact: string[]; // shared-facility statements, verbatim; never assessed
  reportNumbers: string[]; // printed 품목(제조)보고번호, digits only
}

export interface LabelResult {
  label: LabelRead;
  product: Product;
  /** Each printed report number and the records it reaches (added by app/api/assess). */
  reports: { no: string; products: SearchHit[] }[];
  /** Ingredients the service learned at runtime (pipeline/src/learn.py): key -> [English name, note],
   *  as in Meta.entries, which doesn't have them. */
  entries?: Record<string, [string, string]>;
}

/** What the vision model transcribed from label photos (pipeline/src/label_vision.py). */
export interface ReadFields {
  product_name: string;
  maker?: string; // 제조원 (else 수입원/판매원) as printed; reads cached before M3 don't have it
  barcode?: string; // the digits under the barcode, "" if none or unreadable; likewise
  ingredients: string;
  allergen_box: string;
  facility_sentences: string[];
  report_numbers: string[];
  unreadable: string[]; // parts the model couldn't read: cut off, glare, out of frame
  /** the ingredient list runs past the photos' edge (a curved package); reads before M8 don't have it */
  list_continues?: boolean;
}

/** The second look at a saved read, for the reviewer (pipeline/src/check.py). */
export interface ReadCheck {
  same_package: boolean;
  flags: { field: "product_name" | "maker" | "barcode" | "ingredients" | "allergen_box"; read: string;
    printed: string; problem: string }[];
  recommendation: "approve" | "fix" | "reject";
  reason: string;
  seconds: number;
}

/** Label photos read and assessed (app/api/read): `text` is the label text that was checked. */
export interface PhotoResult extends LabelResult {
  read: { fields: ReadFields; seconds: number; cached: boolean };
  text: string;
  /** Which product this is (lib/identity.ts) */
  identity: Identity;
  /** Kept for review (lib/server/scans.ts): a product we don't have. A corrected text is saved to it. */
  scanId?: number;
}
