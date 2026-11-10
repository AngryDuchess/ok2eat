// Label scans kept for review (lib/server/scans.ts): hidden until approved, photos deleted
// on a decision, one approved read per barcode.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Identity } from "../lib/identity";
import type { Product, ReadFields } from "../lib/types";

const dir = mkdtempSync(join(tmpdir(), "scans-"));
let scans: typeof import("../lib/server/scans");

beforeAll(async () => {
  process.env.SCANS_DIR = dir;
  scans = await import("../lib/server/scans");
});
afterAll(() => {
  scans.closeScans();
  rmSync(dir, { recursive: true, force: true });
});

const EAN = "8801062318179";
const fields: ReadFields = {
  product_name: "새우깡", maker: "농심", barcode: EAN, ingredients: "소맥분", allergen_box: "",
  facility_sentences: [], report_numbers: [], unreadable: [],
};
const product: Product = { id: "label", name: "", maker: "", category: "", ingredients: "소맥분", items: [] };
const identity = (barcode?: string): Identity => ({ kind: "named", via: "label", name: "새우깡", maker: "농심", barcode });
const photo = "data:image/jpeg;base64," + Buffer.from("jpeg bytes").toString("base64");

const save = (barcode?: string) =>
  scans.saveScan({ identity: identity(barcode), text: "원재료명: 소맥분", fields, product, images: [photo, photo] });
const photoFiles = (id: number) => [0, 1].map((n) => existsSync(join(dir, "scan-photos", `${id}-${n}.jpg`)));

describe("scans", () => {
  it("keeps a read with its photos, hidden until approved", () => {
    const id = save(EAN);
    expect(scans.scanPhoto(id, 1)?.toString()).toBe("jpeg bytes");
    expect(scans.scanPhoto(id, 2)).toBeUndefined();
    expect(scans.approvedFor(EAN)).toBeUndefined();
    expect(scans.approvedScan(`scan:${id}`)).toBeUndefined();
    expect(scans.scanQueue().pending.map((s) => s.id)).toContain(id);
  });

  it("saves the shopper's corrected text on a pending read", () => {
    const id = save("");
    const fixed = { ...product, ingredients: "소맥분, 설탕" };
    expect(scans.correctScan(id, "원재료명: 소맥분, 설탕", fixed)).toBe(true);
    const s = scans.scanQueue().pending.find((x) => x.id === id)!;
    expect(s.corrected).toBe("원재료명: 소맥분, 설탕");
    expect(scans.correctScan(999, "x", fixed)).toBe(false);
  });

  it("approving a read makes it the barcode's product and supersedes the other reads", () => {
    const first = scans.scanQueue().pending.find((s) => s.barcode === EAN)!.id;
    const second = save(EAN);
    expect(scans.approveScan(second)).toBe(true);
    const p = scans.approvedFor(EAN)!;
    expect(p).toMatchObject({ id: `scan:${second}`, source: "scan", name: "새우깡", maker: "농심", barcodes: [EAN] });
    expect(scans.approvedScan(`scan:${second}`)?.id).toBe(`scan:${second}`);
    const statuses = Object.fromEntries(scans.scanQueue().reviewed.map((s) => [s.id, s.status]));
    expect(statuses[first]).toBe("superseded");
    expect(photoFiles(first)).toEqual([false, false]);
    expect(photoFiles(second)).toEqual([false, false]);
    expect(scans.approveScan(second)).toBe(false); // already decided
    expect(scans.correctScan(second, "x", product)).toBe(false);
  });

  it("rejecting deletes the photos and shows nothing", () => {
    const id = save("8801043014830");
    expect(scans.rejectScan(id)).toBe(true);
    expect(photoFiles(id)).toEqual([false, false]);
    expect(scans.approvedFor("8801043014830")).toBeUndefined();
  });
});
