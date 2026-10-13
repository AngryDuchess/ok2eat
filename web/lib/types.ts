// Shapes of the files written by pipeline/src/export.py.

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
}

/** Where the ingredient list comes from: the manufacturer's report to MFDS
 *  (C002 food, C006 meat/dairy) or the product's current 푸드QR label. */
export type Source = "c002" | "c006" | "foodqr";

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
