// The label and the maker's report as one result (lib/combine.ts): the label decides, the
// report can only raise it, and each finding says which source lists it.
import { describe, expect, it } from "vitest";
import { combine } from "../lib/combine";
import { summarise } from "../lib/summary";
import type { Finding, Meta, Product, Profile, RawItem, Verdict } from "../lib/types";

const item = (r: string, key?: string, extra: Partial<RawItem> = {}): RawItem =>
  ({ r, h: [], ...(key ? { m: [[key, "exact", r, "high"]] } : {}), ...extra });
const product = (id: string, items: RawItem[]): Product =>
  ({ id, name: "새우깡", maker: "농심", category: "과자", ingredients: "", items, source: id === "label" ? "label" : "c002" });

const finding = (raw: string, key: string, severity: Finding["severity"], rule = "vegan"): Finding => ({
  raw, path: [], severity, matches: [[key, "exact", raw, "high"]],
  hits: [{ rule, level: severity === "회피" ? "violation" : severity === "주의" ? "possible" : "gap", reason: "r", via: "" }],
});
const verdict = (overall: Verdict["overall"], findings: Finding[]): Verdict =>
  ({ overall, findings, caveats: [], completeness: { items: 3, recognised: 3, unassessed: 0, complete: true } });

const meta: Meta = {
  generated: "", products: 0, rules: ["vegan"], levels: ["violation", "possible", "gap", "note"], allergens: [],
  reasons: [], entries: { 젤라틴: ["gelatin", ""], 우유: ["milk", ""] }, roots: {},
  caveats: { noIngredients: "", incomplete: "{n}", notCertified: "" },
};
const vegan: Profile = { halal: false, avoidPork: false, avoidAlcohol: false, vegetarian: false, vegan: true, allergens: [] };

const label = product("label", [item("소맥분", "밀가루"), item("설탕", "설탕"), item("우유", "우유")]);
const report = product("report", [item("밀가루", "밀가루"), item("설탕", "설탕"), item("젤라틴", "젤라틴")]);

describe("combine", () => {
  it("raises a safe label to 주의 when the report lists a conflict the label doesn't", () => {
    const v = combine(label, verdict("안전", []), report, verdict("회피", [finding("젤라틴", "젤라틴", "회피")]));
    expect(v.overall).toBe("주의");
    expect(v.findings).toEqual([expect.objectContaining({ raw: "젤라틴", severity: "주의", source: "report" })]);
    const s = summarise(label, v, vegan, meta);
    expect(s.headline).toBe("젤라틴 (gelatin): in the maker's report, not on your label");
    expect(s.explanation).toContain("the recipe may have changed");
  });

  it("never makes the label safer, and keeps 회피 from the label", () => {
    const labelV = verdict("회피", [finding("우유", "우유", "회피")]);
    const v = combine(label, labelV, report, verdict("안전", []));
    expect(v.overall).toBe("회피");
    expect(v.findings[0]).toMatchObject({ raw: "우유", source: "label" }); // the report doesn't list 우유
  });

  it("ignores report findings the label lists too, by ontology entry", () => {
    const labelV = verdict("주의", [finding("설탕", "설탕", "주의")]);
    const v = combine(label, labelV, report, verdict("주의", [finding("설탕", "설탕", "주의")]));
    expect(v.findings).toHaveLength(1);
    expect(v.findings[0].source).toBeUndefined(); // in both
    expect(v.overall).toBe("주의");
  });

  it("doesn't raise for gaps the report alone has", () => {
    const v = combine(label, verdict("안전", []), report, verdict("확인 불가", [finding("젤라틴", "젤라틴", "확인 불가")]));
    expect(v.overall).toBe("안전");
    expect(v.findings).toHaveLength(0);
  });
});
