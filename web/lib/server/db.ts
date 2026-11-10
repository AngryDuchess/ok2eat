// Server-only access to data/app.db (built by pipeline/src/export.py) and, when it has
// been built, data/reports.db (every C002/C006 record, for the barcode-miss flow).
// Imported by route handlers only; it uses Node's built-in SQLite, read-only.
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { canonicalBarcode } from "../barcode";
import { makerKey } from "../resolve";
import type { Meta, Product, RawItem, SearchHit } from "../types";
import { linksFor } from "./links";
import { approvedFor, approvedScan } from "./scans";

let db: DatabaseSync | null = null;
function open(): DatabaseSync {
  db ??= new DatabaseSync(join(process.cwd(), "data", "app.db"), { readOnly: true });
  return db;
}

// null until built (python -m src.export --reports); checked again on each use until then
let reportsDb: DatabaseSync | null = null;
let reportsReasons: string[] = [];
function openReports(): DatabaseSync | null {
  const path = join(process.cwd(), "data", "reports.db");
  if (!reportsDb && existsSync(path)) {
    reportsDb = new DatabaseSync(path, { readOnly: true });
    reportsReasons = JSON.parse((reportsDb.prepare("SELECT value FROM meta WHERE key = 'meta'").get() as
      { value: string }).value).reasons;
  }
  return reportsDb;
}

let meta: Meta | null = null;
export function getMeta(): Meta {
  meta ??= JSON.parse((open().prepare("SELECT value FROM meta WHERE key = 'meta'").get() as
    { value: string }).value);
  return meta!;
}

interface ProductRow {
  id: string; source: Product["source"]; report_no: string; name: string; maker: string;
  category: string; ingredients: string; updated: string; items: Uint8Array;
}
const PRODUCT_COLUMNS = "id, source, report_no, name, maker, category, ingredients, updated, items";

function toProduct(r: ProductRow): Product {
  return {
    id: r.id, source: r.source, reportNo: r.report_no, name: r.name, maker: r.maker,
    category: r.category, ingredients: r.ingredients, updated: r.updated,
    items: JSON.parse(inflateSync(r.items).toString("utf-8")) as RawItem[],
  };
}

/** A product by id: an approved label scan ("scan:<id>"), else app.db first, then the full report set. */
export function getProduct(id: string): Product | undefined {
  if (id.startsWith("scan:")) return approvedScan(id);
  const r =open().prepare(`SELECT ${PRODUCT_COLUMNS} FROM products WHERE id = ?`).get(id) as
    ProductRow | undefined;
  if (r) return { ...toProduct(r), barcodes: barcodesOf(r.id) };
  const rr = openReports()?.prepare(`SELECT ${PRODUCT_COLUMNS} FROM products WHERE id = ?`).get(id) as
    ProductRow | undefined;
  return rr && { ...toProduct(rr), reasons: reportsReasons };
}

function barcodesOf(id: string): string[] {
  return (open().prepare("SELECT DISTINCT code FROM barcodes WHERE product_id = ? ORDER BY code")
    .all(id) as { code: string }[]).map((r) => r.code);
}

const SEARCH_LIMIT = 40;
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => "\\" + c);
const normalise = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

/** Names and makers containing the query. Names that start with it come first, then
 *  products with a current label or a retail barcode (rank), then shorter names; among
 *  one product's factory reports the most informative (most items recognised) wins. */
export function search(query: string): SearchHit[] {
  const q = normalise(query);
  if (!q) return [];
  const rows = open().prepare(`
    SELECT p.id, p.name, p.maker, p.category, p.source, p.rank,
           MAX(n.norm LIKE ? ESCAPE '\\') AS starts
    FROM names n JOIN products p ON p.id = n.product_id
    WHERE n.norm LIKE ? ESCAPE '\\' AND p.searchable = 1
    GROUP BY p.id
    ORDER BY starts DESC, p.rank DESC, length(p.name), p.recognised DESC, p.updated DESC
    LIMIT 200`).all(likeEscape(q) + "%", "%" + likeEscape(q) + "%") as unknown as SearchHit[];
  return onePerProduct(rows);
}

// one entry per product as shoppers see it: the same name from the same maker is
// usually the same product reported by several factories
function onePerProduct(rows: SearchHit[]): SearchHit[] {
  const seen = new Set<string>();
  const hits: SearchHit[] = [];
  for (const r of rows) {
    const key = `${r.name.replace(/\s+/g, "")}|${makerKey(r.maker)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    hits.push({ id: r.id, name: r.name, maker: r.maker, category: r.category, source: r.source });
    if (hits.length === SEARCH_LIMIT) break;
  }
  return hits;
}

/** Search for the miss flow: every report record (reports.db when built), optionally only
 *  the makers whose products share the scanned code's company prefix (see makerHint).
 *  With makers and no query, their most recent products. */
export function searchAll(query: string, code: string): SearchHit[] {
  const q = normalise(query);
  const makers = code ? makerHint(code)?.makers.map(normalise) ?? [] : [];
  if (!q && !makers.length) return [];
  const where: string[] = [];
  const args: string[] = [];
  const reports = openReports();
  // reports.db stores the search keys; app.db's products table doesn't, so compute them
  const nameCol = reports ? "norm" : "replace(lower(name), ' ', '')";
  const makerCol = reports ? "maker_norm" : "replace(lower(maker), ' ', '')";
  if (q) { where.push(`${nameCol} LIKE ? ESCAPE '\\'`); args.push("%" + likeEscape(q) + "%"); }
  if (makers.length) { where.push(`${makerCol} IN (${makers.map(() => "?").join(", ")})`); args.push(...makers); }
  const rows = (reports ?? open()).prepare(`
    SELECT id, name, maker, category, source FROM products
    WHERE ${where.join(" AND ")} AND name NOT LIKE '수출%'
    ORDER BY ${q ? `${nameCol} LIKE ? ESCAPE '\\' DESC, ` : ""}updated DESC, length(name)
    LIMIT 300`).all(...args, ...(q ? [likeEscape(q) + "%"] : [])) as unknown as SearchHit[];
  return onePerProduct(rows);
}

/** Products with this 품목(제조)보고번호, as printed on the package (hyphens and spaces ignored). */
export function lookupReport(number: string): Product[] {
  const no = number.replace(/\D/g, "");
  if (no.length < 8) return [];
  const ids = (open().prepare("SELECT id FROM products WHERE id = ? OR report_no = ? ORDER BY source = 'foodqr' DESC")
    .all(no, no) as { id: string }[]).map((r) => r.id);
  if (!ids.length && openReports()?.prepare("SELECT 1 FROM products WHERE id = ?").get(no)) ids.push(no);
  return ids.map(getProduct).filter((p): p is Product => p !== undefined);
}

/** Every product record a scanned code reaches, with its items: one code often reaches
 *  several factory reports, a reformulation or related products (lib/resolve.ts decides
 *  which one the shopper is holding), plus links made in the miss flow and the label
 *  scan the reviewer approved for it. */
export function lookupBarcode(code: string): Product[] {
  const c = canonicalBarcode(code);
  const ids = (open().prepare("SELECT DISTINCT product_id FROM barcodes WHERE code = ? ORDER BY product_id")
    .all(c) as { product_id: string }[]).map((r) => r.product_id);
  const products = ids.map(getProduct).filter((p): p is Product => p !== undefined);
  for (const l of linksFor(c)) {
    if (ids.includes(l.product_id)) continue;
    const p = getProduct(l.product_id);
    if (p) products.push({ ...p, link: { method: l.method, status: l.status as "unconfirmed" | "confirmed" } });
  }
  const scan = approvedFor(c);
  if (scan) products.push(scan);
  return products;
}

/** The company a barcode's prefix belongs to. Korean GS1 company prefixes are 880 plus
 *  4–6 digits, and the owner's products are often made by contract manufacturers (이디야's
 *  codes: 이디야 드림팩토리, 쟈뎅, 다익…). Takes the longest prefix with at least 3 known
 *  codes where one maker has at least half of them; `makers` lists every maker under it. */
export function makerHint(code: string): { maker: string; prefix: string; makers: string[] } | null {
  const c = canonicalBarcode(code);
  if (c.length !== 13 || !c.startsWith("880")) return null;
  for (const len of [10, 9, 8]) {
    const prefix = c.slice(0, len);
    const next = (Number(prefix) + 1).toString().padStart(len, "0"); // ≤ 10 digits: exact
    const rows = open().prepare(`
      SELECT p.maker, COUNT(DISTINCT b.code) AS n FROM barcodes b JOIN products p ON p.id = b.product_id
      WHERE b.code >= ? AND b.code < ? AND p.maker <> '' GROUP BY p.maker`).all(prefix, next) as
      { maker: string; n: number }[];
    const total = rows.reduce((s, r) => s + r.n, 0);
    if (total < 3) continue;
    const byKey = new Map<string, { maker: string; n: number; best: number }>();
    for (const r of rows) {
      const k = makerKey(r.maker);
      const e = byKey.get(k);
      if (!e) byKey.set(k, { maker: r.maker, n: r.n, best: r.n });
      else {
        e.n += r.n;
        if (r.n > e.best) { e.maker = r.maker; e.best = r.n; }
      }
    }
    const top = [...byKey.values()].sort((a, b) => b.n - a.n)[0];
    if (top.n * 2 < total) return null; // shared prefix: no single owner
    return { maker: top.maker, prefix, makers: rows.map((r) => r.maker) };
  }
  return null;
}
