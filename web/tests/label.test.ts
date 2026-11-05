// Label text assessed by pipeline/src/serve.py must judge the same in TypeScript,
// declared allergens (…함유) included. Fixtures: `python -m src.serve --fixtures`.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { declaredName } from "../lib/strings";
import { summarise } from "../lib/summary";
import type { LabelRead, Meta, Product, Profile } from "../lib/types";
import { judgeProduct } from "../lib/verdict";

interface Case {
  text: string;
  label: LabelRead;
  product: Product;
  profile: Profile;
  verdict: {
    overall: string;
    findings: { raw: string; path: string[]; severity: string; hits: string[][] }[];
    completeness: { items: number; recognised: number; unassessed: number; complete: boolean };
    caveats: string[];
  };
}

const { meta, cases } = JSON.parse(readFileSync(join(__dirname, "fixtures", "label_cases.json"), "utf-8")) as
  { meta: Meta; cases: Case[] };
const halal = (c: Case) => c.profile.halal && !c.profile.allergens.length;

describe("label text: parity with judge()", () => {
  it("matches every fixture", () => {
    expect(cases.length).toBeGreaterThan(10);
    for (const c of cases) {
      const v = judgeProduct(c.product, c.profile, meta);
      expect({
        overall: v.overall,
        findings: v.findings.map((f) => ({
          raw: f.raw, path: f.path, severity: f.severity,
          hits: f.hits.map((h) => [h.rule, h.level, h.reason, h.via]),
        })),
        completeness: v.completeness,
        caveats: v.caveats,
      }).toEqual(c.verdict);
    }
  });
});

describe("얼큰한너구리 label", () => {
  const c = cases.find((x) => x.text.includes("돼지고기") && halal(x))!;

  it("is 회피 for halal because the allergen box declares pork", () => {
    const v = judgeProduct(c.product, c.profile, meta);
    expect(v.overall).toBe("회피");
    const pork = v.findings.find((f) => f.raw === "돼지고기")!;
    expect(pork.declared).toBe(true);
    const s = summarise(c.product, v, c.profile, meta);
    expect(s.headline).toBe("Label declares 돼지고기 (pork)");
  });

  it("keeps shared-facility allergens out of the findings", () => {
    expect(c.label.crossContact).toHaveLength(1);
    const v = judgeProduct(c.product, { ...c.profile, allergens: ["peanut"] }, meta);
    expect(v.findings.some((f) => f.raw.includes("땅콩"))).toBe(false);
  });

  it("is safe with a note for a peanut allergy: peanut is only in the shared-facility sentence", () => {
    const profile = { ...c.profile, halal: false, allergens: ["peanut"] };
    const v = judgeProduct(c.product, profile, meta);
    // the box declares the mandatory allergens, so the unknown items don't block 안전
    expect(v.overall).toBe("안전");
    const s = summarise(c.product, v, profile, meta, c.label.crossContact);
    expect(s.notes).toEqual(["Made in a facility that also handles peanut (땅콩), so traces are possible."]);
    expect(s.explanation).toMatch(/allergen box doesn't declare/);
  });

  it("matches whole allergen names in the facility sentence (메밀 is not 밀)", () => {
    const profile = { ...c.profile, halal: false, allergens: ["wheat"] };
    const s = summarise(c.product, judgeProduct(c.product, profile, meta), profile, meta,
      ["이 제품은 메밀을 사용한 제품과 같은 제조시설에서 제조하고 있습니다."]);
    expect(s.notes).toEqual([]);
  });

  it("reads the four printed report numbers", () => {
    expect(c.label.reportNumbers).toEqual(["19760342001153", "198603600072", "2001054954178", "19720154001107"]);
  });
});

describe("allergen box names", () => {
  it("names the allergen, not the form our list files it under", () => {
    expect(declaredName("토마토")).toBe("tomato"); // the entry is 토마토페이스트 (tomato paste)
    expect(declaredName("아황산류")).toBe("sulfites");
    expect(declaredName("알류")).toBe("egg");
    expect(declaredName("홍합")).toBe("shellfish");
    expect(declaredName("정제수")).toBe("");
  });
});
