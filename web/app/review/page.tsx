"use client";
// The reviewer's page, in two tabs. Products: label scans of products we don't have (shoppers
// don't see them until one read is approved), each with the model's second look at it.
// Ingredients: the ones the model described during scans (learned.db). Barcode links from
// the former miss flow appear under Products while any wait. Open it on the laptop
// (localhost), or set REVIEW_TOKEN in web/.env.local and enter it here.
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { ReadCheck, ReadFields, SearchHit } from "@/lib/types";

interface ScanItem {
  id: number; created: string; barcode: string; name: string; maker: string;
  via: "barcode" | "report" | "openfoodfacts" | "label"; record_id: string; text: string;
  corrected: string | null; edited: string | null; photos: number; status: string; reviewed: string | null;
  decided_by: "reviewer" | "auto" | null; fields: ReadFields; check: ReadCheck | { failed: string } | null;
  suggestions?: SearchHit[];
}
interface LinkItem {
  code: string; product_id: string; method: "report_no" | "pick"; status: string;
  created: string; reviewed: string | null; name: string; maker: string; reportNo: string;
}
interface Ingredient {
  key: string; raw: string; en: string; kind: string; allergens: string; animal: string; pork: string;
  alcohol: string; vegetarian: string; vegan: string; halal: string; note: string;
  status: "unreviewed" | "unrecognised" | "confirmed" | "rejected"; created: string; reviewed: string | null;
  seen: number; sources: { title: string; uri: string }[]; findings: string | null;
}
interface Queue {
  scans: { pending: ScanItem[]; reviewed: ScanItem[] };
  ingredients: { pending: Ingredient[]; reviewed: Ingredient[] } | null; // null: the label checker isn't running
  links: { pending: LinkItem[]; reviewed: LinkItem[] };
}

const TOKEN_KEY = "reviewToken.v1";
const METHOD = { report_no: "typed report number", pick: "picked by name" };
const VIA = {
  barcode: "barcode records", report: "the 품목보고번호 on the label", openfoodfacts: "Open Food Facts",
  label: "as printed on the label",
};
const FIELD = {
  product_name: "Name", maker: "Maker", barcode: "Barcode", ingredients: "Ingredients", allergen_box: "Allergen box",
};
// pipeline/src/ontology.py VOCAB and ALLERGENS; the service checks them again
const VOCAB = {
  kind: ["ingredient", "additive", "compound", "flavor"],
  animal: ["no", "dairy", "egg", "meat", "fish", "shellfish", "insect", "bee", "source_dependent", "unknown"],
  pork: ["no", "yes", "possible"],
  alcohol: ["no", "yes", "possible"],
  vegetarian: ["yes", "likely", "uncertain", "no"],
  vegan: ["yes", "likely", "uncertain", "no"],
  halal: ["none_known", "doubtful", "prohibited"],
} as const;
const ALLERGENS = [
  "egg", "milk", "buckwheat", "peanut", "soy", "wheat", "mackerel", "crab", "shrimp", "pork", "peach", "tomato",
  "sulfite", "walnut", "chicken", "beef", "squid", "shellfish", "pine_nut", "sesame", "tree_nut",
];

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

const cleanCheck = (s: ScanItem) =>
  !!s.check && !("failed" in s.check) && s.check.same_package && s.check.recommendation === "approve" &&
  s.check.flags.length === 0 && s.edited === null;

export default function ReviewPage() {
  const [queue, setQueue] = useState<Queue | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "forbidden" | "error">("loading");
  const [token, setToken] = useState("");
  const [tab, setTab] = useState<"products" | "ingredients">("products");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback((t: string) => {
    fetch("/api/review", { headers: { "x-review-token": t } }).then(async (r) => {
      if (r.status === 403) return setState("forbidden");
      if (!r.ok) return setState("error");
      setQueue(await r.json());
      setState("ready");
    }, () => setState("error"));
  }, []);

  useEffect(() => load(storedToken()), [load]);

  /** Sends a decision; resolves to true when it went through. */
  async function send(body: object): Promise<boolean> {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/review", {
        method: "POST",
        headers: { "content-type": "application/json", "x-review-token": storedToken() },
        body: JSON.stringify(body),
      });
      const out = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!r.ok || out.ok === false) setError(out.error ?? `HTTP ${r.status}`);
      return r.ok && out.ok !== false;
    } catch {
      setError("Couldn't reach the app.");
      return false;
    } finally {
      setBusy(false);
      load(storedToken());
    }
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
  const groups = byProduct(q.scans.pending);
  const ingredients = q.ingredients?.pending ?? [];
  const tabClass = (t: typeof tab) =>
    `flex-1 rounded-md px-3 py-2 text-sm font-semibold ${tab === t ? "bg-white text-navy shadow" : "text-muted"}`;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-navy">Review</h1>
      <div className="flex gap-1 rounded-lg bg-card p-1" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "products"} onClick={() => setTab("products")}
          className={tabClass("products")}>Products ({groups.length + q.links.pending.length})</button>
        <button type="button" role="tab" aria-selected={tab === "ingredients"} onClick={() => setTab("ingredients")}
          className={tabClass("ingredients")}>Ingredients ({ingredients.length})</button>
      </div>
      {error && <p className="rounded-lg border border-avoid px-3 py-2 text-sm text-avoid">{error}</p>}

      {tab === "products" ? (
        <Products q={q} groups={groups} busy={busy} send={send} />
      ) : q.ingredients === null ? (
        <p className="rounded-lg border border-caution px-3 py-2 text-sm text-ink">
          The label checker isn&apos;t running, and it holds the ingredients. Start it with{" "}
          <code className="text-xs">cd pipeline &amp;&amp; python -m src.serve</code> and reload.
        </p>
      ) : (
        <Ingredients list={q.ingredients} busy={busy} send={send} />
      )}
    </div>
  );
}

type Send = (body: object) => Promise<boolean>;

function Products({ q, groups, busy, send }: { q: Queue; groups: ScanItem[][]; busy: boolean; send: Send }) {
  // the newest clean read of each product
  const recommended = groups.map((reads) => reads.find(cleanCheck)).filter((s): s is ScanItem => !!s);
  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <p className="text-sm text-muted">
          Label scans of products we don&apos;t have. Shoppers don&apos;t see them until you approve one read; then
          the next scan of that barcode gets it. Two reads of one barcode that agree, both checked clean, are approved
          automatically. Approving or rejecting deletes the photos.
        </p>
        {recommended.length > 0 && (
          <button type="button" disabled={busy} onClick={() => send({ scans: recommended.map((s) => s.id), action: "approve" })}
            className="w-full rounded-lg bg-safe px-4 py-2 font-semibold text-white disabled:opacity-50">
            Approve all that checked clean ({recommended.length})
          </button>
        )}
        {groups.length === 0 && <p className="text-sm text-faint">No new products waiting.</p>}
        <ul className="space-y-4">
          {groups.map((reads) => (
            <li key={reads[0].barcode || reads[0].id} className="space-y-3 rounded-lg border border-line p-3">
              <p className="text-xs text-muted">
                {reads[0].barcode ? <>barcode <span className="font-mono">{reads[0].barcode}</span></> : "no barcode"}
                {reads.length > 1 && ` · ${reads.length} reads`}
              </p>
              {reads.map((s) => <ScanCard key={s.id} scan={s} busy={busy} send={send} />)}
            </li>
          ))}
        </ul>
      </section>

      {q.links.pending.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-lg font-bold text-navy">Matches to check <span className="text-sm font-normal text-muted">({q.links.pending.length})</span></h2>
          <p className="text-sm text-muted">
            Barcode links shoppers made in the old miss flow. Open the product and compare it with the package.
          </p>
          <ul className="space-y-2">
            {q.links.pending.map((l) => (
              <li key={`${l.code}|${l.product_id}`} className="rounded-lg border border-line p-3">
                <p className="text-xs text-muted">barcode {l.code} · {METHOD[l.method]} · {l.created}</p>
                <Link href={`/product?id=${encodeURIComponent(l.product_id)}`} className="block font-semibold text-accent hover:underline">
                  {l.name || l.product_id}
                </Link>
                <p className="text-xs text-muted">{l.maker}{l.reportNo && ` · 품목보고번호 ${l.reportNo}`}</p>
                <div className="mt-2 flex gap-2">
                  <button type="button" disabled={busy} onClick={() => send({ code: l.code, productId: l.product_id, action: "confirm" })}
                    className="rounded-lg bg-safe px-3 py-1.5 text-sm font-semibold text-white">Confirm</button>
                  <button type="button" disabled={busy} onClick={() => send({ code: l.code, productId: l.product_id, action: "reject" })}
                    className="rounded-lg bg-avoid px-3 py-1.5 text-sm font-semibold text-white">Reject</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(q.scans.reviewed.length > 0 || q.links.reviewed.length > 0) && (
        <details className="rounded-lg border border-line p-3">
          <summary className="cursor-pointer text-sm font-semibold text-navy">
            Recent decisions ({q.scans.reviewed.length + q.links.reviewed.length})
          </summary>
          <ul className="mt-2 space-y-1 text-sm">
            {q.scans.reviewed.map((s) => (
              <li key={`scan${s.id}`}>
                <span className={s.status === "approved" ? "text-safe" : "text-avoid"}>{s.status}</span>
                {s.decided_by === "auto" && <span className="text-muted"> automatically (two reads agreed)</span>}{" "}
                {s.status === "approved"
                  ? <Link href={`/product?id=scan:${s.id}`} className="text-accent hover:underline">{s.name || `scan ${s.id}`}</Link>
                  : s.name || `scan ${s.id}`}
                {s.barcode && ` · ${s.barcode}`} <span className="text-faint">({s.reviewed})</span>
              </li>
            ))}
            {q.links.reviewed.map((l) => (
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

/** One read: the photos next to what was read, the second look at it, and the decision. */
function ScanCard({ scan: s, busy, send }: { scan: ScanItem; busy: boolean; send: Send }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(s.name);
  const [maker, setMaker] = useState(s.maker);
  const latest = s.edited ?? s.corrected ?? s.text;
  const [text, setText] = useState(latest);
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
      {s.suggestions && s.suggestions.length > 0 && (
        <p className="text-xs text-muted">
          In our data with a similar name:{" "}
          {s.suggestions.map((h, i) => (
            <span key={h.id}>
              {i > 0 && ", "}
              <Link href={`/product?id=${encodeURIComponent(h.id)}`} className="text-accent hover:underline">{h.name}</Link>
              {" "}({h.maker})
            </span>
          ))}
        </p>
      )}

      <CheckNote scan={s} busy={busy} onCheck={() => send({ scan: s.id, action: "check" })} />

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

      {editing ? (
        <form className="space-y-2" onSubmit={async (e) => {
          e.preventDefault();
          if (await send({ scan: s.id, action: "edit", name, maker, text })) setEditing(false);
        }}>
          <div className="flex gap-2">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="제품명"
              className="min-w-0 flex-1 rounded-lg border border-line px-3 py-1.5 text-sm" />
            <input value={maker} onChange={(e) => setMaker(e.target.value)} placeholder="제조원"
              className="min-w-0 flex-1 rounded-lg border border-line px-3 py-1.5 text-sm" />
          </div>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={8}
            className="w-full rounded-lg border border-line px-3 py-2 text-sm" />
          <div className="flex gap-2">
            <button type="submit" disabled={busy || !text.trim()}
              className="rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">
              {busy ? "Checking…" : "Save and check the text"}
            </button>
            <button type="button" onClick={() => setEditing(false)} className="text-sm text-accent">Cancel</button>
          </div>
        </form>
      ) : (
        <>
          {s.edited !== null ? <p className="text-xs text-muted">Your corrected text:</p>
            : s.corrected !== null && <p className="text-xs text-muted">The shopper corrected the text:</p>}
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded border border-line bg-card p-2 text-sm text-ink">
            {latest}
          </pre>
          {latest !== s.text && (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted">As read from the photos</summary>
              <pre className="whitespace-pre-wrap p-2 text-ink">{s.text}</pre>
            </details>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => send({ scan: s.id, action: "approve" })}
              className="rounded-lg bg-safe px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">Approve this read</button>
            <button type="button" disabled={busy} onClick={() => setEditing(true)}
              className="rounded-lg border border-accent px-3 py-1.5 text-sm font-semibold text-accent">Edit</button>
            <button type="button" disabled={busy} onClick={() => send({ scan: s.id, action: "reject" })}
              className="rounded-lg bg-avoid px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">Reject</button>
          </div>
        </>
      )}
    </div>
  );
}

/** The model's second look at the read: what to check, and its recommendation. */
function CheckNote({ scan: s, busy, onCheck }: { scan: ScanItem; busy: boolean; onCheck: () => void }) {
  const again = (
    <button type="button" disabled={busy} onClick={onCheck} className="text-accent hover:underline disabled:opacity-50">
      {busy ? "checking…" : "check now"}
    </button>
  );
  if (!s.check) {
    return <p className="text-sm text-muted">Not checked yet (it runs right after the scan). {again}</p>;
  }
  if ("failed" in s.check) {
    return <p className="text-sm text-caution">The check didn&apos;t run: {s.check.failed}. {again}</p>;
  }
  const c = s.check;
  const tone = c.recommendation === "approve" ? "border-safe" : c.recommendation === "fix" ? "border-caution" : "border-avoid";
  const label = { approve: "Looks right", fix: "Words to check", reject: "Don't use" }[c.recommendation];
  return (
    <div className={`space-y-1 rounded-lg border-2 ${tone} px-3 py-2 text-sm`}>
      <p><span className="font-semibold text-ink">{label}</span> <span className="text-muted">· {c.reason}</span></p>
      {!c.same_package && <p className="text-avoid">The photos may not show one product.</p>}
      {c.flags.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-ink">
          {c.flags.map((f, i) => (
            <li key={i}>
              <span className="text-muted">{FIELD[f.field]}:</span> {f.read ? <q>{f.read}</q> : "(left out)"}
              {" → "}{f.printed ? <q>{f.printed}</q> : "unclear"} <span className="text-muted">({f.problem})</span>
            </li>
          ))}
        </ul>
      )}
      {s.edited !== null && <p className="text-xs text-muted">This check is of the read before your corrections.</p>}
    </div>
  );
}

function Ingredients({ list, busy, send }: { list: NonNullable<Queue["ingredients"]>; busy: boolean; send: Send }) {
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted">
        Ingredients our list didn&apos;t have, described from a web search during scans. They&apos;re already used in
        results; confirm them, correct a value, or reject them (they become unknown again). Changes apply to the next
        scan straight away.
      </p>
      {list.pending.length === 0 && <p className="text-sm text-faint">Nothing waiting.</p>}
      <ul className="space-y-3">
        {list.pending.map((i) => <IngredientCard key={i.key} item={i} busy={busy} send={send} />)}
      </ul>
      {list.reviewed.length > 0 && (
        <details className="rounded-lg border border-line p-3">
          <summary className="cursor-pointer text-sm font-semibold text-navy">Recent decisions ({list.reviewed.length})</summary>
          <ul className="mt-2 space-y-1 text-sm">
            {list.reviewed.map((i) => (
              <li key={i.key}>
                <span className={i.status === "confirmed" ? "text-safe" : "text-avoid"}>{i.status}</span> {i.raw}
                {i.en && <span className="text-muted"> ({i.en})</span>} <span className="text-faint">({i.reviewed})</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

type Values = Record<keyof typeof VOCAB | "en" | "note", string> & { allergens: string[] };

function IngredientCard({ item: i, busy, send }: { item: Ingredient; busy: boolean; send: Send }) {
  const unknown = i.status === "unrecognised";
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState<Values>(() => ({
    en: i.en, note: i.note, allergens: i.allergens ? i.allergens.split("|") : [],
    ...Object.fromEntries(Object.keys(VOCAB).map((c) => [c, i[c as keyof typeof VOCAB] || ""])) as Record<keyof typeof VOCAB, string>,
  }));
  const set = (k: keyof Values, val: string | string[]) => setV((old) => ({ ...old, [k]: val }));
  const complete = Object.keys(VOCAB).every((c) => v[c as keyof typeof VOCAB]) && v.en.trim();

  return (
    <li className="space-y-2 rounded-lg border border-line p-3 text-sm">
      <p>
        <span className="text-base font-semibold text-ink">{i.raw}</span>
        {i.en && <span className="text-muted"> · {i.en}</span>}
        <span className="text-xs text-faint"> · seen {i.seen}× · {i.created.slice(0, 10)}</span>
      </p>
      {unknown ? (
        <p className="text-caution">Not identified: the search found nothing credible (or the word was misread). It stays unknown in results until you describe it.</p>
      ) : !editing && (
        <>
          <p className="text-ink">{i.note}</p>
          <p className="text-xs text-muted">
            {(Object.keys(VOCAB) as (keyof typeof VOCAB)[]).map((c) => `${c} ${i[c]}`).join(" · ")}
            {i.allergens && ` · allergens ${i.allergens.split("|").join(", ")}`}
          </p>
        </>
      )}
      {(i.findings || i.sources.length > 0) && (
        <details>
          <summary className="cursor-pointer text-muted">What the search found</summary>
          {i.findings && <p className="mt-1 whitespace-pre-wrap text-ink">{i.findings}</p>}
          {i.sources.length > 0 && (
            <ul className="mt-1 list-disc pl-5">
              {i.sources.map((s, n) => (
                <li key={n}><a href={s.uri} target="_blank" rel="noreferrer" className="text-accent hover:underline">{s.title || s.uri}</a></li>
              ))}
            </ul>
          )}
        </details>
      )}

      {editing ? (
        <form className="space-y-2" onSubmit={async (e) => {
          e.preventDefault();
          if (await send({ ingredient: i.key, action: "confirm", values: v })) setEditing(false);
        }}>
          <input value={v.en} onChange={(e) => set("en", e.target.value)} placeholder="English name"
            className="w-full rounded-lg border border-line px-3 py-1.5" />
          <div className="grid grid-cols-2 gap-2">
            {(Object.keys(VOCAB) as (keyof typeof VOCAB)[]).map((c) => (
              <label key={c} className="flex items-center justify-between gap-2 text-xs text-muted">
                {c}
                <select value={v[c]} onChange={(e) => set(c, e.target.value)}
                  className="min-w-0 flex-1 rounded border border-line px-1 py-1 text-sm text-ink">
                  <option value="">—</option>
                  {VOCAB[c].map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              </label>
            ))}
          </div>
          <fieldset className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
            <legend className="text-muted">Allergens it is or is made from</legend>
            {ALLERGENS.map((a) => (
              <label key={a} className="flex items-center gap-1">
                <input type="checkbox" checked={v.allergens.includes(a)}
                  onChange={(e) => set("allergens", e.target.checked ? [...v.allergens, a] : v.allergens.filter((x) => x !== a))} />
                {a}
              </label>
            ))}
          </fieldset>
          <textarea value={v.note} onChange={(e) => set("note", e.target.value)} rows={2}
            placeholder="One plain sentence on what it is (and, if open, what it depends on)"
            className="w-full rounded-lg border border-line px-3 py-1.5" />
          <div className="flex gap-2">
            <button type="submit" disabled={busy || !complete}
              className="rounded-lg bg-safe px-3 py-1.5 font-semibold text-white disabled:opacity-50">Save and confirm</button>
            <button type="button" onClick={() => setEditing(false)} className="text-accent">Cancel</button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {!unknown && (
            <button type="button" disabled={busy} onClick={() => send({ ingredient: i.key, action: "confirm" })}
              className="rounded-lg bg-safe px-3 py-1.5 font-semibold text-white disabled:opacity-50">Confirm</button>
          )}
          <button type="button" disabled={busy} onClick={() => setEditing(true)}
            className="rounded-lg border border-accent px-3 py-1.5 font-semibold text-accent">{unknown ? "Describe it" : "Edit"}</button>
          <button type="button" disabled={busy} onClick={() => send({ ingredient: i.key, action: "reject" })}
            className="rounded-lg bg-avoid px-3 py-1.5 font-semibold text-white disabled:opacity-50">
            {unknown ? "Dismiss" : "Reject"}
          </button>
        </div>
      )}
    </li>
  );
}
