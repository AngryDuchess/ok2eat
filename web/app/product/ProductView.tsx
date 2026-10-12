"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import ProfileBar from "@/components/ProfileBar";
import { loadMeta, loadProduct } from "@/lib/data";
import { isEmpty, useProfile } from "@/lib/profile";
import { MATCH_TYPE, ruleLabel, SEVERITY, VERDICT } from "@/lib/strings";
import type { Finding, Meta, Overall, Product, Severity } from "@/lib/types";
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

type State =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "error" }
  | { status: "ready"; product: Product; meta: Meta };

export default function ProductView() {
  const id = useSearchParams().get("id") ?? "";
  const [profile, , ready] = useProfile();
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    let live = true;
    Promise.all([loadProduct(id), loadMeta()]).then(
      ([product, meta]) => live && setState(product ? { status: "ready", product, meta } : { status: "missing" }),
      () => live && setState({ status: "error" }),
    );
    return () => {
      live = false;
    };
  }, [id]);

  if (state.status === "loading" || !ready) return <p className="text-sm text-faint">Loading…</p>;
  if (state.status === "missing") return <Back message="This product isn't in the data." />;
  if (state.status === "error") return <Back message="Couldn't load the product data. Reload to try again." />;

  const { product, meta } = state;
  const verdict = judgeProduct(product, profile, meta);
  const { completeness: c } = verdict;
  // the "N could not be assessed" caveat is already shown as the checked-count line
  const incomplete = meta.caveats.incomplete.replace("{n}", String(c.unassessed));
  const caveats = verdict.caveats.filter((cv) => cv !== incomplete);

  return (
    <div className="space-y-6">
      <ProfileBar />

      <section className="space-y-1">
        <p className="text-xs text-muted">{product.maker}{product.category && ` · ${product.category}`}</p>
        <h1 className="text-2xl font-bold text-navy">{product.name}</h1>
        <p className="text-xs text-muted">{sourceLine(product)}</p>
      </section>

      {isEmpty(profile) ? (
        <p className="rounded-lg border border-line bg-card px-4 py-3 text-sm text-muted">
          No restrictions selected, so there is nothing to check against.
        </p>
      ) : (
        <section className={`rounded-lg border-2 ${TONE[verdict.overall]} p-5`}>
          <div className="flex items-baseline gap-3">
            <span className={`rounded-md px-2.5 py-1 text-xl font-bold text-white ${FILL[verdict.overall]}`}>
              {verdict.overall}
            </span>
            <span className="text-xl font-bold">{VERDICT[verdict.overall].en}</span>
          </div>
          <p className="mt-3 text-ink">{VERDICT[verdict.overall].summary}</p>
          <p className="mt-2 text-sm text-muted">
            {c.items - c.unassessed} of {c.items} ingredients checked
            {c.unassessed > 0 && ` · ${c.unassessed} couldn't be checked`}
          </p>
          {caveats.length > 0 && (
            <ul className="mt-3 space-y-1 text-xs text-muted">
              {caveats.map((cv) => <li key={cv}>※ {cv}</li>)}
            </ul>
          )}
        </section>
      )}

      {SECTIONS.map(({ severity, title }) => {
        const fs = verdict.findings.filter((f) => f.severity === severity);
        if (!fs.length) return null;
        // the worst section is open; less severe ones start collapsed under a stronger verdict
        const open = severity === verdict.findings[0].severity || severity === "주의";
        return (
          <details key={severity} open={open} className="group space-y-2">
            <summary className="cursor-pointer list-none">
              <span className="text-lg font-bold text-navy">{title}</span>{" "}
              <span className="text-sm text-muted">({fs.length})</span>
              <span className="ml-2 text-xs text-accent group-open:hidden">Show</span>
            </summary>
            <ul className="mt-2 space-y-2">
              {fs.map((f, i) => <FindingCard key={`${f.raw}-${f.path.join("/")}-${i}`} finding={f} meta={meta} />)}
            </ul>
          </details>
        );
      })}

      <details className="rounded-lg border border-line bg-card p-4">
        <summary className="cursor-pointer text-sm font-semibold text-navy">
          Full ingredient list <span className="font-normal text-muted">(원재료명)</span>
        </summary>
        <p className="mt-2 text-sm leading-relaxed text-ink">{product.ingredients}</p>
        <p className="mt-2 text-xs text-faint">
          {product.reportNo && <>품목제조보고번호 {product.reportNo} · </>}
          {product.barcodes?.length ? <>barcode {product.barcodes.join(", ")} · </> : null}
          data generated {meta.generated}
        </p>
      </details>
    </div>
  );
}

function FindingCard({ finding: f, meta }: { finding: Finding; meta: Meta }) {
  const names = [...new Set(f.matches.map((m) => (m[1] === "root" ? meta.roots : meta.entries)[m[0]]?.[0])
    .filter(Boolean))];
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
