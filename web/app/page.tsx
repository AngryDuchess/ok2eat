"use client";
/* eslint-disable @next/next/no-img-element -- static SVG icons from public/figma-exports */
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import Scanner from "@/components/Scanner";
import { Back, ModeToggle, Modal, Preferences, primary, Screen, Title } from "@/components/ui";
import { lookupBarcode, searchProducts } from "@/lib/data";
import type { SearchHit } from "@/lib/types";
import { Barcode, Camera, Close, figmaAsset, SearchNormal1, TickCircle } from "@/components/icons";

type Scan =
  | { state: "idle" }
  | { state: "open" }
  | { state: "looking"; code: string }
  | { state: "missing"; code: string }
  | { state: "error"; code: string };

export default function Home() {
  return (
    <Suspense>
      <HomePage />
    </Suspense>
  );
}

/** Start screen (Figma "start"); /?scan=1 opens the barcode camera (Figma "Scan barcode"). */
function HomePage() {
  const router = useRouter();
  const scanParam = useSearchParams().get("scan");
  const [scan, setScan] = useState<Scan>({ state: scanParam ? "open" : "idle" });
  const [seenParam, setSeenParam] = useState(scanParam);
  if (scanParam !== seenParam) { // the Barcode tab was chosen while this page was open
    setSeenParam(scanParam);
    setScan({ state: scanParam ? "open" : "idle" });
  }

  const onCode = useCallback((code: string) => {
    setScan({ state: "looking", code });
    lookupBarcode(code).then(
      // the product page resolves several records to one product (lib/resolve.ts)
      (products) => products.length
        ? router.push(`/product?code=${encodeURIComponent(code)}`)
        : setScan({ state: "missing", code }),
      () => setScan({ state: "error", code }),
    );
  }, [router]);
  const closeScanner = useCallback(() => router.push("/"), [router]);

  if (scan.state !== "idle") {
    return (
      <Screen>
        <Back href="/" />
        <div className="space-y-6">
          <Title title="Scan barcode" sub="Point your camera at the barcode on the back of the package." />
          <ModeToggle mode="barcode" />
          {scan.state === "open" ? (
            <Scanner onCode={onCode} onClose={closeScanner} />
          ) : (
            <div className="grid h-[366px] place-items-center rounded-3xl bg-accent-soft text-sm text-accent">
              {scan.state !== "error" ? `Looking up ${scan.code}…` : (
                <span className="space-y-3 text-center">
                  <span className="block">Couldn&apos;t look up {scan.code}.</span>
                  <button type="button" onClick={() => setScan({ state: "open" })} className="underline">Try again</button>
                </span>
              )}
            </div>
          )}
        </div>
        {scan.state === "missing" && (
          <Modal
            art={<NoMatchArt />}
            kicker="No match yet" kickerTone="text-[#a16a2a]"
            title="We couldn’t find this product"
            body="It may be new or the label might look different. An ingredients photo can still help us check it for you."
            foot="Your search wasn’t saved or shared."
            onClose={() => setScan({ state: "open" })}
          >
            <Link href={`/label?code=${encodeURIComponent(scan.code)}`} className={`${primary} h-[47px]`}>
              <Camera size={20} variant="Bulk" color="#fff" aria-hidden="true" /> Scan the ingredients label
            </Link>
            <button type="button" onClick={() => router.push("/")}
              className="min-h-11 rounded-[30px] border-[0.6px] border-[#dce3dc] bg-white text-xs font-medium text-[#b45309]">
              Try another search
            </button>
          </Modal>
        )}
      </Screen>
    );
  }

  return (
    <Screen>
      <header className="space-y-2.5 pt-14">
        <p className="text-sm font-semibold text-accent">OK<span className="text-caution">2</span>Eat</p>
        <h1 className="text-[32px] font-semibold leading-tight text-navy">Shop with clarity, eat with confidence</h1>
        <p className="text-[13px] text-[rgba(63,55,57,0.8)]">
          Understand Korean food labels with gentle guidance for your needs.
        </p>
      </header>
      <div className="mt-8 space-y-6">
        <Preferences />
        <Search />
        <ModeToggle mode="barcode" />
        <section className="flex flex-col items-center gap-2.5 rounded-3xl border-[0.5px] border-line bg-[#f0ebf4] px-2 py-4">
          <ScanArt />
          <div className="text-center">
            <h2 className="text-base font-medium text-[#120b29]">Scan a product</h2>
            <p className="text-xs text-[rgba(124,116,133,0.84)]">
              Point your camera at the barcode. We’ll take care of the rest.
            </p>
          </div>
          <button type="button" onClick={() => setScan({ state: "open" })}
            className={`${primary} h-10 shadow-[0_4px_4.5px_rgba(72,34,187,0.25)]`}>
            <Barcode size={20} /> Scan barcode
          </button>
        </section>
      </div>
    </Screen>
  );
}

function Search() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchHit[] | null>(null);
  const [error, setError] = useState(false);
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

  return (
    <div className="space-y-2">
      <label className="flex h-10 items-center gap-2.5 rounded-lg border-[0.5px] border-line bg-white px-2.5">
        <SearchNormal1 size={16} color="rgba(62,54,56,0.6)" aria-hidden="true" />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder="Search a product or maker (신라면, 농심…)"
          className="min-w-0 flex-1 bg-transparent text-xs text-ink outline-none placeholder:text-[rgba(62,54,56,0.6)]" />
      </label>
      {error && <p className="text-xs text-avoid">Search failed. Try again.</p>}
      {query.trim() && results && (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border-[0.5px] border-line bg-white">
          {results.length === 0 && <li className="px-4 py-3 text-xs text-muted">No products found.</li>}
          {results.map((r) => (
            <li key={r.id}>
              <Link href={`/product?id=${encodeURIComponent(r.id)}`} className="block px-4 py-2.5 hover:bg-accent-soft">
                <span className="block font-kr text-sm font-semibold text-navy">{r.name}</span>
                <span className="block font-kr text-[11px] text-muted">{r.maker}{r.category && ` · ${r.category}`}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The start screen's picture: a ramen pack in a viewfinder with a scan line. */
function ScanArt() {
  return (
    <div className="relative h-[143px] w-[257px] overflow-hidden rounded-[20px] bg-gradient-to-b from-[#f4eff6] to-[#dbd1ea]">
      <img src={figmaAsset("corner-a")} alt="" className="absolute left-[19px] top-[14px] h-5 w-[21px]" />
      <img src={figmaAsset("corner-b")} alt="" className="absolute left-[218px] top-[14px] h-5 w-[21px] -scale-y-100 rotate-180" />
      <img src={figmaAsset("corner-a")} alt="" className="absolute left-[19px] top-[113px] h-5 w-[21px] -scale-y-100" />
      <img src={figmaAsset("corner-b")} alt="" className="absolute left-[218px] top-[113px] h-5 w-[21px] rotate-180" />
      <div className="absolute left-1/2 top-1/2 size-[100px] -translate-x-1/2 -translate-y-1/2 rotate-[4deg]">
        <div className="h-2 w-[100px] border-b border-dashed border-[#ffeec4] bg-[#5b35cf]" />
        <div className="relative h-[92px] w-[100px] overflow-hidden rounded-b-lg bg-[#fa593b]">
          <div className="absolute left-2.5 top-[9px] h-16 w-[84px] overflow-hidden rounded bg-[#ffeec4]">
            <span className="absolute left-1.5 top-1 text-[9px] text-[#120059]">Korean</span>
            <span className="absolute left-1.5 top-[17px] font-kr text-xl font-medium text-[#120059]">라면</span>
            <img src={figmaAsset("text-lines")} alt="" className="absolute left-1 top-11 h-2 w-[60px]" />
          </div>
          <img src={figmaAsset("mini-barcode")} alt="" className="absolute left-1/2 top-[77px] h-[11px] w-10 -translate-x-1/2" />
        </div>
      </div>
      <div className="absolute left-[19px] top-[71.5px] h-px w-[220px] bg-gradient-to-r from-transparent via-[#ef4444] to-transparent" />
      <span className="absolute right-3 top-[114px] flex items-center gap-1 rounded-xl bg-[rgba(194,137,248,0.1)] p-1 text-[9px] font-medium text-[#5b35cf]">
        <TickCircle size={12} variant="Bold" color="#5b35cf" aria-hidden="true" /> Ready to check?
      </span>
    </div>
  );
}

function NoMatchArt() {
  return (
    <div className="relative h-[105px] w-28">
      <div className="absolute left-0.5 top-[18px] h-[87px] w-[108px] rounded-[48px] bg-[#edf3ea]" />
      <div className="absolute left-[22px] top-[16px] h-[73px] w-[60px] -rotate-[5deg] rounded-b-[11px] rounded-t-[7px] border-[1.8px] border-[#316b58] bg-[#fff4df] px-2.5 py-4 shadow-[0_9px_9px_rgba(38,83,68,0.12)]">
        <div className="absolute -left-px top-2 w-[57px] border-t-[1.8px] border-dashed border-[#81a497]" />
        <div className="mt-1.5 h-1 w-full rounded bg-[#c7d8d0]" />
        <div className="mt-[7px] h-1 w-[27px] rounded bg-[#c7d8d0]" />
        <div className="mt-[7px] h-1 w-full rounded bg-[#c7d8d0]" />
      </div>
      <div className="absolute left-[59px] top-[54px] grid size-[47px] place-items-center rounded-full border-[3.6px] border-[#fbfaf5] bg-[#d08a38] shadow-[0_9px_9px_rgba(129,80,25,0.22)]">
        <SearchNormal1 size={25} color="#fff" aria-hidden="true" />
        <span className="absolute left-[25px] top-[23px] grid size-[19px] place-items-center rounded-full border-[1.8px] border-[#fbfaf5] bg-[#b85b4f]">
          <Close size={12} color="#fff" />
        </span>
      </div>
    </div>
  );
}
