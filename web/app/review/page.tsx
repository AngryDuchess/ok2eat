"use client";
// The reviewer's page: label scans of products we don't have (shoppers don't see them until one
// is approved), and barcode links from the former miss flow. Open it on the laptop
// (localhost), or set REVIEW_TOKEN in web/.env.local and enter it here.
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { ReadFields } from "@/lib/types";

interface ScanItem {
  id: number; created: string; barcode: string; name: string; maker: string;
  via: "barcode" | "report" | "openfoodfacts" | "label"; record_id: string; text: string;
  corrected: string | null; photos: number; status: string; reviewed: string | null; fields: ReadFields;
}
interface LinkItem {
  code: string; product_id: string; method: "report_no" | "pick"; status: string;
  created: string; reviewed: string | null; name: string; maker: string; reportNo: string;
}
interface Queue {
  scans: { pending: ScanItem[]; reviewed: ScanItem[] };
  links: { pending: LinkItem[]; reviewed: LinkItem[] };
}

const TOKEN_KEY = "reviewToken.v1";
const METHOD = { report_no: "typed report number", pick: "picked by name" };
const VIA = {
  barcode: "barcode records", report: "the 품목보고번호 on the label", openfoodfacts: "Open Food Facts",
  label: "as printed on the label",
};

function storedToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Pending reads of one product: one group per barcode, newest first; reads without a barcode stand alone. */
function byProduct(scans: ScanItem[]): ScanItem[][] {
  const groups = new Map<string, ScanItem[]>();
  for (const s of scans) {
    const key = s.barcode || `#${s.id}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  return [...groups.values()];
}

export default function ReviewPage() {
  const [queue, setQueue] = useState<Queue | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "error">("loading");
  const [token, setToken] = useState("");

  const load = useCallback((t: string) => {
    fetch("/api/review", { headers: { "x-review-token": t } }).then(async (r) => {
      if (r.status === 403) return setState("forbidden");
      if (!r.ok) return setState("error");
      setQueue(await r.json());
      setState("ready");
    }, () => setState("error"));
  }, []);

  useEffect(() => load(storedToken()), [load]);

  async function decide(body: object) {
    await fetch("/api/review", {
      method: "POST",
      headers: { "content-type": "application/json", "x-review-token": storedToken() },
      body: JSON.stringify(body),
    });
    load(storedToken());
  }

  if (state === "loading") return <p className="text-sm text-faint">Loading…</p>;
  if (state === "error") return <p className="text-avoid">Couldn&apos;t load the review list.</p>;
  if (state === "forbidden") {
    return (
      <form className="space-y-3" onSubmit={(e) => {
        e.preventDefault();
        try { localStorage.setItem(TOKEN_KEY, token); } catch { /* kept for this request only */ }
        load(token);
      }}>
        <h1 className="text-2xl font-bold text-navy">Review</h1>
        <p className="text-sm text-muted">Open this page on the laptop running the app, or enter the review token.</p>
        <input type="password" value={token} onChange={(e) => setToken(e.target.value)}
          className="w-full rounded-lg border border-line px-3 py-2" placeholder="REVIEW_TOKEN" />
        <button type="submit" className="rounded-lg bg-accent px-4 py-2 font-semibold text-white">Open</button>
      </form>
    );
  }

  const { scans, links } = queue!;
  const groups = byProduct(scans.pending);
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-bold text-navy">Review</h1>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-navy">New products <span className="text-sm font-normal text-muted">({groups.length})</span></h2>
        <p className="text-sm text-muted">
          Label scans of products we don&apos;t have. Shoppers don&apos;t see them until you approve one read: then
          the next scan of that barcode gets it. Approving or rejecting deletes the photos.
        </p>
        {groups.length === 0 && <p className="text-sm text-faint">Nothing waiting.</p>}
        <ul className="space-y-4">
          {groups.map((reads) => (
            <li key={reads[0].barcode || reads[0].id} className="space-y-3 rounded-lg border border-line p-3">
              <p className="text-xs text-muted">
                {reads[0].barcode ? <>barcode <span className="font-mono">{reads[0].barcode}</span></> : "no barcode"}
                {reads.length > 1 && ` · ${reads.length} reads`}
              </p>
              {reads.map((s) => <ScanCard key={s.id} scan={s} onDecide={(action) => decide({ scan: s.id, action })} />)}
            </li>
          ))}
        </ul>
      </section>

      {links.pending.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-lg font-bold text-navy">Matches to check <span className="text-sm font-normal text-muted">({links.pending.length})</span></h2>
          <p className="text-sm text-muted">
            Barcode links shoppers made in the old miss flow. Open the product and compare it with the package.
          </p>
          <ul className="space-y-2">
            {links.pending.map((l) => (
              <li key={`${l.code}|${l.product_id}`} className="rounded-lg border border-line p-3">
                <p className="text-xs text-muted">barcode {l.code} · {METHOD[l.method]} · {l.created}</p>
                <Link href={`/product?id=${encodeURIComponent(l.product_id)}`} className="block font-semibold text-accent hover:underline">
                  {l.name || l.product_id}
                </Link>
                <p className="text-xs text-muted">{l.maker}{l.reportNo && ` · 품목보고번호 ${l.reportNo}`}</p>
                <div className="mt-2 flex gap-2">
                  <button type="button" onClick={() => decide({ code: l.code, productId: l.product_id, action: "confirm" })}
                    className="rounded-lg bg-safe px-3 py-1.5 text-sm font-semibold text-white">Confirm</button>
                  <button type="button" onClick={() => decide({ code: l.code, productId: l.product_id, action: "reject" })}
                    className="rounded-lg bg-avoid px-3 py-1.5 text-sm font-semibold text-white">Reject</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(scans.reviewed.length > 0 || links.reviewed.length > 0) && (
        <details className="rounded-lg border border-line p-3">
          <summary className="cursor-pointer text-sm font-semibold text-navy">
            Recent decisions ({scans.reviewed.length + links.reviewed.length})
          </summary>
          <ul className="mt-2 space-y-1 text-sm">
            {scans.reviewed.map((s) => (
              <li key={`scan${s.id}`}>
                <span className={s.status === "approved" ? "text-safe" : "text-avoid"}>{s.status}</span>{" "}
                {s.status === "approved"
                  ? <Link href={`/product?id=scan:${s.id}`} className="text-accent hover:underline">{s.name || `scan ${s.id}`}</Link>
                  : s.name || `scan ${s.id}`}
                {s.barcode && ` · ${s.barcode}`} <span className="text-faint">({s.reviewed})</span>
              </li>
            ))}
            {links.reviewed.map((l) => (
              <li key={`${l.code}|${l.product_id}`}>
                <span className={l.status === "confirmed" ? "text-safe" : "text-avoid"}>{l.status}</span>{" "}
                {l.code} → {l.name || l.product_id} <span className="text-faint">({l.reviewed})</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** One read: the photos next to what was read from them. */
function ScanCard({ scan: s, onDecide }: { scan: ScanItem; onDecide: (action: "approve" | "reject") => void }) {
  const token = encodeURIComponent(storedToken());
  return (
    <div className="space-y-2 border-t border-line pt-3 first:border-t-0 first:pt-0">
      <p className="text-xs text-muted">{s.created}</p>
      <p className="font-semibold text-ink">
        {s.name || <span className="text-caution">no name read</span>}
        <span className="font-normal text-muted"> · {s.maker || "no maker read"}</span>
      </p>
      <p className="text-xs text-muted">
        Name and maker from {VIA[s.via]}
        {s.record_id && (
          <> · matches <Link href={`/product?id=${encodeURIComponent(s.record_id)}`} className="text-accent hover:underline">
            the maker&apos;s report {s.record_id}</Link></>
        )}
      </p>
      {s.photos > 0 && (
        <div className="flex gap-2 overflow-x-auto">
          {Array.from({ length: s.photos }, (_, n) => {
            const src = `/api/review/photo?scan=${s.id}&n=${n}&token=${token}`;
            return (
              <a key={n} href={src} target="_blank" rel="noreferrer" className="shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element -- private photos behind the review token */}
                <img src={src} alt={`label photo ${n + 1}`} className="h-40 rounded border border-line object-contain" />
              </a>
            );
          })}
        </div>
      )}
      {s.fields.unreadable.length > 0 && (
        <p className="text-sm text-caution">Couldn&apos;t read: {s.fields.unreadable.join("; ")}</p>
      )}
      {s.corrected !== null && <p className="text-xs text-muted">The shopper corrected the text:</p>}
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded border border-line bg-card p-2 text-sm text-ink">
        {s.corrected ?? s.text}
      </pre>
      {s.corrected !== null && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted">As read from the photos</summary>
          <pre className="whitespace-pre-wrap p-2 text-ink">{s.text}</pre>
        </details>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={() => onDecide("approve")}
          className="rounded-lg bg-safe px-3 py-1.5 text-sm font-semibold text-white">Approve this read</button>
        <button type="button" onClick={() => onDecide("reject")}
          className="rounded-lg bg-avoid px-3 py-1.5 text-sm font-semibold text-white">Reject</button>
      </div>
    </div>
  );
}
