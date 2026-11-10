// Barcode → product links made in the former miss flow: data/links.db (gitignored).
// The shopper found the product by its 품목보고번호 or by name, and the link was kept so
// the next scan finds it. Nothing about the person is stored: only the barcode, the
// product, how it was matched and when. Links stay "unconfirmed" until the reviewer
// confirms or rejects them on /review. app.db is rebuilt by the export, so links live
// here. Label scans of products we don't have are kept in scans.db (./scans.ts).
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

export type LinkMethod = "report_no" | "pick";
export type LinkStatus = "unconfirmed" | "confirmed" | "rejected";

export interface LinkRow {
  code: string;
  product_id: string;
  method: LinkMethod;
  status: LinkStatus;
  created: string;
  reviewed: string | null;
}

let db: DatabaseSync | null = null;
function open(): DatabaseSync {
  if (!db) {
    db = new DatabaseSync(join(process.cwd(), "data", "links.db"));
    // misses held only a barcode and a count, nothing to review: label scans replace them
    db.exec(`
      CREATE TABLE IF NOT EXISTS links (code TEXT, product_id TEXT, method TEXT, status TEXT,
        created TEXT, reviewed TEXT, PRIMARY KEY (code, product_id));
      DROP TABLE IF EXISTS misses;`);
  }
  return db;
}

const now = () => new Date().toISOString().slice(0, 19).replace("T", " ");

/** Links a scan may use: everything not rejected. */
export function linksFor(code: string): LinkRow[] {
  return open().prepare("SELECT * FROM links WHERE code = ? AND status <> 'rejected' ORDER BY created")
    .all(code) as unknown as LinkRow[];
}

/** Adds an unconfirmed link; an existing one (including a rejected one) is left as it is. */
export function addLink(code: string, productId: string, method: LinkMethod): LinkStatus {
  open().prepare("INSERT OR IGNORE INTO links VALUES (?, ?, ?, 'unconfirmed', ?, NULL)")
    .run(code, productId, method, now());
  return (open().prepare("SELECT status FROM links WHERE code = ? AND product_id = ?")
    .get(code, productId) as { status: LinkStatus }).status;
}

export function reviewLink(code: string, productId: string, status: "confirmed" | "rejected"): boolean {
  return open().prepare("UPDATE links SET status = ?, reviewed = ? WHERE code = ? AND product_id = ?")
    .run(status, now(), code, productId).changes > 0;
}

/** For /review: links waiting for a decision, and recent decisions. */
export function reviewQueue(): { pending: LinkRow[]; reviewed: LinkRow[] } {
  const d = open();
  return {
    pending: d.prepare("SELECT * FROM links WHERE status = 'unconfirmed' ORDER BY created DESC")
      .all() as unknown as LinkRow[],
    reviewed: d.prepare("SELECT * FROM links WHERE status <> 'unconfirmed' ORDER BY reviewed DESC LIMIT 50")
      .all() as unknown as LinkRow[],
  };
}
