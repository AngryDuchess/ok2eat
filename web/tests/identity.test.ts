// Which product a label scan is (lib/identity.ts): barcode, then report number, then
// Open Food Facts, then the printed name and maker; and the label's list against the record's.
import { describe, expect, it, vi } from "vitest";
import { compareLists, identify, keepForReview, readsAgree, type Lookups } from "../lib/identity";
import type { Product, RawItem, ReadFields } from "../lib/types";

const item = (r: string, key?: string, extra: Partial<RawItem> = {}): RawItem =>
  ({ r, h: [], ...(key ? { m: [[key, "exact", r, "high"]] } : {}), ...extra });

const product = (id: string, items: RawItem[], extra: Partial<Product> = {}): Product =>
  ({ id, name: `name ${id}`, maker: `maker ${id}`, category: "과자", ingredients: "", items, ...extra });

const label = product("label", [
  item("소맥분(밀:미국산)", "밀가루"), item("밀", "밀가루", { p: 0 }), item("백설탕", "설탕"),
  item("해물페이스트 3.5%"), item("우유", "우유", { d: 1 }),
]);

const fields = (f: Partial<ReadFields> = {}): ReadFields => ({
  product_name: "", maker: "", barcode: "", ingredients: "", allergen_box: "",
  facility_sentences: [], report_numbers: [], unreadable: [], ...f,
});

const lookups = (l: Partial<Lookups> = {}): Lookups => ({
  barcode: () => [], report: () => [], openFoodFacts: vi.fn(async () => undefined), ...l,
});

// a valid EAN-13 (check digit 9) and the same code as a GTIN-14
const EAN = "8801062318179";

describe("identify", () => {
  it("matches by barcode first, ignoring a code with a wrong check digit", async () => {
    const rec = product("barcode", label.items);
    const l = lookups({ barcode: (c) => (c === EAN ? [rec] : []), report: () => [product("report", [])] });
    expect(await identify(fields({ barcode: "0" + EAN }), label, ["1"], l))
      .toMatchObject({ kind: "matched", via: "barcode", barcode: EAN, record: { id: "barcode" } });
    expect(await identify(fields({ barcode: "8801062318170" }), label, ["1"], l))
      .toMatchObject({ kind: "matched", via: "report", barcode: undefined, record: { id: "report" } });
  });

  it("picks the record whose ingredients are most like the label's", async () => {
    const old = product("old", [item("설탕", "설탕"), item("전분", "전분")]);
    const current = product("current", [item("밀가루", "밀가루"), item("설탕", "설탕"), item("해물페이스트")]);
    const l = lookups({ report: () => [old, current] });
    expect((await identify(fields(), label, ["19830308010216"], l)).record?.id).toBe("current");
  });

  it("keeps the printed name over the record's", async () => {
    const l = lookups({ barcode: () => [product("rec", label.items)] });
    expect(await identify(fields({ barcode: EAN, product_name: "큰컵 치즈불닭볶음면" }), label, [], l))
      .toMatchObject({ name: "큰컵 치즈불닭볶음면", maker: "maker rec" });
    expect((await identify(fields({ barcode: EAN }), label, [], l)).name).toBe("name rec");
  });

  it("names the product from Open Food Facts when the barcode isn't in our data", async () => {
    const openFoodFacts = vi.fn(async () => ({ name: "Biscoff", brand: "Lotus" }));
    expect(await identify(fields({ barcode: EAN }), label, [], lookups({ openFoodFacts })))
      .toEqual({ kind: "named", via: "openfoodfacts", name: "Biscoff", maker: "Lotus", barcode: EAN });
    // the printed name wins; Open Food Facts fills in the missing maker
    expect(await identify(fields({ barcode: EAN, product_name: "로투스 비스코프" }), label, [], lookups({ openFoodFacts })))
      .toMatchObject({ kind: "named", name: "로투스 비스코프", maker: "Lotus" });
  });

  it("names the product from the label alone when it prints the name and maker", async () => {
    const l = lookups();
    expect(await identify(fields({ barcode: EAN, product_name: "빈츠", maker: "롯데웰푸드(주)" }), label, [], l))
      .toMatchObject({ kind: "named", via: "label", name: "빈츠", maker: "롯데웰푸드(주)" });
    expect(l.openFoodFacts).not.toHaveBeenCalled();
  });

  it("is unsure without a record, or a name and a maker", async () => {
    for (const f of [fields(), fields({ product_name: "빈츠" }), fields({ maker: "롯데웰푸드(주)" })]) {
      expect((await identify(f, label, [], lookups())).kind).toBe("unsure");
    }
    // reads cached before M3 have no maker or barcode
    const old = { ...fields({ product_name: "빈츠" }), maker: undefined, barcode: undefined };
    expect((await identify(old, label, [], lookups())).kind).toBe("unsure");
  });
});

describe("compareLists", () => {
  it("compares top-level ingredients by entry, without origin, percentage or the allergen box", () => {
    const record = product("r", [item("밀가루", "밀가루"), item("설탕", "설탕"), item("해물페이스트")]);
    expect(compareLists(label, record)).toEqual({ same: true, added: [], missing: [] });
  });

  it("lists what only the label and only the record have", () => {
    const record = product("r", [item("밀가루", "밀가루"), item("물엿", "물엿"), item("탄산수소나트륨")]);
    expect(compareLists(label, record)).toEqual({
      same: false, added: ["백설탕", "해물페이스트"], missing: ["물엿", "탄산수소나트륨"],
    });
  });
});

describe("keepForReview", () => {
  const rec = product("rec", []);
  it("keeps scans of products we don't have, and report matches that bring a new barcode", () => {
    expect(keepForReview({ kind: "unsure", via: "label", name: "", maker: "" })).toBe(true);
    expect(keepForReview({ kind: "named", via: "openfoodfacts", name: "a", maker: "b", barcode: EAN })).toBe(true);
    expect(keepForReview({ kind: "matched", via: "report", name: "a", maker: "b", barcode: EAN, record: rec })).toBe(true);
    expect(keepForReview({ kind: "matched", via: "report", name: "a", maker: "b", record: rec })).toBe(false);
    expect(keepForReview({ kind: "matched", via: "barcode", name: "a", maker: "b", barcode: EAN, record: rec })).toBe(false);
  });
});

describe("readsAgree", () => {
  it("needs the same ingredients and the same allergen declaration", () => {
    const a = product("a", [item("소맥분", "밀가루"), item("백설탕", "설탕"), item("우유", "우유", { d: 1 })]);
    const reordered = product("b", [item("설탕", "설탕"), item("밀가루", "밀가루"), item("우유", "우유", { d: 1 })]);
    expect(readsAgree(a, reordered)).toBe(true);
    expect(readsAgree(a, product("c", [item("소맥분", "밀가루"), item("백설탕", "설탕")]))).toBe(false);
    expect(readsAgree(a, product("d", [item("소맥분", "밀가루"), item("우유", "우유", { d: 1 })]))).toBe(false);
  });
});
