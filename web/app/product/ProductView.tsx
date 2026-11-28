"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import ProfileBar from "@/components/ProfileBar";
import { loadMeta, loadProduct, lookupBarcode } from "@/lib/data";
import { isEmpty, useProfile } from "@/lib/profile";
import { resolveBarcode, type Candidate, type Resolution } from "@/lib/resolve";
import { declaredName, displayed, MATCH_TYPE, ruleLabel, SEVERITY, VERDICT } from "@/lib/strings";
import { culpritLabel, summarise, type Culprit, type GapKind } from "@/lib/summary";
import type { Finding, Meta, Overall, Product, Profile, Severity, Verdict } from "@/lib/types";
import { judgeProduct } from "@/lib/verdict";

const TONE: Record<Overall | Severity, string> = {
  회피: "border-avoid text-avoid",
  주의: "border-caution text-caution",
  "확인 불가": "border-unverified text-unverified",
  안전: "border-safe text-safe",
  참고: "border-line text-muted",
};
const FILL: Record<Overall, string> = {
  회피: "bg-avoid", 주의: "bg-caution", "확인 불가": "bg-unverified", 안전: "bg-safe",
};
const SECTIONS: { severity: Severity; title: string }[] = [
  { severity: "회피", title: "Conflicts with your profile" },
  { severity: "주의", title: "Source not stated" },
  { severity: "확인 불가", title: "Couldn't be checked" },
  { severity: "참고", title: "Notes" },
];
const GAP_TITLE: Record<GapKind, string> = {
  category: "Listed only as a category; contents not reported",
  partial: "Only partly recognised",
  unknown: "Not in our ingredient list yet",
};

type State =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "error" }
  | { status: "ready"; products: Product[]; meta: Meta };

/** /product?id=<record>  or  /product?code=<barcode>[&id=<record chosen among its records>] */
export default function ProductView() {
  const params = useSearchParams();
  const id = params.get("id") ?? "";
  const code = params.get("code") ?? "";
  const router = useRouter();
  const [profile, , ready] = useProfile();
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    let live = true;
    const products = code ? lookupBarcode(code) : loadProduct(id).then((p) => (p ? [p] : []));
    Promise.all([products, loadMeta()]).then(
      ([ps, meta]) => live && setState(ps.length ? { status: "ready", products: ps, meta } : { status: "missing" }),
      () => live && setState({ status: "error" }),
    );
    return () => {
      live = false;
    };
  }, [id, code]);
  // a barcode we don't have: read the ingredient label instead
  const missed = state.status === "missing" && !!code;
  useEffect(() => {
    if (missed) router.replace(`/label?code=${encodeURIComponent(code)}`);
  }, [missed, code, router]);

  if (state.status === "loading" || !ready) return <p className="text-sm text-faint">Loading…</p>;
  if (state.status === "missing") {
    return code ? <p className="text-sm text-faint">Loading…</p> : <Back message="This product isn't in the data." />;
  }
  if (state.status === "error") return <Back message="Couldn't load the product data. Reload to try again." />;

  const { products, meta } = state;
  if (!code) {
    const product = products[0];
    const verdict = judgeProduct(product, profile, meta);
    return (
      <Result product={product} verdict={verdict} profile={profile} meta={meta}
        records={<ScanLabel product={product} code="" overall={verdict.overall} />} />
    );
  }

  const res = resolveBarcode(products, profile, meta)!;
  const chosen = id ? res.candidates.find((c) => c.product.id === id) : undefined;
  if (res.kind === "choose" && !chosen) return <Chooser code={code} res={res} />;
  const shown = chosen ?? res.shown;
  return (
    <Result product={shown.product} verdict={shown.verdict} profile={profile} meta={meta}
      records={
        <>
          <ScanLabel product={shown.product} code={code} overall={shown.verdict.overall} />
          <Records code={code} res={res} shown={shown} chosen={!!chosen} />
        </>
      } />
  );
}

/** A report-based result that isn't a clear 안전: the package label may settle it (allergen box, sub-ingredients). */
function ScanLabel({ product, code, overall }: { product: Product; code: string; overall: Overall }) {
  if (overall === "안전" || product.source === "label" || product.source === "scan") return null;
  const href = `/label?id=${encodeURIComponent(product.id)}${code ? `&code=${encodeURIComponent(code)}` : ""}`;
  return (
    <Link href={href}
      className="flex items-center justify-between gap-3 rounded-lg border border-accent bg-card px-4 py-3 hover:bg-white">
      <span>
        <span className="block font-semibold text-navy">Scan the ingredient label</span>
        <span className="block text-sm text-muted">
          The package&apos;s allergen box (…함유) and full ingredient list can settle what the maker&apos;s report
          leaves open.
        </span>
      </span>
      <span aria-hidden="true" className="text-xl text-accent">›</span>
    </Link>
  );
}

export function Result({ product, verdict, profile, meta: base, records, crossContact }: {
  product: Product; verdict: Verdict; profile: Profile; meta: Meta; records?: ReactNode;
  crossContact?: string[]; // the label's shared-facility sentences
}) {
  // an approved label scan carries the ingredients learned when it was read
  const meta = product.entries ? { ...base, entries: { ...base.entries, ...product.entries } } : base;
  const s = summarise(product, verdict, profile, meta, crossContact);
  const shown = displayed(verdict.overall);
  const { completeness: c } = verdict;
  // the "N could not be assessed" caveat is already shown as the checked-count line
  const incomplete = meta.caveats.incomplete.replace("{n}", String(c.unassessed));
  const caveats = verdict.caveats.filter((cv) => cv !== incomplete);

  return (
    <div className="space-y-6">
      <ProfileBar />

      <section className="space-y-1">
        <p className="text-xs text-muted">{product.maker}{product.category && ` · ${product.category}`}</p>
        {product.name && <h1 className="text-2xl font-bold text-navy">{product.name}</h1>}
        <p className="text-xs text-muted">{sourceLine(product)}</p>
      </section>

      {product.link && <LinkNote status={product.link.status} safe={verdict.overall === "안전"} />}

      {isEmpty(profile) ? (
        <p className="rounded-lg border border-line bg-card px-4 py-3 text-sm text-muted">
          No restrictions selected, so there is nothing to check against.
        </p>
      ) : null}
      {isEmpty(profile) ? records : (
        <>
          <section className={`rounded-lg border-2 ${TONE[shown]} p-5`}>
            <div className="flex items-baseline gap-3">
              <span className={`rounded-md px-2.5 py-1 text-xl font-bold text-white ${FILL[shown]}`}>
                {shown}
              </span>
              <span className="text-xl font-bold">
                {shown === "안전" && s.notes.length ? "Safe, with a note" : VERDICT[shown].en}
              </span>
            </div>
            <p className="mt-3 text-lg font-bold leading-snug text-ink">{s.headline}</p>
            <p className="mt-1 text-ink">{s.explanation}</p>
            {s.notes.length > 0 && (
              <ul className="mt-3 space-y-1 rounded-md border border-caution bg-white px-3 py-2 text-sm text-ink">
                {s.notes.map((n) => <li key={n}><span className="font-semibold text-caution">참고 Note</span> {n}</li>)}
              </ul>
            )}
            {product.items.length > 0 && (
              <p className="mt-2 text-sm text-muted">
                {c.items - c.unassessed} of {c.items} ingredients checked
              </p>
            )}
            {caveats.length > 0 && (
              <ul className="mt-3 space-y-1 text-xs text-muted">
                {caveats.map((cv) => <li key={cv}>※ {cv}</li>)}
              </ul>
            )}
          </section>

          {records}

          {s.evidence.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-lg font-bold text-navy">Why</h2>
              <ul className="space-y-2">
                {s.evidence.map((g) => (
                  <li key={`${g.severity}|${g.reason}`} className={`rounded-lg border-l-4 ${TONE[g.severity]} bg-card p-4`}>
                    <div className="flex flex-wrap gap-2">
                      {g.items.map((it) => <Chip key={it.raw} item={it} />)}
                    </div>
                    <p className="mt-2 text-sm text-ink">{g.reason}</p>
                    <p className="mt-1 text-xs text-muted">
                      {SEVERITY[g.severity]} for {g.rules.map(ruleLabel).join(", ")}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {s.gaps.length > 0 && (
            <details className="group rounded-lg border border-line p-4">
              <summary className="cursor-pointer list-none text-sm">
                <span className="font-semibold text-ink">
                  {s.gapCount} ingredient{s.gapCount === 1 ? "" : "s"} couldn&apos;t be checked
                </span>{" "}
                <span className="text-accent group-open:hidden">Show</span>
              </summary>
              <div className="mt-3 space-y-3">
                {s.gaps.map((g) => (
                  <div key={g.kind}>
                    <p className="text-xs text-muted">{GAP_TITLE[g.kind]}</p>
                    <div className="mt-1 flex flex-wrap gap-2">
                      {g.items.map((it) => <Chip key={it.raw} item={it} />)}
                    </div>
                  </div>
                ))}
              </div>
            </details>
          )}

          {s.nextAction && (
            <section className="rounded-lg border border-accent bg-card p-4">
              <h2 className="text-sm font-bold text-navy">What you can do</h2>
              <p className="mt-1 text-sm text-ink">{s.nextAction}</p>
            </section>
          )}

          {verdict.findings.length > 0 && (
            <details className="group space-y-2">
              <summary className="cursor-pointer list-none">
                <span className="text-sm font-semibold text-navy">Ingredient-by-ingredient details</span>{" "}
                <span className="text-xs text-accent group-open:hidden">Show</span>
              </summary>
              {SECTIONS.map(({ severity, title }) => {
                const fs = verdict.findings.filter((f) => f.severity === severity);
                if (!fs.length) return null;
                return (
                  <div key={severity} className="mt-3 space-y-2">
                    <h3 className="font-bold text-navy">
                      {title} <span className="text-sm font-normal text-muted">({fs.length})</span>
                    </h3>
                    <ul className="space-y-2">
                      {fs.map((f, i) => <FindingCard key={`${f.raw}-${f.path.join("/")}-${i}`} finding={f} meta={meta} />)}
                    </ul>
                  </div>
                );
              })}
            </details>
          )}
        </>
      )}

      <details className="rounded-lg border border-line bg-card p-4">
        <summary className="cursor-pointer text-sm font-semibold text-navy">
          Full ingredient list <span className="font-normal text-muted">(원재료명)</span>
        </summary>
        <p className="mt-2 text-sm leading-relaxed text-ink">{product.ingredients}</p>
        <p className="mt-2 text-xs text-faint">
          {product.reportNo && <>품목제조보고번호 {product.reportNo} · </>}
          {product.barcodes?.length ? <>barcode {product.barcodes.join(", ")} · </> : null}
          {product.source === "label" || product.source === "scan"
            ? "read from the package label" : <>data generated {meta.generated}</>}
        </p>
      </details>
    </div>
  );
}

/** The barcode reached this product through a match a shopper made (the former miss flow; links.db). */
function LinkNote({ status, safe }: { status: "unconfirmed" | "confirmed"; safe: boolean }) {
  if (status === "confirmed") {
    return <p className="text-xs text-muted">This barcode was matched to this product by a shopper and confirmed by our team.</p>;
  }
  return (
    <p className="rounded-lg border border-caution px-3 py-2 text-sm text-ink">
      A shopper matched this barcode to this product; our team hasn&apos;t confirmed it yet.
      Check that the name matches your package
      {safe ? ", and don't rely on “No conflicts found” until it does." : "."}
    </p>
  );
}

/** Label and report combined (lib/combine.ts): an ingredient listed in only one of them */
const SOURCE_TAG = { label: "only on your label", report: "only in the maker's report" };

function Chip({ item }: { item: Culprit }) {
  return (
    <span className="rounded-full border border-line bg-white px-2.5 py-0.5 text-sm text-ink">
      {culpritLabel(item)}
      {item.count > 1 && <span className="text-muted"> ×{item.count}</span>}
      {item.inside.length > 0 && <span className="text-xs text-faint"> in {item.inside.join(" › ")}</span>}
      {item.source && <span className="text-xs text-faint"> · {SOURCE_TAG[item.source]}</span>}
    </span>
  );
}

function VerdictChip({ overall }: { overall: Overall }) {
  const shown = displayed(overall);
  return (
    <span className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-bold text-white ${FILL[shown]}`}>{shown}</span>
  );
}

const recordHref = (code: string, c: Candidate) =>
  `/product?code=${encodeURIComponent(code)}&id=${encodeURIComponent(c.product.id)}`;

function recordLine(c: Candidate): string {
  const date = c.product.updated && c.product.updated.length >= 8 ? `, ${c.product.updated.slice(0, 4)}` : "";
  return `${c.product.maker}${c.product.reportNo ? ` · ${c.product.reportNo}` : ""}${date}`;
}

/** The other records the scanned barcode reaches, and why this one is shown. */
function Records({ code, res, shown, chosen }: { code: string; res: Resolution; shown: Candidate; chosen: boolean }) {
  if (res.kind === "single") return null;
  const n = res.candidates.length;
  const products = res.choices.length;
  const intro = chosen
    ? `You chose this record for barcode ${code}.`
    : res.kind === "agree"
      ? products > 1
        ? `Barcode ${code} is linked to ${products} related products in the barcode records. ` +
          "They all give the same result for your profile."
        : `Barcode ${code} matches ${n} maker reports for this product (different factories or dates). ` +
          "They all give the same result for your profile."
      : `This product's ${n} maker reports don't all agree for your profile. ` +
        "The most cautious one is shown.";
  return (
    <details
      open={res.kind !== "agree" && !chosen}
      className={`group rounded-lg border p-3 text-sm ${res.kind === "agree" ? "border-line" : "border-caution"}`}
    >
      <summary className="cursor-pointer list-none text-ink">
        {intro} <span className="text-accent group-open:hidden">See all {n}</span>
      </summary>
      <ul className="mt-2 divide-y divide-line">
        {res.candidates.map((c) => (
          <li key={c.product.id}>
            <Link href={recordHref(code, c)} className={`flex items-center gap-2 py-2 hover:bg-card ${
              c.product.id === shown.product.id ? "font-semibold" : ""}`}>
              <VerdictChip overall={c.verdict.overall} />
              <span className="min-w-0">
                <span className="block text-ink">{c.product.name}</span>
                <span className="block text-xs font-normal text-muted">{recordLine(c)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Different products under one barcode with different verdicts: only the shopper knows which. */
function Chooser({ code, res }: { code: string; res: Resolution }) {
  return (
    <div className="space-y-4">
      <ProfileBar />
      <h1 className="text-2xl font-bold text-navy">Which product do you have?</h1>
      <p className="text-sm text-muted">
        Barcode {code} is linked to {res.choices.length} different products in the barcode records, and they give
        different results for your profile. Pick the one on your package.
      </p>
      <ul className="divide-y divide-line rounded-lg border border-line">
        {res.choices.map((c) => (
          <li key={c.product.id}>
            <Link href={recordHref(code, c)} className="flex items-center gap-3 px-4 py-3 hover:bg-card">
              <VerdictChip overall={c.verdict.overall} />
              <span className="min-w-0">
                <span className="block font-semibold text-ink">{c.product.name}</span>
                <span className="block text-xs text-muted">{c.product.maker}{c.product.category && ` · ${c.product.category}`}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function FindingCard({ finding: f, meta }: { finding: Finding; meta: Meta }) {
  const names = f.declared ? [declaredName(f.raw)].filter(Boolean)
    : [...new Set(f.matches.map((m) => (m[1] === "root" ? meta.roots : meta.entries)[m[0]]?.[0]).filter(Boolean))];
  const notes = [...new Set(f.matches.map((m) => (m[1] === "root" ? meta.roots : meta.entries)[m[0]]?.[1])
    .filter(Boolean))];
  const vias = [...new Set(f.hits.map((h) => h.via).filter(Boolean))];

  return (
    <li className="rounded-lg border border-line p-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className={`rounded border px-1.5 text-xs font-semibold ${TONE[f.severity]}`}>
          {SEVERITY[f.severity]}
        </span>
        <span className="font-bold text-ink">{f.raw}</span>
        {names.length > 0 && <span className="text-sm text-muted">{names.join(", ")}</span>}
        {f.declared && <span className="text-xs text-muted">from the allergen box (…함유)</span>}
        {f.source && <span className="text-xs text-muted">{SOURCE_TAG[f.source]}</span>}
      </div>
      {f.path.length > 0 && <p className="mt-1 text-xs text-faint">inside {f.path.join(" › ")}</p>}
      <ul className="mt-2 space-y-0.5 text-sm">
        {f.hits.map((h) => (
          <li key={h.rule}>
            <span className="font-semibold text-ink">{ruleLabel(h.rule)}:</span>{" "}
            <span className="text-ink">{h.reason}</span>
          </li>
        ))}
      </ul>
      {(vias.length > 0 || notes.length > 0) && (
        <div className="mt-2 space-y-0.5 text-xs text-muted">
          {vias.map((v) => {
            const [key, type] = v.replace(/\)$/, "").split(" (");
            return <p key={v}>Recognised as “{key}” ({MATCH_TYPE[type] ?? type})</p>;
          })}
          {notes.map((n) => <p key={n}>{n}</p>)}
        </div>
      )}
    </li>
  );
}

/** Where the ingredient list comes from, so users can judge how current it is. */
function sourceLine(p: Product): string {
  const date = p.updated && p.updated.length >= 8
    ? `${p.updated.slice(0, 4)}-${p.updated.slice(4, 6)}-${p.updated.slice(6, 8)}` : "";
  if (p.source === "label") {
    return "Ingredients from the package label you photographed or typed. Check that it matches the package.";
  }
  if (p.source === "scan") {
    return `Ingredients from the package label, photographed by a shopper and checked by our team${date && ` (${date})`}.`;
  }
  if (p.source === "foodqr") {
    return `Ingredients from the product's label via MFDS 푸드QR${date && `, label valid from ${date}`}`;
  }
  return `Ingredients from the maker's report to MFDS (품목제조보고)${date && `, last changed ${date}`}. ` +
    "The package label may be newer.";
}

function Back({ message }: { message: string }) {
  return (
    <div className="space-y-3">
      <p className="text-ink">{message}</p>
      <Link href="/" className="text-accent hover:underline">Back to search</Link>
    </div>
  );
}
