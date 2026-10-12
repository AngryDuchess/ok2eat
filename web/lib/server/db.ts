// Server-only access to data/app.db (built by pipeline/src/export.py).
// Imported by route handlers only; it uses Node's built-in SQLite, read-only.
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { canonicalBarcode } from "../barcode";
import type { Meta, Product, RawItem, SearchHit } from "../types";

let db: DatabaseSync | null = null;
function open(): DatabaseSync {
  db ??= new DatabaseSync(join(process.cwd(), "data", "app.db"), { readOnly: true });
  return db;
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

export function getProduct(id: string): Product | undefined {
  const r = open().prepare(
    "SELECT id, source, report_no, name, maker, category, ingredients, updated, items " +
    "FROM products WHERE id = ?").get(id) as ProductRow | undefined;
  if (!r) return undefined;
  return {
    id: r.id, source: r.source, reportNo: r.report_no, name: r.name, maker: r.maker,
    category: r.category, ingredients: r.ingredients, updated: r.updated,
    items: JSON.parse(inflateSync(r.items).toString("utf-8")) as RawItem[],
    barcodes: barcodesOf(r.id),
  };
}

function barcodesOf(id: string): string[] {
  return (open().prepare("SELECT DISTINCT code FROM barcodes WHERE product_id = ? ORDER BY code")
    .all(id) as { code: string }[]).map((r) => r.code);
}

const SEARCH_LIMIT = 40;

/** Names and makers containing the query. Names that start with it come first, then
 *  products with a current label or a retail barcode (rank), then shorter names; among
 *  one product's factory reports the most informative (most items recognised) wins. */
export function search(query: string): SearchHit[] {
  const q = query.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
  if (!q) return [];
  const like = "%" + q.replace(/[\\%_]/g, (c) => "\\" + c) + "%";
  const prefix = q.replace(/[\\%_]/g, (c) => "\\" + c) + "%";
  const rows = open().prepare(`
    SELECT p.id, p.name, p.maker, p.category, p.source, p.rank,
           MAX(n.norm LIKE ? ESCAPE '\\') AS starts
    FROM names n JOIN products p ON p.id = n.product_id
    WHERE n.norm LIKE ? ESCAPE '\\' AND p.searchable = 1
    GROUP BY p.id
    ORDER BY starts DESC, p.rank DESC, length(p.name), p.recognised DESC, p.updated DESC
    LIMIT 200`).all(prefix, like) as unknown as (SearchHit & { rank: number; starts: number })[];
  // one entry per product as shoppers see it: the same name from the same maker is
  // usually the same product reported by several factories
  const seen = new Set<string>();
  const hits: SearchHit[] = [];
  for (const r of rows) {
    const key = `${r.name.replace(/\s+/g, "")}|${r.maker}`;
    if (seen.has(key)) continue;
    seen.add(key);
    hits.push({ id: r.id, name: r.name, maker: r.maker, category: r.category, source: r.source });
    if (hits.length === SEARCH_LIMIT) break;
  }
  return hits;
}

/** Products a scanned code reaches, best first: a current label, then the report with
 *  the most recognised ingredients (some factories report only component categories
 *  such as 유탕면, 복합조미식품), then the most recent. */
export function lookupBarcode(code: string): SearchHit[] {
  return open().prepare(`
    SELECT DISTINCT p.id, p.name, p.maker, p.category, p.source
    FROM barcodes b JOIN products p ON p.id = b.product_id
    WHERE b.code = ?
    ORDER BY p.source = 'foodqr' DESC, p.recognised DESC, p.updated DESC`).all(canonicalBarcode(code)) as
    unknown as SearchHit[];
}
