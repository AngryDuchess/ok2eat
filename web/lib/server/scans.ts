// Label photo reads of products we don't have: data/scans.db and data/scan-photos/
// (written at runtime, gitignored). Each read is kept as a pending scan, with its photos,
// until the reviewer decides on /review. Pending scans are never shown to shoppers: a
// later scan of the same barcode is read again and kept as another read of the product.
// Approving one read makes it a product (id "scan:<id>") that barcode lookups return;
// the photos of every read of that barcode are deleted then, or on rejection.
// Right after saving, the photos and the read go to the model for a second look
// (`check`, pipeline/src/check.py); two reads of one barcode that agree, both with a
// clean check, are approved without the reviewer (user decision 2026-11-10).
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readsAgree, type Identity } from "../identity";
import type { Product, ReadCheck, ReadFields } from "../types";

export type ScanStatus = "pending" | "approved" | "superseded" | "rejected";

export interface ScanRow {
  id: number;
  created: string;
  /** canonical barcode, "" when neither scanned nor read off the photos */
  barcode: string;
  name: string;
  maker: string;
  via: Identity["via"];
  /** the maker's report the 품목보고번호 reached, if any */
  record_id: string;
  /** the label text that was read */
  text: string;
  /** the shopper's corrected text, when they fixed a misread word and checked again */
  corrected: string | null;
  /** the reviewer's text, when they corrected the read on /review */
  edited: string | null;
  photos: number;
  status: ScanStatus;
  reviewed: string | null;
  /** who approved or rejected it */
  decided_by: "reviewer" | "auto" | null;
}

/** The second look: null until it has run, {failed} when the model couldn't be reached. */
export type CheckState = ReadCheck | { failed: string } | null;

interface StoredRow extends ScanRow {
  fields: string; // ReadFields JSON
  product: string; // the assessed Product JSON (of the latest text: edited, corrected or read)
  entries: string; // ingredients learned at runtime: key -> [English name, note]
  check: string | null; // CheckState JSON
}

/** What /review shows of a scan */
export interface ScanView extends ScanRow {
  fields: ReadFields;
  check: CheckState;
}

// SCANS_DIR: the tests' own folder
const ROOT = process.env.SCANS_DIR ?? join(process.cwd(), "data");
const PHOTOS = join(ROOT, "scan-photos");

let db: DatabaseSync | null = null;
function open(): DatabaseSync {
  if (!db) {
    db = new DatabaseSync(join(ROOT, "scans.db"));
    db.exec(`
      CREATE TABLE IF NOT EXISTS scans (id INTEGER PRIMARY KEY, created TEXT, barcode TEXT,
        name TEXT, maker TEXT, via TEXT, record_id TEXT, text TEXT, corrected TEXT,
        fields TEXT, product TEXT, entries TEXT, photos INTEGER, status TEXT, reviewed TEXT);
      CREATE INDEX IF NOT EXISTS scans_barcode ON scans (barcode, status);`);
    // added in M5 to scans.db files from M4
    const have = new Set((db.prepare("PRAGMA table_info(scans)").all() as { name: string }[]).map((c) => c.name));
    for (const col of ["edited", "check", "decided_by"]) {
      if (!have.has(col)) db.exec(`ALTER TABLE scans ADD COLUMN "${col}" TEXT`);
    }
  }
  return db;
}

/** For the tests: Windows can't delete an open database. */
export function closeScans(): void {
  db?.close();
  db = null;
}

const now = () => new Date().toISOString().slice(0, 19).replace("T", " ");
const photoPath = (id: number, n: number) => join(PHOTOS, `${id}-${n}.jpg`);

/** Keeps a read for review. `images`: the JPEG data URLs (or bare base64) the shopper sent. */
export function saveScan(s: {
  identity: Identity; text: string; fields: ReadFields; product: Product;
  entries?: Record<string, [string, string]>; images: string[];
}): number {
  const { identity: i } = s;
  const id = Number(open().prepare(`INSERT INTO scans (created, barcode, name, maker, via, record_id, text,
      corrected, fields, product, entries, photos, status, reviewed)
    VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 'pending', NULL)`).run(
    now(), i.barcode ?? "", i.name, i.maker, i.via, i.record?.id ?? "", s.text,
    JSON.stringify(s.fields), JSON.stringify(s.product), JSON.stringify(s.entries ?? {}), s.images.length,
  ).lastInsertRowid);
  mkdirSync(PHOTOS, { recursive: true });
  s.images.forEach((img, n) => writeFileSync(photoPath(id, n), Buffer.from(img.replace(/^data:[^,]*,/, ""), "base64")));
  return id;
}

/** The shopper corrected the read text and checked it again: keep their text and its result. */
export function correctScan(id: number, text: string, product: Product,
  entries?: Record<string, [string, string]>): boolean {
  return open().prepare(`UPDATE scans SET corrected = ?, product = ?, entries = ?
    WHERE id = ? AND status = 'pending'`).run(text, JSON.stringify(product), JSON.stringify(entries ?? {}), id)
    .changes > 0;
}

/** The latest text of a pending read: the reviewer's, else the shopper's correction, else the read. */
export function pendingText(id: number): string | undefined {
  const r = open().prepare("SELECT text, corrected, edited FROM scans WHERE id = ? AND status = 'pending'").get(id) as
    { text: string; corrected: string | null; edited: string | null } | undefined;
  return r && (r.edited ?? r.corrected ?? r.text);
}

/** The reviewer corrected the read: their name, maker and text, and the text's new result. */
export function editScan(id: number, e: { name: string; maker: string; text: string; product: Product;
  entries?: Record<string, [string, string]> }): boolean {
  return open().prepare(`UPDATE scans SET name = ?, maker = ?, edited = ?, product = ?, entries = ?
    WHERE id = ? AND status = 'pending'`).run(e.name, e.maker, e.text, JSON.stringify(e.product),
    JSON.stringify(e.entries ?? {}), id).changes > 0;
}

/** A fresh result for the latest text (ingredients reviewed since the scan), kept before approving. */
export function refreshScan(id: number, product: Product, entries?: Record<string, [string, string]>): void {
  open().prepare("UPDATE scans SET product = ?, entries = ? WHERE id = ? AND status = 'pending'")
    .run(JSON.stringify(product), JSON.stringify(entries ?? {}), id);
}

/** What the second look needs: the read's fields and the photos as base64 (pending reads only). */
export function forCheck(id: number): { fields: ReadFields; images: string[] } | undefined {
  const r = open().prepare("SELECT fields, photos FROM scans WHERE id = ? AND status = 'pending'").get(id) as
    { fields: string; photos: number } | undefined;
  if (!r) return undefined;
  const images = Array.from({ length: r.photos }, (_, n) => scanPhoto(id, n)?.toString("base64"))
    .filter((b): b is string => !!b);
  return images.length ? { fields: JSON.parse(r.fields) as ReadFields, images } : undefined;
}

export function setCheck(id: number, check: ReadCheck | { failed: string }): void {
  open().prepare(`UPDATE scans SET "check" = ? WHERE id = ?`).run(JSON.stringify(check), id);
}

const clean = (c: CheckState): boolean =>
  !!c && !("failed" in c) && c.same_package && c.recommendation === "approve" && c.flags.length === 0;

/** Approves read `id` without the reviewer when an earlier pending read of its barcode agrees
 *  with it and both checks are clean. Reads someone corrected aren't approved this way.
 *  Returns the id approved, if any. */
export function autoApprove(id: number): number | undefined {
  const d = open();
  const rows = (sql: string, ...args: (string | number)[]) => d.prepare(`SELECT id, barcode, product, "check",
    corrected, edited FROM scans WHERE ${sql}`).all(...args) as unknown as
    { id: number; barcode: string; product: string; check: string | null; corrected: string | null; edited: string | null }[];
  const usable = (r: (ReturnType<typeof rows>)[number]) =>
    r.corrected === null && r.edited === null && clean(r.check && JSON.parse(r.check));
  const [s] = rows("id = ? AND status = 'pending'", id);
  if (!s || !s.barcode || !usable(s)) return undefined;
  const p = JSON.parse(s.product) as Product;
  if (!p.items.length) return undefined;
  const agrees = rows("barcode = ? AND status = 'pending' AND id <> ?", s.barcode, id)
    .some((o) => usable(o) && readsAgree(p, JSON.parse(o.product) as Product));
  return agrees && approveScan(id, "auto") ? id : undefined;
}

export function scanPhoto(id: number, n: number): Buffer | undefined {
  const row = open().prepare("SELECT photos FROM scans WHERE id = ?").get(id) as { photos: number } | undefined;
  if (!row || !Number.isInteger(n) || n < 0 || n >= row.photos) return undefined;
  try {
    return readFileSync(photoPath(id, n));
  } catch {
    return undefined; // deleted after the decision
  }
}

function deletePhotos(rows: { id: number; photos: number }[]): void {
  for (const r of rows) for (let n = 0; n < r.photos; n++) rmSync(photoPath(r.id, n), { force: true });
}

/** Approves read `id` as the product for its barcode: the barcode's other pending reads are
 *  superseded, and every read's photos of that barcode are deleted. */
export function approveScan(id: number, by: "reviewer" | "auto" = "reviewer"): boolean {
  const d = open();
  const row = d.prepare("SELECT id, barcode, photos FROM scans WHERE id = ? AND status = 'pending'").get(id) as
    { id: number; barcode: string; photos: number } | undefined;
  if (!row) return false;
  const t = now();
  const others = row.barcode
    ? d.prepare("SELECT id, photos FROM scans WHERE barcode = ? AND status = 'pending' AND id <> ?")
      .all(row.barcode, id) as { id: number; photos: number }[]
    : [];
  d.exec("BEGIN");
  try {
    // an earlier approved read of this barcode gives way to the newer one
    if (row.barcode) {
      d.prepare("UPDATE scans SET status = 'superseded', reviewed = ? WHERE barcode = ? AND status IN ('pending', 'approved') AND id <> ?")
        .run(t, row.barcode, id);
    }
    d.prepare("UPDATE scans SET status = 'approved', reviewed = ?, decided_by = ? WHERE id = ?").run(t, by, id);
    d.exec("COMMIT");
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
  deletePhotos([row, ...others]);
  return true;
}

export function rejectScan(id: number): boolean {
  const d = open();
  const row = d.prepare("SELECT id, photos FROM scans WHERE id = ? AND status = 'pending'").get(id) as
    { id: number; photos: number } | undefined;
  if (!row) return false;
  d.prepare("UPDATE scans SET status = 'rejected', reviewed = ?, decided_by = 'reviewer' WHERE id = ?").run(now(), id);
  deletePhotos([row]);
  return true;
}

/** An approved read as a product: what shoppers get for its barcode. */
function toProduct(r: StoredRow): Product {
  const p = JSON.parse(r.product) as Product;
  const entries = JSON.parse(r.entries) as Record<string, [string, string]>;
  return {
    ...p, id: `scan:${r.id}`, source: "scan", name: r.name, maker: r.maker,
    category: p.category ?? "", barcodes: r.barcode ? [r.barcode] : [],
    updated: r.created.slice(0, 10).replace(/-/g, ""),
    ...(Object.keys(entries).length ? { entries } : {}),
  };
}

/** The approved product for this barcode, if there is one. */
export function approvedFor(code: string): Product | undefined {
  const r = open().prepare("SELECT * FROM scans WHERE barcode = ? AND status = 'approved' ORDER BY id DESC")
    .get(code) as StoredRow | undefined;
  return r && toProduct(r);
}

/** A product by its "scan:<id>" id; only approved reads are products. */
export function approvedScan(id: string): Product | undefined {
  const n = Number(id.slice("scan:".length));
  if (!Number.isInteger(n)) return undefined;
  const r = open().prepare("SELECT * FROM scans WHERE id = ? AND status = 'approved'").get(n) as StoredRow | undefined;
  return r && toProduct(r);
}

const VIEW_COLUMNS = `id, created, barcode, name, maker, via, record_id, text, corrected, edited, photos, status,
  reviewed, decided_by, fields, "check"`;
type ViewRow = ScanRow & { fields: string; check: string | null };
const view = (r: ViewRow): ScanView =>
  ({ ...r, fields: JSON.parse(r.fields) as ReadFields, check: r.check ? JSON.parse(r.check) as CheckState : null });

/** For /review: pending reads, newest first (grouping by barcode is the page's), and recent decisions. */
export function scanQueue(): { pending: ScanView[]; reviewed: ScanView[] } {
  const d = open();
  const rows = (sql: string) => (d.prepare(`SELECT ${VIEW_COLUMNS} FROM scans ${sql}`).all() as
    unknown as ViewRow[]).map(view);
  return {
    pending: rows("WHERE status = 'pending' ORDER BY id DESC"),
    reviewed: rows("WHERE status <> 'pending' ORDER BY reviewed DESC, id DESC LIMIT 50"),
  };
}
