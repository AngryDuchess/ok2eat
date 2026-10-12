"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import ProfileBar from "@/components/ProfileBar";
import Scanner from "@/components/Scanner";
import { lookupBarcode, searchProducts } from "@/lib/data";
import type { SearchHit } from "@/lib/types";

type Scan =
  | { state: "idle" }
  | { state: "open" }
  | { state: "looking"; code: string }
  | { state: "several"; code: string; hits: SearchHit[] }
  | { state: "none"; code: string }
  | { state: "error"; code: string };

export default function SearchPage() {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchHit[] | null>(null);
  const [error, setError] = useState(false);
  const [scan, setScan] = useState<Scan>({ state: "idle" });

  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      searchProducts(q, ctl.signal).then(
        (r) => { setResults(r); setError(false); },
        (e) => { if ((e as Error).name !== "AbortError") setError(true); },
      );
    }, 200);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [query]);

  const onCode = useCallback((code: string) => {
    setScan({ state: "looking", code });
    lookupBarcode(code).then(
      (hits) => {
        // hits come best first (current label, then the most informative report). The same name
        // from the same maker is one product reported by several factories: open it.
        const products = new Set(hits.map((h) => `${h.name.replace(/[\s()辛]/g, "")}|${h.maker}`));
        if (products.size === 1) router.push(`/product?id=${encodeURIComponent(hits[0].id)}`);
        else setScan(hits.length ? { state: "several", code, hits } : { state: "none", code });
      },
      () => setScan({ state: "error", code }),
    );
  }, [router]);
  const closeScanner = useCallback(() => setScan({ state: "idle" }), []);

  return (
    <div className="space-y-6">
      <ProfileBar />

      <section className="space-y-3">
        <h1 className="text-2xl font-bold text-navy">Check a product</h1>
        {scan.state === "open" ? (
          <Scanner onCode={onCode} onClose={closeScanner} />
        ) : (
          <button
            type="button"
            onClick={() => setScan({ state: "open" })}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-3 text-lg font-semibold text-white hover:bg-navy"
          >
            <BarcodeIcon /> Scan barcode
          </button>
        )}
        <ScanResult scan={scan} onRetry={() => setScan({ state: "open" })} />
      </section>

      <section className="space-y-2">
        <p className="text-sm text-muted">Or search by product name or maker (e.g. 신라면, 초코파이, 농심).</p>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="제품명 · Product name"
          className="w-full rounded-lg border border-line px-4 py-3 text-base outline-none focus:border-accent"
        />
        {error && <p className="text-sm text-avoid">Search failed. Is the server running? Try again.</p>}
      </section>

      {query.trim() && results && (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {results.length === 0 && <li className="px-4 py-3 text-sm text-muted">No products found.</li>}
          {results.map((r) => <ResultRow key={r.id} hit={r} />)}
        </ul>
      )}
    </div>
  );
}

function ScanResult({ scan, onRetry }: { scan: Scan; onRetry: () => void }) {
  if (scan.state === "looking") return <p className="text-sm text-muted">Looking up {scan.code}…</p>;
  if (scan.state === "error") {
    return <p className="text-sm text-avoid">Couldn&apos;t look up {scan.code}. Try again.</p>;
  }
  if (scan.state === "none") {
    return (
      <div className="rounded-lg border border-line bg-card px-4 py-3 text-sm">
        <p className="font-semibold text-ink">Barcode {scan.code} isn&apos;t in our data yet.</p>
        <p className="mt-1 text-muted">
          Try searching by name below. Soon you&apos;ll be able to photograph the ingredient list instead.
        </p>
        <button type="button" onClick={onRetry} className="mt-2 text-accent hover:underline">Scan again</button>
      </div>
    );
  }
  if (scan.state === "several") {
    return (
      <div className="space-y-2">
        <p className="text-sm text-muted">Barcode {scan.code} matches {scan.hits.length} records. Choose one:</p>
        <ul className="divide-y divide-line rounded-lg border border-line">
          {scan.hits.map((h) => <ResultRow key={h.id} hit={h} />)}
        </ul>
      </div>
    );
  }
  return null;
}

function ResultRow({ hit }: { hit: SearchHit }) {
  return (
    <li>
      <Link href={`/product?id=${encodeURIComponent(hit.id)}`} className="block px-4 py-3 hover:bg-card">
        <span className="block font-semibold text-ink">
          {hit.name}
          {hit.source === "foodqr" && (
            <span className="ml-2 rounded border border-safe px-1 text-[10px] font-semibold text-safe">LABEL</span>
          )}
        </span>
        <span className="block text-xs text-muted">{hit.maker}{hit.category && ` · ${hit.category}`}</span>
      </Link>
    </li>
  );
}

function BarcodeIcon() {
  return (
    <svg width="22" height="18" viewBox="0 0 22 18" aria-hidden="true" fill="currentColor">
      {[0, 3, 5, 8, 11, 13, 16, 19].map((x, i) => (
        <rect key={x} x={x} y="0" width={i % 3 === 0 ? 2 : 1} height="18" />
      ))}
    </svg>
  );
}
