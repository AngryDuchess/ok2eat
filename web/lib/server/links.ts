// The app's only writable data: data/links.db (gitignored, created on first use).
// When a scanned barcode isn't in our data, the shopper can still find the product
// (by its 품목보고번호 or by name); the barcode → product link is kept so the next
// scan finds it. Nothing about the person is stored: only the barcode, the product,
// how it was matched and when. Links stay "unconfirmed" until the reviewer confirms
// or rejects them on /review. app.db is rebuilt by the export, so links live here.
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

export interface MissRow {
  code: string;
  count: number;
  first_seen: string;
  last_seen: string;
}

let db: DatabaseSync | null = null;
function open(): DatabaseSync {
  if (!db) {
    db = new DatabaseSync(join(process.cwd(), "data", "links.db"));
    db.exec(`
      CREATE TABLE IF NOT EXISTS links (code TEXT, product_id TEXT, method TEXT, status TEXT,
        created TEXT, reviewed TEXT, PRIMARY KEY (code, product_id));
      CREATE TABLE IF NOT EXISTS misses (code TEXT PRIMARY KEY, count INTEGER,
        first_seen TEXT, last_seen TEXT);`);
  }
  return db;
}

const now = () => new Date().toISOString().slice(0, 19).replace("T", " ");

/** Links a scan may use: everything not rejected. */
export function linksFor(code: string): LinkRow[] {
  return open().prepare("SELECT * FROM links WHERE code = ? AND status <> 'rejected' ORDER BY created")
    .all(code) as unknown as LinkRow[];
}

export function logMiss(code: string): void {
  const t = now();
  open().prepare(`INSERT INTO misses VALUES (?, 1, ?, ?)
    ON CONFLICT (code) DO UPDATE SET count = count + 1, last_seen = excluded.last_seen`).run(code, t, t);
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

/** For /review: links waiting for a decision, recent decisions, and barcodes nobody has linked yet. */
export function reviewQueue(): { pending: LinkRow[]; reviewed: LinkRow[]; misses: MissRow[] } {
  const d = open();
  return {
    pending: d.prepare("SELECT * FROM links WHERE status = 'unconfirmed' ORDER BY created DESC")
      .all() as unknown as LinkRow[],
    reviewed: d.prepare("SELECT * FROM links WHERE status <> 'unconfirmed' ORDER BY reviewed DESC LIMIT 50")
      .all() as unknown as LinkRow[],
    misses: d.prepare(`SELECT * FROM misses m WHERE NOT EXISTS
        (SELECT 1 FROM links l WHERE l.code = m.code AND l.status <> 'rejected')
      ORDER BY m.count DESC, m.last_seen DESC LIMIT 200`).all() as unknown as MissRow[],
  };
}
