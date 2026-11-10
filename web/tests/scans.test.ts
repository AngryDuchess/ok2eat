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

  // M5: the second look, reviewer edits, and two agreeing reads approved without the reviewer
  const items = (...keys: string[]) => keys.map((k) => ({ r: k, h: [], m: [[k, "exact", k, "high"]] })) as Product["items"];
  const clean = { same_package: true, flags: [], recommendation: "approve" as const, reason: "matches", seconds: 1 };
  const read = (barcode: string, its: Product["items"]) => scans.saveScan({
    identity: identity(barcode), text: "원재료명", fields, product: { ...product, items: its }, images: [photo],
  });

  it("approves a read automatically when an earlier one agrees and both checked clean", () => {
    const code = "8801117752804";
    const a = read(code, items("소맥분", "설탕"));
    scans.setCheck(a, clean);
    expect(scans.autoApprove(a)).toBeUndefined(); // one read alone isn't enough
    const b = read(code, items("설탕", "소맥분"));
    scans.setCheck(b, clean);
    expect(scans.autoApprove(b)).toBe(b);
    const decided = scans.scanQueue().reviewed.find((s) => s.id === b)!;
    expect(decided).toMatchObject({ status: "approved", decided_by: "auto" });
    expect(scans.approvedFor(code)?.id).toBe(`scan:${b}`);
  });

  it("doesn't when the reads differ, a check flagged something, or the read was corrected", () => {
    const code = "8801019606557";
    const a = read(code, items("소맥분", "설탕"));
    scans.setCheck(a, clean);
    const b = read(code, items("소맥분", "포도당"));
    scans.setCheck(b, clean);
    expect(scans.autoApprove(b)).toBeUndefined();
    const c = read(code, items("소맥분", "설탕"));
    scans.setCheck(c, { ...clean, recommendation: "fix", flags: [{ field: "ingredients", read: "설탕", printed: "설탕A", problem: "x" }] });
    expect(scans.autoApprove(c)).toBeUndefined();
    const d = read(code, items("소맥분", "설탕"));
    scans.setCheck(d, clean);
    scans.correctScan(d, "원재료명: 소맥분, 설탕", { ...product, items: items("소맥분", "설탕") });
    expect(scans.autoApprove(d)).toBeUndefined();
    scans.setCheck(a, { failed: "no answer in time" });
    expect(scans.scanQueue().pending.find((s) => s.id === a)?.check).toEqual({ failed: "no answer in time" });
  });

  it("keeps the reviewer's edit, which approval then uses", () => {
    const id = read("", items("소맥분"));
    expect(scans.forCheck(id)?.images).toHaveLength(1);
    expect(scans.editScan(id, { name: "새우깡 블랙", maker: "농심", text: "원재료명: 소맥분, 새우", product: { ...product, items: items("소맥분", "새우") } })).toBe(true);
    expect(scans.pendingText(id)).toBe("원재료명: 소맥분, 새우");
    expect(scans.approveScan(id)).toBe(true);
    expect(scans.approvedScan(`scan:${id}`)).toMatchObject({ name: "새우깡 블랙", items: items("소맥분", "새우") });
    expect(scans.forCheck(id)).toBeUndefined(); // decided: no photos, nothing to check
  });
});
