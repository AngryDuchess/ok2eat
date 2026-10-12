// Parity: the TypeScript aggregation must reproduce judge() for every fixture
// (300 random products × 9 profiles, written by pipeline/src/export.py; each case
// carries its product and the fixture file carries the meta tables).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { canonicalBarcode, validBarcode } from "../lib/barcode";
import { judgeProduct, profileRules } from "../lib/verdict";
import type { Meta, Product, Profile } from "../lib/types";

const read = <T>(path: string): T => JSON.parse(readFileSync(path, "utf-8"));

interface Case {
  product: Product;
  profile: Profile;
  verdict: {
    overall: string;
    findings: { raw: string; path: string[]; severity: string; hits: string[][] }[];
    completeness: { items: number; recognised: number; unassessed: number; complete: boolean };
    caveats: string[];
  };
}

const { meta, cases } = read<{ meta: Meta; cases: Case[] }>(
  join(__dirname, "fixtures", "judge_cases.json"));

describe("verdict parity with judge()", () => {
  it("has fixtures", () => expect(cases.length).toBeGreaterThan(1000));

  it("matches every fixture", () => {
    for (const c of cases) {
      const v = judgeProduct(c.product, c.profile, meta);
      const got = {
        overall: v.overall,
        findings: v.findings.map((f) => ({
          raw: f.raw, path: f.path, severity: f.severity,
          hits: f.hits.map((h) => [h.rule, h.level, h.reason, h.via]),
        })),
        completeness: v.completeness,
        caveats: v.caveats,
      };
      expect(got, `${c.product.id} ${JSON.stringify(c.profile)}`).toEqual(c.verdict);
    }
  });
});

describe("profileRules", () => {
  const none: Profile = {
    halal: false, avoidPork: false, avoidAlcohol: false, vegetarian: false, vegan: false, allergens: [],
  };
  it("halal includes pork but not the strict alcohol rule", () => {
    expect(profileRules({ ...none, halal: true })).toEqual(["pork", "halal"]);
  });
  it("vegan includes vegetarian; allergens are sorted", () => {
    expect(profileRules({ ...none, vegan: true, allergens: ["wheat", "milk"] }))
      .toEqual(["vegetarian", "vegan", "allergen:milk", "allergen:wheat"]);
  });
});

describe("barcodes", () => {
  it("canonicalises like the pipeline", () => {
    expect(canonicalBarcode("08801043014809")).toBe("8801043014809");
    expect(canonicalBarcode("012345678905")).toBe("0012345678905");
    expect(canonicalBarcode("8801043014809")).toBe("8801043014809");
  });
  it("checks the check digit", () => {
    expect(validBarcode("8801043014809")).toBe(true);
    expect(validBarcode("8801043014808")).toBe(false);
    expect(validBarcode("123")).toBe(false);
  });
});
