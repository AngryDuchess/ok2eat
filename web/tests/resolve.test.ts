// Barcode resolution and the results-page summary, on real records
// (fixtures/scan_cases.json, written by pipeline/src/export.py from app.db).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { identityOf, makerKey, nameKey, recipeOf, resolveBarcode } from "../lib/resolve";
import { listNames, summarise } from "../lib/summary";
import type { Meta, Product, Profile } from "../lib/types";

const { meta, barcodes } = JSON.parse(readFileSync(join(__dirname, "fixtures", "scan_cases.json"), "utf-8")) as
  { meta: Meta; barcodes: Record<string, Product[]> };

const none: Profile = {
  halal: false, avoidPork: false, avoidAlcohol: false, vegetarian: false, vegan: false, allergens: [],
};
const halal = { ...none, halal: true };
const milk = { ...none, allergens: ["milk"] };

const BANANA = "88002798";
const BULDAK = "8801073210363";
const SHIN = "8801043014809";
const OREO = "8801037088144";
const NEOGURI = "8801043004008";

describe("product identity", () => {
  it("drops legal form and factory from the maker", () => {
    expect(makerKey("(주)빙그레김해공장")).toBe("빙그레");
    expect(makerKey("(주)빙그레")).toBe("빙그레");
    expect(makerKey("삼양식품(주)원주공장")).toBe("삼양식품");
    expect(makerKey("미가방 유한회사")).toBe("미가방");
  });
  it("drops spacing, brackets and the maker's name from the product name", () => {
    expect(nameKey("빙그레 바나나맛 우유", "(주)빙그레")).toBe("바나나맛우유");
    expect(nameKey("신(辛)라면", "(주)농심")).toBe("신라면");
  });
  it("treats banana milk's three records as one product", () => {
    expect(new Set(barcodes[BANANA].map(identityOf)).size).toBe(1);
  });
  it("tells a reformulation apart from the same recipe at another factory", () => {
    const recipes = barcodes[BANANA].map(recipeOf);
    expect(new Set(recipes).size).toBe(2);
  });
});

describe("resolveBarcode", () => {
  it("opens banana milk directly, on the recipe most records share", () => {
    const r = resolveBarcode(barcodes[BANANA], halal, meta)!;
    expect(r.kind).toBe("agree");
    expect(r.candidates).toHaveLength(3);
    expect(r.shown.product.ingredients).not.toContain("복합조미식품"); // not the odd 2025 recipe
    expect(r.shown.verdict.overall).toBe("주의");
  });

  it("shows the base product when related products agree (Buldak)", () => {
    const r = resolveBarcode(barcodes[BULDAK], halal, meta)!;
    expect(r.kind).toBe("agree");
    expect(r.choices).toHaveLength(3);
    expect(r.shown.product.name).toBe("불닭볶음면");
  });

  it("collapses 신라면's four factory reports, showing a detailed one", () => {
    const r = resolveBarcode(barcodes[SHIN], halal, meta)!;
    expect(r.choices).toHaveLength(1);
    expect(r.shown.verdict.completeness.items).toBeGreaterThan(3);
  });

  it("shows the most cautious report when one product's reports disagree (너구리)", () => {
    const r = resolveBarcode(barcodes[NEOGURI], halal, meta)!;
    expect(r.kind).toBe("differ");
    expect(r.shown.verdict.overall).toBe("주의");
  });

  it("asks only when different products give different verdicts", () => {
    // make one Oreo flavour clash with the others: drop its milk ingredients
    const [base, ...rest] = barcodes[OREO];
    const dairyFree = { ...rest[0], items: rest[0].items.filter((it) => !/유청|유당/.test(it.r)) };
    const r = resolveBarcode([base, dairyFree, rest[1]], milk, meta)!;
    expect(r.kind).toBe("choose");
    expect(r.choices).toHaveLength(3);
    expect(resolveBarcode(barcodes[OREO], milk, meta)!.kind).toBe("agree");
  });

  it("never shows a less cautious record than another record of the same product", () => {
    for (const ps of Object.values(barcodes)) {
      for (const p of [halal, milk, { ...none, vegan: true }]) {
        const r = resolveBarcode(ps, p, meta)!;
        if (r.kind === "choose") continue;
        const order = { 회피: 3, 주의: 2, "확인 불가": 1, 안전: 0 };
        const same = r.candidates.filter((c) => c.identity === r.shown.identity);
        for (const c of same) expect(order[r.shown.verdict.overall]).toBeGreaterThanOrEqual(order[c.verdict.overall]);
      }
    }
  });

  it("returns nothing for an unknown code", () => {
    expect(resolveBarcode([], halal, meta)).toBeUndefined();
  });
});

describe("summarise", () => {
  const summary = (code: string, p: Profile) => {
    const r = resolveBarcode(barcodes[code], p, meta)!;
    return summarise(r.shown.product, r.shown.verdict, p, meta);
  };

  it("names each 주의 ingredient with its own reason (Oreo, halal)", () => {
    const s = summary(OREO, halal);
    // 바닐린 is no concern since 2026-10-13 (crystalline, no ethanol carrier)
    expect(s.headline).toBe("유청 (whey) and 향료 (natural flavor): source not stated");
    expect(s.evidence.map((g) => g.items[0].raw)).toEqual(["유청", "향료"]);
    expect(s.evidence.find((g) => g.items[0].raw === "유청")!.reason).toMatch(/rennet/);
    expect(new Set(s.evidence.map((g) => g.reason)).size).toBe(2); // no repeated generic text
  });

  it("counts repeated ingredients once (banana milk: 향료, 향료)", () => {
    const s = summary(BANANA, halal);
    expect(s.evidence).toHaveLength(1);
    expect(s.evidence[0].items).toEqual([expect.objectContaining({ raw: "향료", count: 2 })]);
    expect(s.gaps).toEqual([]); // 카로틴 and 바나나농축과즙 are recognised since 2026-10-13
  });

  it("puts the culprit first for 회피 (milk allergy)", () => {
    const s = summary(OREO, milk);
    expect(s.headline).toBe("Contains 유당 (lactose) and 유청 (whey)");
    expect(s.explanation).toBe("You listed milk as an allergen. Other ingredients don't change this.");
    expect(s.nextAction).toBeUndefined();
  });

  it("points to the allergen box when the report has only categories (Buldak)", () => {
    const s = summary(BULDAK, halal);
    // shown as 주의: name what couldn't be checked; a category can hide pork (얼큰한너구리)
    expect(s.headline).toBe("복합조미식품 (compound seasoning), 소스 (sauce) and 유탕면 (fried noodles): contents not stated");
    expect(s.explanation).toMatch(/^No pork or other non-halal items in the rest of the list\./);
    expect(s.explanation).toMatch(/listed only as a category, so what's inside isn't stated/);
    expect(s.gaps).toEqual([expect.objectContaining({ kind: "category" })]);
    expect(s.nextAction).toContain("돼지고기 (pork)");
    expect(summary(BULDAK, milk).nextAction).toContain("우유 (milk)");
  });

  it("lists names", () => {
    expect(listNames(["A"])).toBe("A");
    expect(listNames(["A", "B"], 3, "or")).toBe("A or B");
    expect(listNames(["A", "B", "C", "D", "E"])).toBe("A, B and 3 more");
  });
});
