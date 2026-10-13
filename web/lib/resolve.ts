// Scanned barcode → the product the shopper is holding.
// One code often reaches several records: the same product reported by several
// factories (빙그레 바나나맛 우유: 논산 and 김해), a reformulation, or, in the old C005
// tables, related products under one code (불닭볶음면 / 큰컵 / 볶음탕면). Records are
// grouped into products by name and maker; the user is asked only when the records are
// different products AND give different verdicts for their profile.
import type { Meta, Overall, Product, Profile, Verdict } from "./types";
import { judgeProduct } from "./verdict";

export const CAUTION_ORDER: Record<Overall, number> = { 회피: 3, 주의: 2, "확인 불가": 1, 안전: 0 };

export interface Candidate {
  product: Product;
  verdict: Verdict;
  identity: string; // product as shoppers see it: name + maker, normalised
  recipe: string; // the set of top-level ingredients, normalised
}

export interface Resolution {
  /** single: one record · agree: several records, same verdict ·
   *  differ: one product whose records give different verdicts (the most cautious is shown) ·
   *  choose: different products with different verdicts (the user picks) */
  kind: "single" | "agree" | "differ" | "choose";
  shown: Candidate;
  /** every record, best first (shown included) */
  candidates: Candidate[];
  /** choose: one entry per product, best first */
  choices: Candidate[];
}

/** Company name without legal form and factory: "(주)빙그레김해공장" → "빙그레". */
export function makerKey(maker: string): string {
  return maker.normalize("NFKC")
    .replace(/\(\s*주\s*\)|㈜|주식회사|\(\s*유\s*\)|유한회사|농업회사법인|영농조합법인/g, "")
    .replace(/\s+/g, "")
    .replace(/(제\d+|[가-힣]{2})?공장$/, "");
}

/** Product name without spacing, brackets or the maker's own name in front:
 *  "빙그레 바나나맛 우유" and "바나나맛우유" match, as do "신(辛)라면" and "신라면". */
export function nameKey(name: string, maker: string): string {
  let n = name.normalize("NFKC").toLowerCase().replace(/[\s()[\]辛]/g, "");
  const m = makerKey(maker).toLowerCase();
  if (m && n.startsWith(m) && n.length > m.length) n = n.slice(m.length);
  return n;
}

export const identityOf = (p: Product) => `${nameKey(p.name, p.maker)}|${makerKey(p.maker)}`;

/** Top-level ingredients by ontology entry (설탕 and 백설탕 are one), repeats ignored. */
export function recipeOf(p: Product): string {
  const keys = p.items.filter((it) => it.p === undefined)
    .map((it) => it.m?.[0]?.[0] ?? it.r.normalize("NFKC").replace(/\s+/g, ""));
  return [...new Set(keys)].sort().join(",");
}

export function resolveBarcode(products: Product[], profile: Profile, meta: Meta): Resolution | undefined {
  if (!products.length) return undefined;
  const cands: Candidate[] = products.map((product) => ({
    product, verdict: judgeProduct(product, profile, meta),
    identity: identityOf(product), recipe: recipeOf(product),
  }));
  const count = (key: (c: Candidate) => string) => {
    const n = new Map<string, number>();
    for (const c of cands) n.set(key(c), (n.get(key(c)) ?? 0) + 1);
    return (c: Candidate) => n.get(key(c))!;
  };
  const perIdentity = count((c) => c.identity);
  const perRecipe = count((c) => `${c.identity}#${c.recipe}`);
  const recognised = (c: Candidate) => c.verdict.completeness.recognised;

  // best first: a current label; the product most records point to; the shortest name
  // (the base product, not 큰컵 …); the recipe most of its records share; then the most
  // informative and the newest record
  const ranked = [...cands].sort((a, b) =>
    Number(b.product.source === "foodqr") - Number(a.product.source === "foodqr")
    || perIdentity(b) - perIdentity(a)
    || a.identity.length - b.identity.length
    || perRecipe(b) - perRecipe(a)
    || recognised(b) - recognised(a)
    || (b.product.updated ?? "").localeCompare(a.product.updated ?? "")
    || a.product.id.localeCompare(b.product.id));

  // the most cautious record of each product, products in rank order
  const mostCautious = (cs: Candidate[]) =>
    cs.reduce((w, c) => (CAUTION_ORDER[c.verdict.overall] > CAUTION_ORDER[w.verdict.overall] ? c : w));
  const identities = [...new Set(ranked.map((c) => c.identity))];
  const choices = identities.map((id) => mostCautious(ranked.filter((c) => c.identity === id)));

  const verdicts = new Set(ranked.map((c) => c.verdict.overall));
  if (ranked.length === 1) return { kind: "single", shown: ranked[0], candidates: ranked, choices };
  if (verdicts.size === 1) return { kind: "agree", shown: ranked[0], candidates: ranked, choices };
  if (identities.length === 1) return { kind: "differ", shown: choices[0], candidates: ranked, choices };
  return { kind: "choose", shown: choices[0], candidates: ranked, choices };
}
