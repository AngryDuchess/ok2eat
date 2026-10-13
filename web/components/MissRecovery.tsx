"use client";
// A scanned barcode we don't know. The shopper can still get an answer, by the
// 품목보고번호 printed on the package (an exact match) or by name, and the barcode →
// product link is saved so the next scan finds it. Links stay unconfirmed until
// reviewed on /review; nothing about the person is stored.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { linkBarcode, lookupReport, makerHint, searchAll } from "@/lib/data";
import type { Product, SearchHit } from "@/lib/types";

type Picked = { id: string; name: string; maker: string; method: "report_no" | "pick" };
type ReportState =
  | { state: "idle" } | { state: "looking" } | { state: "found"; products: Product[] }
  | { state: "none" } | { state: "error" };

export default function MissRecovery({ code, onRetry, onLinked }: {
  code: string;
  onRetry?: () => void;
  /** after a link is saved; by default the product page for this barcode opens */
  onLinked?: () => void;
}) {
  const router = useRouter();
  const [hint, setHint] = useState<{ maker: string; makers: string[] } | null>(null);
  const [reportNo, setReportNo] = useState("");
  const [report, setReport] = useState<ReportState>({ state: "idle" });
  const [query, setQuery] = useState("");
  const [onlyMaker, setOnlyMaker] = useState(true);
  const [results, setResults] = useState<SearchHit[] | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const confirmRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (picked) confirmRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [picked]);

  useEffect(() => {
    makerHint(code).then(setHint, () => setHint(null));
  }, [code]);

  const maker = hint && onlyMaker ? code : "";
  useEffect(() => {
    const q = query.trim();
    if (!q && !maker) return;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      searchAll(q, maker, ctl.signal).then(setResults, (e) => {
        if ((e as Error).name !== "AbortError") setResults([]);
      });
    }, 250);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [query, maker]);

  function findReport(e: FormEvent) {
    e.preventDefault();
    if (reportNo.replace(/\D/g, "").length < 8) return;
    setReport({ state: "looking" });
    lookupReport(reportNo).then(
      (ps) => setReport(ps.length ? { state: "found", products: ps } : { state: "none" }),
      () => setReport({ state: "error" }),
    );
  }

  async function save(p: Picked) {
    setSaving(true);
    setSaveError(false);
    try {
      const status = await linkBarcode(code, p.id, p.method);
      // a link the reviewer rejected isn't used for the barcode; still show the product
      if (status === "rejected") router.push(`/product?id=${encodeURIComponent(p.id)}`);
      else if (onLinked) onLinked();
      else router.push(`/product?code=${encodeURIComponent(code)}`);
    } catch {
      setSaveError(true);
      setSaving(false);
    }
  }

  const shown = query.trim() || maker ? results : null;

  return (
    <div className="space-y-5 rounded-lg border border-line bg-card p-4">
      <div>
        <p className="font-semibold text-ink">Barcode {code} isn&apos;t in our data yet.</p>
        <p className="mt-1 text-sm text-muted">
          You can still check this product, and the next scan will find it.
        </p>
      </div>

      {picked && (
        <div ref={confirmRef} className="rounded-lg border-2 border-accent bg-white p-4">
          <p className="text-sm text-ink">Is this the product you scanned?</p>
          <p className="mt-1 font-bold text-ink">{picked.name}</p>
          <p className="text-xs text-muted">{picked.maker}</p>
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={saving} onClick={() => save(picked)}
              className="rounded-lg bg-accent px-4 py-2 font-semibold text-white hover:bg-navy disabled:opacity-60">
              {saving ? "Saving…" : "Yes, check it"}
            </button>
            <button type="button" disabled={saving} onClick={() => setPicked(null)}
              className="rounded-lg border border-line px-4 py-2 text-ink hover:bg-card">
              No
            </button>
          </div>
          {saveError && <p className="mt-2 text-sm text-avoid">Couldn&apos;t save. Try again.</p>}
          <p className="mt-3 text-xs text-faint">
            We save only this barcode and the product you chose, nothing about you. Our team checks the match.
          </p>
        </div>
      )}

      <section className="space-y-2">
        <h2 className="font-bold text-navy">1. Type the report number (품목보고번호)</h2>
        <p className="text-xs text-muted">
          Printed on the package near the ingredient list, e.g. 19960399065-283. It identifies the exact product.
        </p>
        <form onSubmit={findReport} className="flex gap-2">
          <input
            inputMode="numeric"
            value={reportNo}
            onChange={(e) => { setReportNo(e.target.value); setReport({ state: "idle" }); }}
            placeholder="품목보고번호"
            className="min-w-0 flex-1 rounded-lg border border-line bg-white px-3 py-2 outline-none focus:border-accent"
          />
          <button type="submit" disabled={reportNo.replace(/\D/g, "").length < 8}
            className="rounded-lg bg-accent px-4 py-2 font-semibold text-white hover:bg-navy disabled:opacity-50">
            Find
          </button>
        </form>
        {report.state === "looking" && <p className="text-sm text-muted">Looking…</p>}
        {report.state === "error" && <p className="text-sm text-avoid">Couldn&apos;t look it up. Try again.</p>}
        {report.state === "none" && (
          <p className="text-sm text-muted">
            No product with that number. Check the digits, or search by name below. Imported products show a
            수입신고번호 instead, which isn&apos;t in our data.
          </p>
        )}
        {report.state === "found" && (
          <ul className="divide-y divide-line rounded-lg border border-line bg-white">
            {report.products.map((p) => (
              <ProductRow key={p.id} name={p.name} maker={p.maker} category={p.category}
                onPick={() => setPicked({ id: p.id, name: p.name, maker: p.maker, method: "report_no" })} />
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="font-bold text-navy">2. Or find it by name</h2>
        {hint && (
          <label className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" checked={onlyMaker} onChange={(e) => setOnlyMaker(e.target.checked)} />
            <span>
              This barcode belongs to <b>{hint.maker}</b>. Only show products from its makers
              {hint.makers.length > 1 && ` (${hint.makers.length})`}.
            </span>
          </label>
        )}
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="제품명 · Product name"
          className="w-full rounded-lg border border-line bg-white px-3 py-2 outline-none focus:border-accent"
        />
        {shown && (
          <ul className="max-h-96 divide-y divide-line overflow-y-auto rounded-lg border border-line bg-white">
            {shown.length === 0 && <li className="px-3 py-2 text-sm text-muted">No products found.</li>}
            {shown.map((h) => (
              <ProductRow key={h.id} name={h.name} maker={h.maker} category={h.category}
                onPick={() => setPicked({ id: h.id, name: h.name, maker: h.maker, method: "pick" })} />
            ))}
          </ul>
        )}
      </section>

      {onRetry && (
        <button type="button" onClick={onRetry} className="text-accent hover:underline">Scan again</button>
      )}
    </div>
  );
}

function ProductRow({ name, maker, category, onPick }: {
  name: string; maker: string; category: string; onPick: () => void;
}) {
  return (
    <li>
      <button type="button" onClick={onPick} className="block w-full px-3 py-2 text-left hover:bg-card">
        <span className="block font-semibold text-ink">{name}</span>
        <span className="block text-xs text-muted">{maker}{category && ` · ${category}`}</span>
      </button>
    </li>
  );
}
