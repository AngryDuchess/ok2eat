"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import LabelCamera from "@/components/LabelCamera";
import ProfileBar from "@/components/ProfileBar";
import ScanModes from "@/components/ScanModes";
import { assessLabel, loadMeta, loadProduct, readLabelPhotos } from "@/lib/data";
import { compareLists } from "@/lib/identity";
import { useProfile } from "@/lib/profile";
import type { LabelResult, Meta, PhotoResult, Product } from "@/lib/types";
import { judgeProduct } from "@/lib/verdict";
import { Result } from "../product/ProductView";

type State =
  | { status: "idle" }
  | { status: "reading"; since: number }
  | { status: "checking" }
  | { status: "service" }
  | { status: "busy" }
  | { status: "model" }
  | { status: "error" }
  | { status: "ready"; result: LabelResult; photo?: PhotoResult };

/** Ingredients mode: photograph the package label (or paste its text) and check it against the profile.
 *  /label?id=<record>[&code=<barcode>] checks the label of a product found by barcode or search;
 *  /label?code=<barcode> alone: a scanned barcode that isn't in our data. */
export default function LabelView() {
  const params = useSearchParams();
  const id = params.get("id") ?? "";
  const code = params.get("code") ?? "";
  const [profile, , ready] = useProfile();
  const [meta, setMeta] = useState<Meta | null>(null);
  const [known, setKnown] = useState<Product | null>(null); // the product being refined
  const [input, setInput] = useState<"photo" | "text">("photo");
  const [shots, setShots] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [state, setState] = useState<State>({ status: "idle" });
  const [front, setFront] = useState(false); // asked for a front photo: the label shots didn't say which product

  useEffect(() => {
    loadMeta().then(setMeta, () => setState({ status: "error" }));
  }, []);
  useEffect(() => {
    if (id) loadProduct(id).then((p) => setKnown(p ?? null), () => setKnown(null));
  }, [id]);

  const failed = (r: "service" | "busy" | "model") => setState({ status: r });

  const read = () => {
    setState({ status: "reading", since: Date.now() });
    readLabelPhotos(shots, known ? "" : code, !!id).then(
      (r) => {
        if (typeof r === "string") return failed(r);
        setText(r.text);
        setState({ status: "ready", result: r, photo: r });
      },
      () => setState({ status: "error" }),
    );
  };

  /** Checks typed text, or the photo's text after the shopper corrected it. */
  const check = (t: string, photo?: PhotoResult) => {
    setState({ status: "checking" });
    assessLabel(t, photo?.scanId).then(
      (r) => (typeof r === "string" ? failed(r) : setState({ status: "ready", result: r, photo })),
      () => setState({ status: "error" }),
    );
  };

  if (state.status === "ready" && meta && ready) {
    const { result, photo } = state;
    const product = withIdentity(result.product, known, photo);
    const full = result.entries ? { ...meta, entries: { ...meta.entries, ...result.entries } } : meta;
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => {
            if (photo) setShots([]);
            setFront(false);
            setState({ status: "idle" });
          }}
          className="text-sm text-accent hover:underline"
        >
          ← {photo ? "Take new photos" : "Edit the text"}
        </button>
        {photo && photo.read.fields.unreadable.length > 0 && <Unreadable notes={photo.read.fields.unreadable} />}
        <Result product={product} verdict={judgeProduct(product, profile, full)} profile={profile} meta={full}
          crossContact={result.label.crossContact}
          records={
            <>
              {known && <RefineNote known={known} code={code} />}
              {!known && photo && (
                <IdentityNote photo={photo} label={result.product} onFront={() => {
                  setFront(true);
                  setState({ status: "idle" });
                }} />
              )}
              <WhatWeRead label={result.label} reports={result.reports} />
              {photo && <ReadText text={text} onText={setText} onCheck={() => check(text, photo)} />}
            </>
          } />
      </div>
    );
  }

  const busy = state.status === "reading" || state.status === "checking";
  return (
    <div className="space-y-4">
      <ProfileBar />
      <ScanModes mode="ingredients" />
      <h1 className="text-2xl font-bold text-navy">{known ? "Check the label" : "Read an ingredient label"}</h1>
      {code && !id && (
        <p className="rounded-lg border border-line bg-card px-4 py-3 text-sm text-ink">
          Barcode {code} isn&apos;t in our data yet. Photograph the ingredient label and we&apos;ll check it.
        </p>
      )}
      {known ? (
        <p className="text-sm text-muted">
          Photograph the back of <span className="font-semibold text-ink">{known.name}</span>: the ingredient list
          (원재료명) and the allergen box (…함유). The package label is newer than the maker&apos;s report and has the
          allergen box, which the report doesn&apos;t.
        </p>
      ) : (
        <p className="text-sm text-muted">
          Photograph the back of the package: the ingredient list (원재료명), the allergen box (…함유) and, if you can,
          the 품목보고번호.
        </p>
      )}

      {front && state.status !== "reading" && (
        <p className="rounded-lg border-2 border-accent px-4 py-3 text-sm text-ink">
          Add a photo of the front of the package, then read again. Your label photos are kept.
        </p>
      )}

      {state.status === "reading" ? (
        <Reading since={state.since} shots={shots.length} />
      ) : input === "photo" ? (
        <>
          <LabelCamera shots={shots} onShots={setShots} onRead={read} />
          <button type="button" onClick={() => setInput("text")} className="text-sm text-accent hover:underline">
            Type or paste the label text instead
          </button>
        </>
      ) : (
        <>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={8}
            placeholder={"원재료명: 소맥분(밀:미국산), 팜유, …\n계란, 우유, 대두, 밀 함유\n품목보고번호: …"}
            className="w-full rounded-lg border border-line px-4 py-3 text-base outline-none focus:border-accent"
          />
          <button
            type="button"
            onClick={() => check(text)}
            disabled={!text.trim() || busy}
            className="w-full rounded-lg bg-accent px-4 py-3 text-lg font-semibold text-white hover:bg-navy disabled:opacity-50"
          >
            {state.status === "checking" ? "Checking…" : "Check"}
          </button>
          <button type="button" onClick={() => setInput("photo")} className="text-sm text-accent hover:underline">
            Take photos instead
          </button>
        </>
      )}
      {state.status === "service" && (
        <p className="rounded-lg border border-caution px-3 py-2 text-sm text-ink">
          The label checker isn&apos;t running. Start it with{" "}
          <code className="text-xs">cd pipeline &amp;&amp; python -m src.serve</code> and try again.
        </p>
      )}
      {state.status === "busy" && (
        <p className="rounded-lg border border-caution px-3 py-2 text-sm text-ink">
          The photo reader is overloaded right now and didn&apos;t answer in time. Your photos are kept: try again in a
          minute, or type the label text instead.
        </p>
      )}
      {state.status === "model" && (
        <p className="rounded-lg border border-caution px-3 py-2 text-sm text-ink">
          The photos couldn&apos;t be read (the photo reader is offline or refused them). Try again, or type the label
          text instead.
        </p>
      )}
      {state.status === "error" && <p className="text-sm text-avoid">Something went wrong. Try again.</p>}
    </div>
  );
}

/** The label's ingredients under the identity of the product being refined, or of the product the photos show. */
function withIdentity(p: Product, known: Product | null, photo?: PhotoResult): Product {
  if (known) {
    return { ...p, name: known.name, maker: known.maker, category: known.category, barcodes: known.barcodes };
  }
  if (!photo) return p;
  const { record } = photo.identity;
  if (record) {
    return { ...p, name: photo.identity.name, maker: record.maker, category: record.category, barcodes: record.barcodes };
  }
  const { name, maker, barcode } = photo.identity;
  return { ...p, name: name || p.name, maker: maker || p.maker, barcodes: barcode ? [barcode] : p.barcodes };
}

/** Which product the photos show: the maker's report it matches, and whether the two ingredient
 *  lists agree; or a request for the front when the label shots didn't say. */
function IdentityNote({ photo, label, onFront }: { photo: PhotoResult; label: Product; onFront: () => void }) {
  const { kind, record } = photo.identity;
  if (kind === "unsure") {
    return (
      <section className="space-y-2 rounded-lg border-2 border-accent px-4 py-3 text-sm">
        <p className="font-semibold text-ink">Which product is this?</p>
        <p className="text-ink">
          The label photos don&apos;t show the product&apos;s name and maker. Add a photo of the front so we can
          tell which product this is.
        </p>
        <button type="button" onClick={onFront}
          className="rounded-lg bg-accent px-4 py-2 font-semibold text-white hover:bg-navy">
          Add a front photo
        </button>
      </section>
    );
  }
  if (!record) return null;
  const diff = compareLists(label, record);
  const u = record.updated;
  const date = u && u.length >= 8 ? ` (updated ${u.slice(0, 4)}-${u.slice(4, 6)}-${u.slice(6, 8)})` : "";
  const report = (
    <Link href={`/product?id=${encodeURIComponent(record.id)}`} className="text-accent hover:underline">
      the maker&apos;s report{date}
    </Link>
  );
  return (
    <section className="space-y-1 rounded-lg border border-line bg-card px-4 py-3 text-sm text-ink">
      {diff.same ? (
        <p>The ingredient list matches {report}.</p>
      ) : (
        <>
          <p>The ingredient list differs from {report}. The result above is from the package label.</p>
          {diff.added.length > 0 && <p><span className="text-muted">Only on the label:</span> {diff.added.join(", ")}</p>}
          {diff.missing.length > 0 && <p><span className="text-muted">Only in the report:</span> {diff.missing.join(", ")}</p>}
        </>
      )}
    </section>
  );
}

function Reading({ since, shots }: { since: number; shots: number }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.round((now - since) / 1000));
  return (
    <div className="space-y-2 rounded-lg border border-line p-6 text-center" role="status">
      <div className="mx-auto h-8 w-8 animate-spin rounded-full border-4 border-line border-t-accent" />
      <p className="font-semibold text-ink">Reading {shots === 1 ? "the photo" : `${shots} photos`}… {s} s</p>
      <p className="text-sm text-muted">
        Small print takes a while: usually under a minute. If the reader is busy, this stops after about 3 minutes.
      </p>
    </div>
  );
}

/** Parts of the label the reader flagged as cut off or unreadable: the verdict can't cover them. */
function Unreadable({ notes }: { notes: string[] }) {
  return (
    <section className="rounded-lg border-2 border-caution px-4 py-3 text-sm">
      <p className="font-semibold text-ink">Part of the label couldn&apos;t be read</p>
      <ul className="mt-1 list-disc pl-5 text-ink">
        {notes.map((n) => <li key={n}>{n}</li>)}
      </ul>
      <p className="mt-1 text-muted">
        The result below covers only what was read. Retake that part, or check it on the package yourself.
      </p>
    </section>
  );
}

/** A barcode or search result whose label is being checked. */
function RefineNote({ known, code }: { known: Product; code: string }) {
  const href = code
    ? `/product?code=${encodeURIComponent(code)}&id=${encodeURIComponent(known.id)}`
    : `/product?id=${encodeURIComponent(known.id)}`;
  return (
    <p className="rounded-lg border border-line bg-card px-4 py-3 text-sm text-ink">
      This result is from the package label you photographed. The maker&apos;s report for this product gives its
      own result:{" "}
      <Link href={href} className="text-accent hover:underline">see the report&apos;s result</Link>.
    </p>
  );
}

/** The text read from the photos: the shopper can correct a misread word and check again. */
function ReadText({ text, onText, onCheck }: { text: string; onText: (t: string) => void; onCheck: () => void }) {
  return (
    <details className="group rounded-lg border border-line p-4 text-sm">
      <summary className="cursor-pointer list-none">
        <span className="font-semibold text-ink">What we read from your photos</span>{" "}
        <span className="text-accent group-open:hidden">Show</span>
      </summary>
      <p className="mt-2 text-xs text-muted">
        Compare it with the package. If a word was misread, correct it and check again.
      </p>
      <textarea
        value={text}
        onChange={(e) => onText(e.target.value)}
        rows={8}
        className="mt-2 w-full rounded-lg border border-line px-3 py-2 outline-none focus:border-accent"
      />
      <button
        type="button"
        onClick={onCheck}
        disabled={!text.trim()}
        className="mt-2 rounded-lg bg-accent px-4 py-2 font-semibold text-white hover:bg-navy disabled:opacity-50"
      >
        Check the corrected text
      </button>
    </details>
  );
}

/** The label's parts that aren't ingredients: the declaration, shared-facility notes, report numbers. */
function WhatWeRead({ label, reports }: Pick<LabelResult, "label" | "reports">) {
  if (!label.declaredRaw && !label.crossContact.length && !reports.length) return null;
  return (
    <section className="space-y-3 rounded-lg border border-line p-4 text-sm">
      <h2 className="font-bold text-navy">Also on the label</h2>
      {label.declaredRaw && (
        <div>
          <p className="text-xs text-muted">Allergen declaration: checked as ingredients</p>
          <p className="text-ink">{label.declaredRaw}</p>
        </div>
      )}
      {label.crossContact.map((s) => (
        <div key={s}>
          <p className="text-xs text-muted">
            Made in the same facility as these: cross-contact is possible, but they are not ingredients
          </p>
          <p className="text-ink">{s}</p>
        </div>
      ))}
      {reports.map(({ no, products }) => (
        <div key={no}>
          <p className="text-xs text-muted">품목보고번호 {no}</p>
          {products.length ? (
            products.map((p) => (
              <Link key={p.id} href={`/product?id=${encodeURIComponent(p.id)}`} className="block text-accent hover:underline">
                {p.name} <span className="text-muted">· {p.maker}</span> — the maker&apos;s report
              </Link>
            ))
          ) : (
            <p className="text-muted">Not in our data.</p>
          )}
        </div>
      ))}
    </section>
  );
}
