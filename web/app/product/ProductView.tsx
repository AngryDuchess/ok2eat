"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { EnglishContext, EnMaker, EnName, untranslated, useEnglish, useTr } from "@/components/english";
import ProfileSheet from "@/components/ProfileSheet";
import { Back, Busy, Preferences, primary, Screen, ShowHide } from "@/components/ui";
import { loadMeta, loadProduct, lookupBarcode } from "@/lib/data";
import { isEmpty, useProfile } from "@/lib/profile";
import { resolveBarcode, type Candidate, type Resolution } from "@/lib/resolve";
import { declaredName, displayed, MATCH_TYPE, ruleLabel, SEVERITY } from "@/lib/strings";
import { culpritLabel, summarise, type Culprit, type GapKind, type Names } from "@/lib/summary";
import type { Finding, Meta, Overall, Product, Profile, RawItem, Severity, Verdict } from "@/lib/types";
import { judgeProduct } from "@/lib/verdict";
import { Barcode, Sparkles, Translate } from "@/components/icons";

const TONE: Record<Overall | Severity, string> = {
  회피: "border-avoid text-avoid-ink",
  주의: "border-caution text-caution-ink",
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

  if (state.status === "loading" || !ready) return <Screen><Busy title="Loading…" /></Screen>;
  if (state.status === "missing") {
    return code ? <Screen><Busy title="Loading…" /></Screen> : <Gone message="This product isn't in the data." />;
  }
  if (state.status === "error") return <Gone message="Couldn't load the product data. Reload to try again." />;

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
      className="flex items-center justify-between gap-3 rounded-2xl bg-accent-soft px-4 py-3">
      <span>
        <span className="block text-sm font-semibold text-accent">Scan the ingredients label</span>
        <span className="block text-xs text-muted">
          The package&apos;s allergen box and full ingredient list can settle what the maker&apos;s report
          leaves open.
        </span>
      </span>
      <span aria-hidden="true" className="text-xl text-accent">›</span>
    </Link>
  );
}

/** Verdict hero (Figma "Hero status"): tint, kicker, title and badge colours per displayed verdict. */
const HERO: Record<Exclude<Overall, "확인 불가">, { bg: string; kicker: string; title: string; text: string; badge: string;
  word: string }> = {
  회피: { bg: "bg-avoid-bg", kicker: "text-avoid", title: "text-avoid-ink", text: "text-[#b91c1c]", badge: "bg-avoid", word: "AVOID" },
  주의: { bg: "bg-caution-bg", kicker: "text-caution", title: "text-caution-ink", text: "text-caution-ink", badge: "bg-caution",
    word: "CAUTION" },
  안전: { bg: "bg-safe-bg", kicker: "text-safe", title: "text-safe-ink", text: "text-safe-ink", badge: "bg-safe", word: "SAFE" },
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Top-level items of the ingredient list (not nested, not from the allergen box). */
function topItems(p: Product): RawItem[] {
  return p.items.filter((it) => it.p === undefined && !it.d);
}
function englishOf(it: RawItem, meta: Meta): string {
  const m = it.m?.find((x) => x[1] !== "root");
  return (m && meta.entries[m[0]]?.[0]) || "";
}

export function Result({ product, verdict, profile, meta: base, records, crossContact, photos = [], againHref,
  top, evidence, korean, extraTerms }: {
  product: Product; verdict: Verdict; profile: Profile; meta: Meta; records?: ReactNode;
  crossContact?: string[]; // the label's shared-facility sentences
  photos?: string[]; // the shopper's own label photos (data URLs)
  againHref?: string;
  top?: ReactNode; // shown above the verdict (parts of the label that couldn't be read)
  evidence?: ReactNode; // extra cards under "Full ingredients & evidence"
  korean?: ReactNode; // extra Korean label text, inside the collapsed "Original Korean" card
  extraTerms?: string[]; // other Korean ingredient names shown on the page (a combined report's)
}) {
  // an approved label scan carries the ingredients learned when it was read
  const meta = product.entries ? { ...base, entries: { ...base.entries, ...product.entries } } : base;
  const [editing, setEditing] = useState(false);
  const { english, loading } = useEnglish(product.name, product.maker, product.category,
    untranslated(product, meta, extraTerms));
  const names: Names = english?.terms ?? {};
  const tr = (ko: string) => names[ko] || ko;
  const s = summarise(product, verdict, profile, meta, crossContact, names);
  const shown = displayed(verdict.overall);
  const hero = HERO[shown];
  const { completeness: c } = verdict;
  // the "N could not be assessed" caveat is already shown as the checked-count line
  const incomplete = meta.caveats.incomplete.replace("{n}", String(c.unassessed));
  const caveats = verdict.caveats.filter((cv) => cv !== incomplete);

  const avoidCount = new Set(s.evidence.filter((g) => g.severity === "회피").flatMap((g) => g.items.map((i) => i.raw))).size;
  const cautionCount = new Set(s.evidence.filter((g) => g.severity === "주의").flatMap((g) => g.items.map((i) => i.raw))).size;
  const sentence = shown === "회피" ? "This product conflicts with your dietary needs."
    : shown === "안전" ? (s.notes.length ? "No conflicts detected. One thing worth knowing is below."
      : "No conflicts detected with your selected settings.")
      : cautionCount ? "An ingredient source needs checking for your needs."
        : "Some ingredients couldn’t be checked for your needs.";
  const badge = shown === "회피" ? plural(avoidCount, "conflict found", "conflicts found")
    : shown === "안전" ? "0 conflicts found"
      : plural(cautionCount || s.gapCount, "ingredient needs checking", "ingredients need checking");

  const items = topItems(product);
  const declared = product.items.filter((it) => it.d);
  const fromLabel = product.source === "label" || product.source === "scan";

  return (
    <EnglishContext value={tr}>
    <Screen>
      <Back href="/" label="Go back home" />
      {editing && <ProfileSheet onClose={() => setEditing(false)} />}
      <div className="space-y-3 pb-4 pt-3">
        {!isEmpty(profile) && <Preferences onEdit={() => setEditing(true)} />}
        <div className="flex items-center gap-3">
          {photos[0] ? (
            // eslint-disable-next-line @next/next/no-img-element -- the shopper's own photo (data URL)
            <img src={photos[0]} alt="Your label photo" className="size-16 shrink-0 rounded-xl object-cover" />
          ) : (
            <div className="grid size-16 shrink-0 place-items-center rounded-xl bg-accent-soft">
              <Barcode size={26} className="text-accent" />
            </div>
          )}
          {loading && product.name ? (
            <div className="min-w-0 flex-1 space-y-1.5" aria-label="Loading the product name">
              <div className="h-2.5 w-20 animate-pulse rounded bg-accent-soft" />
              <div className="h-5 w-44 animate-pulse rounded bg-accent-soft" />
              <div className="h-3 w-24 animate-pulse rounded bg-accent-soft" />
            </div>
          ) : (
            <div className="min-w-0 flex-1 space-y-0.5">
              {product.maker && (
                <p className="truncate text-[10px] font-medium text-muted">{english?.maker || product.maker}</p>
              )}
              <h1 className="text-lg font-bold leading-snug text-[#1a1a1a]">
                {(product.name && (english?.name || product.name)) || "Your product"}
              </h1>
              {product.category && <p className="text-xs text-muted">{english?.category || product.category}</p>}
            </div>
          )}
        </div>
      </div>

      {product.link && <LinkNote status={product.link.status} safe={verdict.overall === "안전"} />}
      {top}

      {isEmpty(profile) ? (
        <section className="space-y-3 rounded-[14px] bg-accent-soft px-4 py-4">
          <p className="text-sm text-ink">
            Tell us what you avoid and we&apos;ll check this product right here. You won&apos;t need to scan it again.
          </p>
          <button type="button" onClick={() => setEditing(true)} className={primary}>Set up your profile</button>
        </section>
      ) : (
        <section className={`rounded-[14px] ${hero.bg} px-4 pb-6 pt-4`}>
          <p className={`text-xs font-semibold uppercase ${hero.kicker}`}>Scan result</p>
          <p className={`text-2xl font-semibold ${hero.title}`}>{hero.word}</p>
          <p className={`text-xs font-medium leading-[22px] ${hero.text}`}>{sentence}</p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className={`rounded-[20px] px-2.5 py-1 text-xs font-medium text-white ${hero.badge}`}>{badge}</span>
            {product.items.length > 0 && (
              <span className={`text-[11px] ${hero.text}`}>{c.items - c.unassessed} of {c.items} ingredients checked</span>
            )}
          </div>
        </section>
      )}

      <div className="space-y-4 pb-28 pt-4">
        {!isEmpty(profile) && (
          <section className="space-y-3 rounded-[17px] border border-[#e3e6df] bg-white p-[15px]">
            <div className="flex items-center gap-[7px] text-[11px] font-bold text-finding">
              <Sparkles size={17} /> What we found
            </div>
            <Found strong={s.headline} rest={s.explanation} tone={shown} />
            {s.evidence.map((g) => (
              <Found key={`${g.severity}|${g.reason}`} tone={g.severity}
                strong={g.items.map((it) => culpritLabel(it) + (it.source ? ` (${SOURCE_TAG[it.source]})` : "")).join(", ")}
                rest={`${g.reason.charAt(0).toUpperCase()}${g.reason.slice(1)}${/[.!?]$/.test(g.reason) ? "" : "."} ` +
                  `${SEVERITY[g.severity]} for ${g.rules.map(ruleLabel).join(", ")}.`} />
            ))}
            {s.notes.map((n) => <Found key={n} tone="주의" strong="Worth knowing." rest={n} />)}
            {s.nextAction && <Found tone="주의" strong="What you can do." rest={s.nextAction} />}
            {shown === "안전" && (
              <Found tone="안전" strong="Safe means no conflicts on this ingredient list."
                rest="Cross-contact and manufacturing conditions are not checked." />
            )}
            {caveats.map((cv) => <p key={cv} className="text-[10px] leading-[15.5px] text-muted">※ {cv}</p>)}
          </section>
        )}

        {records}

        <h2 className="pt-1 text-[11px] font-bold uppercase text-muted">Full ingredients &amp; evidence</h2>

        {items.length > 0 && (
          <section className="space-y-1 rounded-2xl bg-accent-soft px-3 py-2">
            <div className="flex items-center justify-between">
              <p className="text-[13px] font-medium text-accent">English ingredients</p>
              <Translate size={18} color="#5834cf" aria-hidden="true" />
            </div>
            <div className="flex flex-wrap gap-2 py-1">
              {items.map((it, i) => {
                const en = englishOf(it, meta);
                return (
                  <span key={`${it.r}-${i}`}
                    className={`rounded-full border-[0.5px] border-[#e7d9f5] bg-white px-2.5 py-1.5 text-[11px] font-semibold leading-[14px] ${
                      en ? "text-navy" : "font-normal text-muted"}`}>
                    {en || tr(it.r)}
                  </span>
                );
              })}
            </div>
            {declared.length > 0 && (
              <p className="text-xs font-semibold leading-[18px] text-navy">
                Label declares: {declared.map((d) => declaredName(d.r) || tr(d.r)).join(", ")}.
              </p>
            )}
            {items.some((it) => !englishOf(it, meta)) && (
              <p className="text-[10px] text-accent">Grey items aren&apos;t in our ingredient list yet, so they weren&apos;t checked.</p>
            )}
          </section>
        )}

        <details className="group rounded-2xl border-[0.5px] border-line bg-white px-3 py-2">
          <summary className="flex cursor-pointer list-none items-center justify-between py-1">
            <span>
              <span className="block text-[13px] font-medium text-navy">Original Korean</span>
              <span className="block text-[11px] text-muted">
                {fromLabel ? "As printed on the label" : "As in the maker's report"}
              </span>
            </span>
            <ShowHide />
          </summary>
          <div className="space-y-1 pt-1">
          {items.length > 0 ? (
            <div className="flex flex-wrap gap-2 py-1">
              {items.map((it, i) => (
                <span key={`${it.r}-${i}`}
                  className="rounded-full border-[0.5px] border-line bg-[#f3f4f6] px-2.5 py-1.5 font-kr text-xs leading-[18px] text-navy">
                  {it.r}
                </span>
              ))}
            </div>
          ) : <p className="font-kr text-xs leading-[18px] text-navy">{product.ingredients || "No ingredient list."}</p>}
          {declared.length > 0 && (
            <p className="font-kr text-xs leading-[18px] text-navy">{declared.map((d) => d.r).join(", ")} 함유</p>
          )}
          {items.length > 0 && (
            <details className="group/full text-[11px] text-muted">
              <summary className="cursor-pointer list-none underline">
                <span className="group-open/full:hidden">Show the full text (원재료명)</span>
                <span className="hidden group-open/full:inline">Hide the full text</span>
              </summary>
              <p className="mt-1 font-kr text-xs leading-relaxed text-ink">{product.ingredients}</p>
            </details>
          )}
          <p className="text-[10px] text-caution-ink">▲ {sourceLine(product)}</p>
          {(product.reportNo || product.barcodes?.length) ? (
            <p className="text-[10px] text-faint">
              {product.reportNo && <>품목제조보고번호 {product.reportNo}</>}
              {product.reportNo && product.barcodes?.length ? " · " : ""}
              {product.barcodes?.length ? <>barcode {product.barcodes.join(", ")}</> : null}
            </p>
          ) : null}
          {korean}
          </div>
        </details>

        {photos.length > 0 && (
          <section className="space-y-2 rounded-2xl border-[0.5px] border-line bg-white px-3 py-2">
            <p className="text-[13px] font-medium text-navy">Your label photos</p>
            <ul className="flex gap-2 overflow-x-auto pb-1">
              {photos.map((p, i) => (
                <li key={p.slice(-40) + i} className="shrink-0">
                  <a href={p} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element -- the shopper's own photo */}
                    <img src={p} alt={`Your photo ${i + 1}`} className="h-28 w-24 rounded-lg object-cover" />
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}

        {evidence}

        {s.gaps.length > 0 && (
          <details className="group rounded-2xl border-[0.5px] border-line bg-white px-3 py-2">
            <summary className="cursor-pointer list-none text-[13px]">
              <span className="font-medium text-navy">{plural(s.gapCount, "ingredient", "ingredients")} we couldn&apos;t check</span>{" "}
              <ShowHide />
            </summary>
            <div className="mt-2 space-y-3">
              {s.gaps.map((g) => (
                <div key={g.kind}>
                  <p className="text-[11px] text-muted">{GAP_TITLE[g.kind]}</p>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {g.items.map((it) => <Chip key={it.raw} item={it} />)}
                  </div>
                </div>
              ))}
            </div>
          </details>
        )}

        {verdict.findings.length > 0 && !isEmpty(profile) && (
          <details className="group rounded-2xl border-[0.5px] border-line bg-white px-3 py-2">
            <summary className="cursor-pointer list-none text-[13px]">
              <span className="font-medium text-navy">Ingredient-by-ingredient details</span>{" "}
              <ShowHide />
            </summary>
            {SECTIONS.map(({ severity, title }) => {
              const fs = verdict.findings.filter((f) => f.severity === severity);
              if (!fs.length) return null;
              return (
                <div key={severity} className="mt-3 space-y-2">
                  <h3 className="text-xs font-bold text-navy">
                    {title} <span className="font-normal text-muted">({fs.length})</span>
                  </h3>
                  <ul className="space-y-2">
                    {fs.map((f, i) => <FindingCard key={`${f.raw}-${f.path.join("/")}-${i}`} finding={f} meta={meta} />)}
                  </ul>
                </div>
              );
            })}
          </details>
        )}

        <p className="text-[11px] leading-4 text-muted">
          Checks the ingredient list against your profile. It never certifies a product as halal, vegan or
          allergen-free. Data: makers&apos; product reports to the Ministry of Food and Drug Safety, and the package label.
        </p>
      </div>

      <div className="fixed inset-x-0 bottom-0 bg-gradient-to-t from-page via-page to-transparent px-4 pb-6 pt-6">
        <Link href={againHref ?? "/?scan=1"} className={`${primary} mx-auto max-w-[calc(28rem-2rem)]`}>
          <Barcode size={18} /> {fromLabel ? "Scan another label" : "Scan another product"}
        </Link>
      </div>
    </Screen>
    </EnglishContext>
  );
}

/** One "What we found" line: the bold part in the verdict's colour, then plain text. */
function Found({ strong, rest, tone }: { strong: string; rest: string; tone: Overall | Severity }) {
  const colour = tone === "회피" ? "text-avoid-ink" : tone === "안전" ? "text-safe-ink" : "text-caution-ink";
  return (
    <p className="border-t border-[#e3e6df] pt-3 text-[11px] leading-4 first-of-type:border-0 first-of-type:pt-0">
      <span className={`font-bold ${colour}`}>{strong.charAt(0).toUpperCase() + strong.slice(1)}</span> <span className="text-finding-body">{rest}</span>
    </p>
  );
}

/** The barcode reached this product through a match a shopper made (the former miss flow; links.db). */
function LinkNote({ status, safe }: { status: "unconfirmed" | "confirmed"; safe: boolean }) {
  if (status === "confirmed") {
    return <p className="text-xs text-muted">This barcode was matched to this product by a shopper and confirmed by our team.</p>;
  }
  return (
    <p className="rounded-2xl border border-caution px-3 py-2 text-xs text-ink">
      A shopper matched this barcode to this product; our team hasn&apos;t confirmed it yet.
      Check that the name matches your package
      {safe ? ", and don't rely on “No conflicts found” until it does." : "."}
    </p>
  );
}

/** Label and report combined (lib/combine.ts): an ingredient listed in only one of them */
const SOURCE_TAG = { label: "only on your label", report: "only in the maker's report" };

function Chip({ item }: { item: Culprit }) {
  const tr = useTr();
  return (
    <span className="rounded-full border-[0.5px] border-line bg-[#f3f4f6] px-2.5 py-1 text-xs text-ink">
      {culpritLabel(item)}
      {item.count > 1 && <span className="text-muted"> ×{item.count}</span>}
      {item.inside.length > 0 && <span className="text-xs text-faint"> in {item.inside.map(tr).join(" › ")}</span>}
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
  return `${c.product.reportNo ? ` · report ${c.product.reportNo}` : ""}${date}`;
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
      className={`group rounded-2xl border-[0.5px] bg-white p-3 text-xs ${res.kind === "agree" ? "border-line" : "border-caution"}`}
    >
      <summary className="cursor-pointer list-none text-ink">
        {intro} <ShowHide show={`See all ${n}`} className="text-accent" />
      </summary>
      <ul className="mt-2 divide-y divide-line">
        {res.candidates.map((c) => (
          <li key={c.product.id}>
            <Link href={recordHref(code, c)} className={`flex items-center gap-2 py-2 hover:bg-card ${
              c.product.id === shown.product.id ? "font-semibold" : ""}`}>
              <VerdictChip overall={c.verdict.overall} />
              <span className="min-w-0">
                <span className="block text-ink"><EnName name={c.product.name} maker={c.product.maker} /></span>
                <span className="block text-xs font-normal text-muted">
                  <EnMaker maker={c.product.maker} />{recordLine(c)}
                </span>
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
    <Screen>
      <Back href="/?scan=1" />
      <div className="space-y-4">
      <Preferences />
      <h1 className="text-[28px] font-semibold leading-tight text-navy">Which product do you have?</h1>
      <p className="text-[13px] text-muted">
        Barcode {code} is linked to {res.choices.length} different products in the barcode records, and they give
        different results for your profile. Pick the one on your package.
      </p>
      <ul className="divide-y divide-line overflow-hidden rounded-2xl border-[0.5px] border-line bg-white">
        {res.choices.map((c) => (
          <li key={c.product.id}>
            <Link href={recordHref(code, c)} className="flex items-center gap-3 px-4 py-3 hover:bg-card">
              <VerdictChip overall={c.verdict.overall} />
              <span className="min-w-0">
                <span className="block font-semibold text-ink"><EnName name={c.product.name} maker={c.product.maker} /></span>
                <span className="block text-xs text-muted"><EnMaker maker={c.product.maker} /></span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      </div>
    </Screen>
  );
}

function FindingCard({ finding: f, meta }: { finding: Finding; meta: Meta }) {
  const tr = useTr();
  const names = f.declared ? [declaredName(f.raw)].filter(Boolean)
    : [...new Set(f.matches.map((m) => (m[1] === "root" ? meta.roots : meta.entries)[m[0]]?.[0]).filter(Boolean))];
  const notes = [...new Set(f.matches.map((m) => (m[1] === "root" ? meta.roots : meta.entries)[m[0]]?.[1])
    .filter(Boolean))];
  const vias = [...new Set(f.hits.map((h) => h.via).filter(Boolean))];

  return (
    <li className="rounded-xl border-[0.5px] border-line p-3 text-xs">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className={`rounded border px-1.5 text-xs font-semibold ${TONE[f.severity]}`}>
          {SEVERITY[f.severity]}
        </span>
        <span className="font-bold text-ink">{names[0] || tr(f.raw)}</span>
        {names.length > 1 && <span className="text-sm text-muted">{names.slice(1).join(", ")}</span>}
        {f.declared && <span className="text-xs text-muted">from the allergen box</span>}
        {f.source && <span className="text-xs text-muted">{SOURCE_TAG[f.source]}</span>}
      </div>
      {f.path.length > 0 && <p className="mt-1 text-xs text-faint">inside {f.path.map(tr).join(" › ")}</p>}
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
            const en = (type === "root" ? meta.roots : meta.entries)[key]?.[0] || tr(key);
            return <p key={v}>Recognised as “{en}” ({MATCH_TYPE[type] ?? type})</p>;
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
    return `Ingredients from the product's label via MFDS Food QR${date && `, label valid from ${date}`}`;
  }
  return `Ingredients from the maker's report to MFDS${date && `, last changed ${date}`}. ` +
    "The package label may be newer.";
}

function Gone({ message }: { message: string }) {
  return (
    <Screen>
      <Back href="/" />
      <div className="space-y-3 pt-6">
        <p className="text-ink">{message}</p>
        <Link href="/" className="text-accent underline">Back to home</Link>
      </div>
    </Screen>
  );
}
