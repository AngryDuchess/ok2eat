// All user-facing text. English UI with Korean label terms; Phase 4 adds VI/ZH here.
import type { Overall, Profile, Severity } from "./types";

export const APP = { ko: "성분 확인", en: "Ingredient Check" };

export const VERDICT: Record<Overall, { en: string; summary: string }> = {
  회피: { en: "Avoid", summary: "The label lists an ingredient that conflicts with your profile." },
  주의: { en: "Caution", summary: "Some ingredients may conflict, but the label doesn't say their source." },
  "확인 불가": {
    en: "Can't verify",
    summary: "No conflicts found, but some ingredients couldn't be checked.",
  },
  안전: { en: "No conflicts found", summary: "None of the listed ingredients conflicts with your profile." },
};

export const SEVERITY: Record<Severity, string> = {
  회피: "Avoid", 주의: "Caution", "확인 불가": "Couldn't check", 참고: "Note",
};

/** The verdict as shoppers see it: 확인 불가 stays a separate state inside the engine
 *  (parity with judge.py, statistics) but is shown as 주의 (user decision 2026-10-30). */
export const displayed = (o: Overall): Exclude<Overall, "확인 불가"> => (o === "확인 불가" ? "주의" : o);

export const DIETS: { key: keyof Omit<Profile, "allergens">; ko: string; en: string; hint: string }[] = [
  { key: "halal", ko: "할랄", en: "Halal", hint: "Includes avoiding pork. Ingredient check only, not certification." },
  { key: "avoidPork", ko: "돼지고기 제외", en: "No pork", hint: "Pork and pork-derived ingredients." },
  { key: "avoidAlcohol", ko: "알코올 제외", en: "No alcohol", hint: "Any listed alcohol, including 주정 (ethanol)." },
  { key: "vegetarian", ko: "채식", en: "Vegetarian", hint: "No meat or fish; dairy and egg are fine." },
  { key: "vegan", ko: "비건", en: "Vegan", hint: "No animal-derived ingredients. Includes vegetarian." },
];

/** Korea's mandatory allergen labelling list (식품 등의 표시기준), then two extras. */
export const ALLERGENS: { key: string; ko: string; en: string; mandatory: boolean }[] = [
  { key: "egg", ko: "난류", en: "Egg", mandatory: true },
  { key: "milk", ko: "우유", en: "Milk", mandatory: true },
  { key: "buckwheat", ko: "메밀", en: "Buckwheat", mandatory: true },
  { key: "peanut", ko: "땅콩", en: "Peanut", mandatory: true },
  { key: "soy", ko: "대두", en: "Soy", mandatory: true },
  { key: "wheat", ko: "밀", en: "Wheat", mandatory: true },
  { key: "mackerel", ko: "고등어", en: "Mackerel", mandatory: true },
  { key: "crab", ko: "게", en: "Crab", mandatory: true },
  { key: "shrimp", ko: "새우", en: "Shrimp", mandatory: true },
  { key: "pork", ko: "돼지고기", en: "Pork", mandatory: true },
  { key: "peach", ko: "복숭아", en: "Peach", mandatory: true },
  { key: "tomato", ko: "토마토", en: "Tomato", mandatory: true },
  { key: "sulfite", ko: "아황산류", en: "Sulfites", mandatory: true },
  { key: "walnut", ko: "호두", en: "Walnut", mandatory: true },
  { key: "chicken", ko: "닭고기", en: "Chicken", mandatory: true },
  { key: "beef", ko: "쇠고기", en: "Beef", mandatory: true },
  { key: "squid", ko: "오징어", en: "Squid", mandatory: true },
  { key: "shellfish", ko: "조개류", en: "Shellfish", mandatory: true },
  { key: "pine_nut", ko: "잣", en: "Pine nut", mandatory: true },
  { key: "sesame", ko: "참깨", en: "Sesame", mandatory: false },
  { key: "tree_nut", ko: "견과류", en: "Tree nuts", mandatory: false },
];

/** Names printed in the allergen box (…함유) that aren't ALLERGENS' Korean name (pipeline/src/label.py DECLARED). */
const DECLARED_ALIASES: Record<string, string> = {
  알류: "egg", "알류(가금류)": "egg", 가금류: "egg", 계란: "egg", 달걀: "egg",
  아황산염: "sulfite", 이산화황: "sulfite", 소고기: "beef", 굴: "shellfish", 전복: "shellfish", 홍합: "shellfish",
};

/** English name of an allergen as the box names it: 토마토 → "tomato", whatever form the list has it in. */
export function declaredName(raw: string): string {
  const key = DECLARED_ALIASES[raw];
  const a = ALLERGENS.find((x) => (key ? x.key === key : x.ko === raw));
  return a ? a.en.toLowerCase() : "";
}

export function ruleLabel(rule: string): string {
  if (rule.startsWith("allergen:")) {
    const a = ALLERGENS.find((x) => x.key === rule.slice(9));
    return `${a?.en ?? rule.slice(9)} allergy`;
  }
  return ({ pork: "No pork", halal: "Halal", alcohol: "No alcohol", vegetarian: "Vegetarian", vegan: "Vegan" } as
    Record<string, string>)[rule] ?? rule;
}

export const MATCH_TYPE: Record<string, string> = {
  exact: "listed name",
  alternative: "one of the listed alternatives",
  affix: "processed form",
  category: "category name",
  root: "word inside the name",
  note: "bracket note",
};

export function profileSummary(p: Profile): string[] {
  const out = DIETS.filter((d) => p[d.key]).map((d) => d.en);
  for (const a of p.allergens) out.push(`${ALLERGENS.find((x) => x.key === a)?.en ?? a} allergy`);
  return out;
}
