// Verdict → what the results page says first: a headline naming the ingredient that
// decided it, one sentence for the profile, the evidence grouped by reason, the
// ingredients that couldn't be checked as one list, and what the shopper can do next.
// Presentation only: it reads the verdict and never changes it.
import { ALLERGENS } from "./strings";
import type { Finding, Meta, Overall, Product, Profile, Verdict } from "./types";

export interface Culprit {
  raw: string; // as on the label
  en: string; // English name from the ontology, "" when unknown or the same
  count: number; // times it appears (향료, 향료)
  inside: string[]; // enclosing items, for nested ingredients
  declared: boolean; // from the label's allergen declaration (…함유)
}

export interface EvidenceGroup {
  severity: "회피" | "주의";
  reason: string; // the most specific explanation available
  rules: string[]; // the profile rules it concerns
  items: Culprit[];
}

export type GapKind = "category" | "partial" | "unknown";
export interface GapGroup {
  kind: GapKind;
  items: Culprit[];
}

export interface Summary {
  headline: string;
  explanation: string;
  evidence: EvidenceGroup[];
  gaps: GapGroup[];
  gapCount: number;
  nextAction?: string;
}

const GAP_CATEGORY = "category or mixture name; its components are not reported";
const GAP_UNKNOWN = "ingredient not recognised";

/** Rules a finding's verdict-deciding hits concern: those at its worst level. */
const topHits = (f: Finding) => f.hits.filter((h) => h.level === f.hits[0].level);

function englishName(f: Finding, meta: Meta): string {
  const m = f.matches[0];
  const en = m ? (m[1] === "root" ? meta.roots : meta.entries)[m[0]]?.[0] ?? "" : "";
  return en && en !== f.raw ? en : "";
}

function ontologyNote(f: Finding, meta: Meta): string {
  const via = f.hits[0].via;
  const m = f.matches.find((x) => `${x[0]} (${x[1]})` === via) ?? f.matches[0];
  return m ? (m[1] === "root" ? meta.roots : meta.entries)[m[0]]?.[1] ?? "" : "";
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function allergenName(rule: string): { en: string; ko: string } {
  const a = ALLERGENS.find((x) => x.key === rule.slice("allergen:".length));
  return { en: a?.en.toLowerCase() ?? rule, ko: a?.ko ?? rule };
}

/** Why a finding matters, as specifically as the data allows. A confirmed conflict is
 *  stated by its rule; a possible one uses the ingredient's own ontology note (유청: the
 *  rennet source is unknown) rather than the rule's general wording. */
function reasonOf(f: Finding, meta: Meta): string {
  const reason = ingredientReason(f, meta);
  return f.declared ? `The package's allergen box (…함유) declares it. ${reason}` : reason;
}

function ingredientReason(f: Finding, meta: Meta): string {
  const h = f.hits[0];
  if (h.level === "violation") {
    if (h.rule.startsWith("allergen:")) return `Contains ${allergenName(h.rule).en}, which you listed as an allergen.`;
    return ({
      pork: "Pork ingredient.",
      halal: "Not permissible under halal rules.",
      alcohol: "Contains alcohol.",
      vegetarian: "Not vegetarian.",
      vegan: "Not vegan.",
    } as Record<string, string>)[h.rule] ?? capitalise(h.reason) + ".";
  }
  const note = ontologyNote(f, meta);
  return capitalise(note || h.reason) + ".";
}

/** One sentence on why a 회피 is final, by the rule that decided it. */
function avoidSentence(rule: string): string {
  if (rule.startsWith("allergen:")) return `You listed ${allergenName(rule).en} as an allergen.`;
  return ({
    pork: "Your profile excludes pork.",
    halal: "It is not permissible under halal rules.",
    alcohol: "Your profile excludes alcohol.",
    vegetarian: "It is not vegetarian.",
    vegan: "It is not vegan.",
  } as Record<string, string>)[rule] ?? "";
}

function culprits(fs: Finding[], meta: Meta): Culprit[] {
  const by = new Map<string, Culprit>();
  for (const f of fs) {
    const c = by.get(f.raw);
    if (c) c.count++;
    else by.set(f.raw, { raw: f.raw, en: englishName(f, meta), count: 1, inside: f.path, declared: !!f.declared });
  }
  return [...by.values()];
}

export const culpritLabel = (c: Culprit) => (c.en ? `${c.raw} (${c.en})` : c.raw);

/** "A", "A and B", "A, B and C", "A, B and 3 more". */
export function listNames(names: string[], max = 3, conj = "and"): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length > max) return `${names.slice(0, max - 1).join(", ")} and ${names.length - max + 1} more`;
  return `${names.slice(0, -1).join(", ")} ${conj} ${names[names.length - 1]}`;
}

/** What the shopper asked us to look for: "pork or alcohol", "non-halal ingredients or egg". */
function concerns(p: Profile): string {
  const out: string[] = [];
  if (p.halal) out.push("pork or other non-halal items");
  else if (p.avoidPork) out.push("pork");
  if (p.avoidAlcohol) out.push("alcohol");
  if (p.vegan) out.push("animal ingredients");
  else if (p.vegetarian) out.push("meat or fish");
  for (const a of p.allergens) out.push(ALLERGENS.find((x) => x.key === a)?.en.toLowerCase() ?? a);
  return out.length ? listNames(out, out.length, "or") : "conflicting ingredients";
}

const unchecked = (n: number) => `${n} ingredient${n === 1 ? " isn't" : "s aren't"} in our list yet`;

export function summarise(product: Product, verdict: Verdict, profile: Profile, meta: Meta): Summary {
  const { overall, findings, completeness: c } = verdict;

  // evidence: findings that decide 회피 or 주의, grouped by their explanation
  const groups = new Map<string, { group: EvidenceGroup; findings: Finding[] }>();
  for (const f of findings) {
    if (f.severity !== "회피" && f.severity !== "주의") continue;
    const reason = reasonOf(f, meta);
    const key = `${f.severity}|${reason}`;
    const g = groups.get(key) ?? { group: { severity: f.severity, reason, rules: [], items: [] }, findings: [] };
    for (const h of topHits(f)) if (!g.group.rules.includes(h.rule)) g.group.rules.push(h.rule);
    g.findings.push(f);
    groups.set(key, g);
  }
  const evidence = [...groups.values()].map(({ group, findings: fs }) => ({ ...group, items: culprits(fs, meta) }));

  const gapFindings = findings.filter((f) => f.severity === "확인 불가");
  const gapKind = (f: Finding): GapKind =>
    f.hits[0].reason === GAP_CATEGORY ? "category" : f.hits[0].reason === GAP_UNKNOWN ? "unknown" : "partial";
  const gaps = (["category", "partial", "unknown"] as GapKind[])
    .map((kind) => ({ kind, items: culprits(gapFindings.filter((f) => gapKind(f) === kind), meta) }))
    .filter((g) => g.items.length);

  const names = (sev: "회피" | "주의") =>
    listNames(evidence.filter((g) => g.severity === sev).flatMap((g) => g.items.map(culpritLabel))
      .filter((n, i, a) => a.indexOf(n) === i));

  let headline: string;
  let explanation: string;
  if (!product.items.length) {
    headline = "No ingredient list available";
    explanation = "The data has no ingredient list for this product, so nothing could be checked.";
  } else if (overall === "회피") {
    const avoid = evidence.filter((g) => g.severity === "회피").flatMap((g) => g.items);
    headline = `${avoid.every((it) => it.declared) ? "Label declares" : "Contains"} ${names("회피")}`;
    const decisive = findings.find((f) => f.severity === "회피")!;
    explanation = `${avoidSentence(decisive.hits[0].rule)} Other ingredients don't change this.`.trim();
  } else if (overall === "주의") {
    // answer first: what is fine, then the one thing the label leaves open
    const n = evidence.filter((g) => g.severity === "주의").reduce((s, g) => s + g.items.length, 0);
    headline = `${names("주의")}: source not stated`;
    const rest = gapFindings.length
      ? `Nothing else conflicts; ${unchecked(gapFindings.length)}.`
      : "Everything else fits your profile.";
    explanation = `${rest} The label doesn't say where ${n === 1 ? "it comes" : "they come"} from, ` +
      `so ${n === 1 ? "it" : "they"} may or may not fit.`;
  } else if (overall === "확인 불가") {
    // A bare category (복합조미식품) can hide what the shopper avoids (얼큰한너구리: pork),
    // so the headline only claims what was actually read.
    const named = (kinds: GapKind[]) => gaps.filter((g) => kinds.includes(g.kind)).flatMap((g) => g.items);
    const category = named(["category"]);
    const unknown = named(["unknown", "partial"]);
    headline = category.length
      ? `No ${concerns(profile)} among the named ingredients`
      : `No ${concerns(profile)} found`;
    const parts = ["Everything we could check fits your profile."];
    if (category.length) {
      parts.push(`${listNames(category.map(culpritLabel))} ${category.length === 1 ? "is" : "are"} listed only ` +
        "as a category, so what's inside isn't stated.");
    }
    if (unknown.length) {
      parts.push(`${listNames(unknown.map(culpritLabel))} ${unknown.length === 1 ? "isn't" : "aren't"} ` +
        "in our ingredient list yet, so we can't confirm " + (unknown.length === 1 ? "it." : "them."));
    }
    explanation = parts.join(" ");
  } else {
    headline = `No ${concerns(profile)} found`;
    explanation = `All ${c.items} listed ingredients were checked and none conflicts with your profile.`;
  }

  return { headline, explanation, evidence, gaps, gapCount: gapFindings.length,
    nextAction: nextAction(product, overall, gaps, profile) };
}

/** Something useful to do when the answer isn't final. The package's allergen box
 *  (…함유) names pork, beef, milk and the other mandatory allergens even when the
 *  maker's report lists only a category such as 복합조미식품. */
function nextAction(product: Product, overall: Overall, gaps: GapGroup[], profile: Profile): string | undefined {
  if (overall === "회피" || overall === "안전" || !product.items.length) return undefined;
  const terms: string[] = [];
  if (profile.halal || profile.avoidPork) terms.push("돼지고기 (pork)");
  for (const a of profile.allergens) {
    const x = ALLERGENS.find((y) => y.key === a);
    if (x?.mandatory) terms.push(`${x.ko} (${x.en.toLowerCase()})`);
  }
  const parts: string[] = [];
  if (product.source === "label") {
    if (overall === "주의") parts.push("The label doesn't name the source; the maker can tell you.");
    else if (gaps.some((g) => g.kind === "category")) {
      parts.push("The label lists some ingredients only by category; the maker can tell you what they contain.");
    } else {
      parts.push("We can't tell yet whether the ingredients not in our list fit your profile. " +
        "If one of them was misread, correct the text and check again.");
    }
    if (terms.length && !product.items.some((it) => it.d)) {
      parts.push("If the package has an allergen box (…함유), add it to the text: " +
        `it would show ${listNames(terms, terms.length, "or")}.`);
    }
    return parts.join(" ");
  }
  if (overall === "주의") {
    parts.push("The package's ingredient list sometimes names the source (for example 식물성, vegetable); " +
      "if it doesn't, the maker can tell you.");
  } else if (gaps.some((g) => g.kind === "category")) {
    parts.push(product.source === "foodqr"
      ? "Some ingredients are listed only by category; the package may give their contents."
      : "The maker's report lists some ingredients only by category; the package label is often more detailed.");
  } else {
    parts.push("Check the ingredient list on the package for the ingredients we couldn't check.");
  }
  if (terms.length) {
    parts.push(`Look at the allergen box (…함유): if it lists ${listNames(terms, terms.length, "or")}, avoid this product.`);
  }
  return parts.join(" ");
}
