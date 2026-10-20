// Profile × precomputed rule outcomes → verdict.
// Mirrors pipeline/src/judge.py `aggregate` exactly; tests/verdict.test.ts
// checks it against judge() output exported by pipeline/src/export.py.
import type {
  Finding, Hit, Level, Meta, Overall, Product, Profile, RawItem, Severity, Verdict,
} from "./types";

const RANK: Record<Level, number> = { violation: 3, possible: 2, gap: 1, note: 0 };
const SEVERITY: Record<Level, Severity> = {
  violation: "회피", possible: "주의", gap: "확인 불가", note: "참고",
};
const ANY_ALLERGEN = -1;

/** Rules a profile activates (judge.Profile.rules): halal includes pork, vegan includes vegetarian. */
export function profileRules(p: Profile): string[] {
  const r: string[] = [];
  if (p.halal || p.avoidPork) r.push("pork");
  if (p.halal) r.push("halal");
  if (p.avoidAlcohol) r.push("alcohol");
  if (p.vegetarian || p.vegan) r.push("vegetarian");
  if (p.vegan) r.push("vegan");
  for (const a of [...p.allergens].sort(cmp)) r.push(`allergen:${a}`);
  return r;
}

/** Undo the export's compact encoding into one Hit per rule. */
export function expandHits(item: RawItem, meta: Meta, reasons: string[] = meta.reasons): Hit[] {
  const matches = item.m ?? [];
  const vias = matches.map((m) => `${m[0]} (${m[1]})`);
  const allergenRules = meta.rules.filter((r) => r.startsWith("allergen:"));
  const explicit = new Set(item.h.filter((e) => e[0] !== ANY_ALLERGEN).map((e) => meta.rules[e[0]]));
  const hits: Hit[] = [];
  for (const [ruleI, levelI, reasonI, viaI] of item.h) {
    const rules = ruleI === ANY_ALLERGEN
      ? allergenRules.filter((r) => !explicit.has(r))
      : [meta.rules[ruleI]];
    for (const rule of rules) {
      hits.push({
        rule, level: meta.levels[levelI], reason: reasons[reasonI],
        via: viaI >= 0 ? vias[viaI] : "",
      });
    }
  }
  return hits;
}

export function itemPath(items: RawItem[], i: number): string[] {
  const path: string[] = [];
  for (let p = items[i].p; p !== undefined; p = items[p].p) path.unshift(items[p].r);
  return path;
}

export function judgeProduct(product: Product, profile: Profile, meta: Meta): Verdict {
  const active = new Set(profileRules(profile));
  const findings: Finding[] = [];
  product.items.forEach((item, i) => {
    const hits = expandHits(item, meta, product.reasons)
      .filter((h) => active.has(h.rule))
      .sort((a, b) => RANK[b.level] - RANK[a.level] || cmp(a.rule, b.rule));
    if (hits.length) {
      findings.push({
        raw: item.r, path: itemPath(product.items, i), severity: SEVERITY[hits[0].level],
        hits, matches: item.m ?? [], ...(item.d ? { declared: true } : {}),
      });
    }
  });
  findings.sort((a, b) =>
    RANK[b.hits[0].level] - RANK[a.hits[0].level] || cmp(a.raw, b.raw) || cmpArrays(a.path, b.path));

  const levels = new Set(findings.flatMap((f) => f.hits.map((h) => h.level)));
  const unassessed = findings.filter((f) => f.hits.some((h) => h.level === "gap")).length;
  const hasItems = product.items.length > 0;
  const overall: Overall = levels.has("violation") ? "회피"
    : levels.has("possible") ? "주의"
    : levels.has("gap") || !hasItems ? "확인 불가"
    : "안전";

  const caveats: string[] = [];
  if (!hasItems) caveats.push(meta.caveats.noIngredients);
  else if (unassessed) caveats.push(meta.caveats.incomplete.replace("{n}", String(unassessed)));
  if (profile.halal && overall !== "회피") caveats.push(meta.caveats.notCertified);

  return {
    overall,
    findings,
    completeness: {
      items: product.items.length,
      recognised: product.items.filter((it) => it.k).length,
      unassessed,
      complete: hasItems && !unassessed,
    },
    caveats,
  };
}

/** Code-point order, as Python compares str (all keys here are in the BMP). */
function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Python tuple order. */
function cmpArrays(a: string[], b: string[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const c = cmp(a[i], b[i]);
    if (c) return c;
  }
  return a.length - b.length;
}
