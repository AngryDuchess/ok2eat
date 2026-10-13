"use client";
// The reviewer's page: barcode links shoppers made in the miss flow, waiting to be
// confirmed or rejected, and barcodes nobody has matched yet. Open it on the laptop
// (localhost), or set REVIEW_TOKEN in web/.env.local and enter it here.
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

interface LinkItem {
  code: string; product_id: string; method: "report_no" | "pick"; status: string;
  created: string; reviewed: string | null; name: string; maker: string; reportNo: string;
}
interface MissItem { code: string; count: number; first_seen: string; last_seen: string }
interface Queue { pending: LinkItem[]; reviewed: LinkItem[]; misses: MissItem[] }

const TOKEN_KEY = "reviewToken.v1";
const METHOD = { report_no: "typed report number", pick: "picked by name" };

function storedToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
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

  async function decide(l: LinkItem, action: "confirm" | "reject") {
    await fetch("/api/review", {
      method: "POST",
      headers: { "content-type": "application/json", "x-review-token": storedToken() },
      body: JSON.stringify({ code: l.code, productId: l.product_id, action }),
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

  const q = queue!;
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-bold text-navy">Review</h1>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-navy">Matches to check <span className="text-sm font-normal text-muted">({q.pending.length})</span></h2>
        <p className="text-sm text-muted">
          Open the product and compare it with the package (or a photo of it). Until confirmed, the result says the
          match is unconfirmed.
        </p>
        {q.pending.length === 0 && <p className="text-sm text-faint">Nothing waiting.</p>}
        <ul className="space-y-2">
          {q.pending.map((l) => (
            <li key={`${l.code}|${l.product_id}`} className="rounded-lg border border-line p-3">
              <p className="text-xs text-muted">barcode {l.code} · {METHOD[l.method]} · {l.created}</p>
              <Link href={`/product?id=${encodeURIComponent(l.product_id)}`} className="block font-semibold text-accent hover:underline">
                {l.name || l.product_id}
              </Link>
              <p className="text-xs text-muted">{l.maker}{l.reportNo && ` · 품목보고번호 ${l.reportNo}`}</p>
              <div className="mt-2 flex gap-2">
                <button type="button" onClick={() => decide(l, "confirm")}
                  className="rounded-lg bg-safe px-3 py-1.5 text-sm font-semibold text-white">Confirm</button>
                <button type="button" onClick={() => decide(l, "reject")}
                  className="rounded-lg bg-avoid px-3 py-1.5 text-sm font-semibold text-white">Reject</button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-navy">Barcodes nobody has matched <span className="text-sm font-normal text-muted">({q.misses.length})</span></h2>
        <p className="text-sm text-muted">Most-scanned first. Open one to match it yourself (then confirm it above).</p>
        <ul className="divide-y divide-line rounded-lg border border-line">
          {q.misses.length === 0 && <li className="px-3 py-2 text-sm text-faint">None.</li>}
          {q.misses.map((m) => (
            <li key={m.code} className="flex items-center justify-between px-3 py-2 text-sm">
              <Link href={`/product?code=${m.code}`} className="font-mono text-accent hover:underline">{m.code}</Link>
              <span className="text-muted">{m.count}× · last {m.last_seen}</span>
            </li>
          ))}
        </ul>
      </section>

      {q.reviewed.length > 0 && (
        <details className="rounded-lg border border-line p-3">
          <summary className="cursor-pointer text-sm font-semibold text-navy">Recent decisions ({q.reviewed.length})</summary>
          <ul className="mt-2 space-y-1 text-sm">
            {q.reviewed.map((l) => (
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
