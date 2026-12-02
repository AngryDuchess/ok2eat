"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import LabelCamera, { MAX_SHOTS } from "@/components/LabelCamera";
import { Back, Busy, ErrorArt, FullError, ModeToggle, Modal, primary, Screen, secondary, Title } from "@/components/ui";
import { assessLabel, loadMeta, loadProduct, readLabelPhotos } from "@/lib/data";
import { combine } from "@/lib/combine";
import { compareLists } from "@/lib/identity";
import { useProfile } from "@/lib/profile";
import type { LabelResult, Meta, PhotoResult, Product } from "@/lib/types";
import { judgeProduct } from "@/lib/verdict";
import { EnName, useTr } from "@/components/english";
import { Result } from "../product/ProductView";
import { Camera, Gallery, Refresh, ScanLine, ScanText, Sparkles, Wifi } from "@/components/icons";

type State =
  | { status: "idle" }
  | { status: "reading" }
  | { status: "checking" }
  | { status: "service" }
  | { status: "busy" }
  | { status: "model" }
  | { status: "error" }
  | { status: "ready"; result: LabelResult; photo?: PhotoResult }
  // the reader found no ingredient list, or one that runs past the photos (a curved package)
  | { status: "continues"; result: PhotoResult; none: boolean };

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
  const [reviewing, setReviewing] = useState(false); // the "Review your photo" step
  const [curved, setCurved] = useState(false); // the camera saw a bottle or cup (components/curved.ts)

  useEffect(() => {
    loadMeta().then(setMeta, () => setState({ status: "error" }));
  }, []);
  useEffect(() => {
    if (id) loadProduct(id).then((p) => setKnown(p ?? null), () => setKnown(null));
  }, [id]);
  // The result's "Go back home" goes home; the phone's own back button returns to the photo
  // review (or the text), so the result gets its own history entry.
  const showing = state.status === "ready" ? (state.photo ? "photo" : "text") : null;
  useEffect(() => {
    if (!showing) return;
    if (!(history.state as { labelResult?: boolean } | null)?.labelResult) {
      history.pushState({ ...history.state, labelResult: true }, "");
    }
    const back = () => {
      setFront(false);
      setReviewing(showing === "photo");
      setState({ status: "idle" });
    };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [showing]);

  const failed = (r: "service" | "busy" | "model") => setState({ status: r });

  const read = () => {
    setState({ status: "reading" });
    readLabelPhotos(shots, known ? "" : code, !!id).then(
      (r) => {
        if (typeof r === "string") return failed(r);
        setText(r.text);
        // the list wraps around a curved package or is cut off: ask for another photo first
        const none = !r.read.fields.ingredients.trim();
        if ((none || r.read.fields.list_continues) && shots.length < MAX_SHOTS) {
          setState({ status: "continues", result: r, none });
        } else setState({ status: "ready", result: r, photo: r });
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

  const retry = () => (input === "text" ? check(text) : read());
  const restart = () => {
    setShots([]);
    setReviewing(false);
    setState({ status: "idle" });
  };

  if (state.status === "ready" && meta && ready) {
    const { result, photo } = state;
    const product = withIdentity(result.product, known, photo);
    const full = result.entries ? { ...meta, entries: { ...meta.entries, ...result.entries } } : meta;
    // the maker's report for the same product: checked together with the label (lib/combine.ts)
    const report = known ?? photo?.identity.record ?? null;
    const labelVerdict = judgeProduct(product, profile, full);
    const verdict = report ? combine(product, labelVerdict, report, judgeProduct(report, profile, full)) : labelVerdict;
    return (
      <Result product={product} verdict={verdict} profile={profile} meta={full}
        crossContact={result.label.crossContact}
        photos={photo ? shots : []}
        againHref="/label"
        extraTerms={report ? report.items.filter((it) => it.p === undefined && !it.d).map((it) => it.r) : []}
        top={photo && photo.read.fields.unreadable.length > 0 ? <Unreadable notes={photo.read.fields.unreadable} /> : null}
        records={
          <>
            {report && <ReportNote label={result.product} report={report} code={known ? code : ""} />}
            {!report && photo?.identity.kind === "unsure" && (
              <FrontNote onFront={() => {
                setFront(true);
                setReviewing(false);
                setState({ status: "idle" });
              }} />
            )}
          </>
        }
        korean={
          <>
            <WhatWeRead label={result.label} reports={result.reports} />
            {photo && <ReadText text={text} onText={setText} onCheck={() => check(text, photo)} />}
          </>
        } />
    );
  }

  if (state.status === "reading" || state.status === "checking") {
    return (
      <Screen>
        <div className="h-[60px]" />
        <Busy title="Checking every ingredient"
          sub={state.status === "reading"
            ? `Reading ${shots.length === 1 ? "your photo" : `${shots.length} photos`} and comparing every ingredient with your profile.`
            : undefined}
          step={state.status === "reading" ? "Reading and translating the label" : "Checking your preferences"} />
      </Screen>
    );
  }

  const errors = (
    <>
      {state.status === "model" && (
        <Modal art={<ErrorArt art={<Gallery size={31} color="#996127" />} bg="#ffedd0" />} kicker="Let’s try that again" kickerTone="text-[#a16a2a]"
          title="This label is hard to read"
          body="The photo looks a little blurry or cropped. Retake it in good light with the full ingredients list visible."
          foot="The unclear photo was discarded." onClose={() => setState({ status: "idle" })}>
          <button type="button" onClick={restart} className={`${primary} h-[47px]`}>
            <Camera size={20} variant="Bulk" color="#fff" aria-hidden="true" /> Retake photo
          </button>
          <Link href="/" className="grid min-h-11 place-items-center rounded-[30px] border-[0.6px] border-[#dce3dc] bg-white text-xs font-medium text-[#b45309]">
            Search instead
          </Link>
        </Modal>
      )}
      {(state.status === "busy" || state.status === "error") && (
        <Modal art={<ErrorArt art={<Wifi size={31} color="#426c7e" />} bg="#e3eff2" />} kicker="Connection paused" kickerTone="text-[#a16a2a]"
          title="We lost the connection"
          body="We couldn’t finish the check. Make sure you’re connected, then try once more."
          foot="Your preferences are safe." onClose={() => setState({ status: "idle" })}>
          <button type="button" onClick={retry} className={`${primary} h-[47px]`}>
            <Refresh size={19} color="#fff" aria-hidden="true" /> Try again
          </button>
          <Link href="/" className="grid min-h-11 place-items-center rounded-[30px] border-[0.6px] border-[#dce3dc] bg-white text-xs font-medium text-[#446258]">
            Back to home
          </Link>
        </Modal>
      )}
      {state.status === "continues" && (
        <Modal art={<ErrorArt art={<Gallery size={31} color="#996127" />} bg="#ffedd0" />} kicker="One more photo" kickerTone="text-[#a16a2a]"
          title={state.none ? "We couldn’t find the ingredients list" : "The list continues past your photo"}
          body={state.none
            ? `${curved ? "This looks like a curved package. " : ""}Turn it until you see the ingredients list, usually near the allergen box, and take a photo of it.`
            : curved
              ? "This looks like a curved package. Turn it a little and take another photo of the rest of the ingredients list, so we can check all of it."
              : "Part of the ingredients list is outside the photo. Take another photo of the rest, so we can check all of it."}
          foot="Your photos so far are kept." onClose={() => setState({ status: "idle" })}>
          <button type="button" onClick={() => {
            setReviewing(false);
            setState({ status: "idle" });
          }} className={`${primary} h-[47px]`}>
            <Camera size={20} variant="Bulk" color="#fff" aria-hidden="true" /> Add another photo
          </button>
          <button type="button" onClick={() => setState({ status: "ready", result: state.result, photo: state.result })}
            className="grid min-h-11 place-items-center rounded-[30px] border-[0.6px] border-[#dce3dc] bg-white text-xs font-medium text-[#b45309]">
            See the result anyway
          </button>
        </Modal>
      )}
      {state.status === "service" && (
        <FullError tone="dark" kicker="Just a small hiccup" title="Something went wrong" art={<Sparkles size={38} className="text-[#7f443a]" />}
          body="We couldn’t finish checking this product. Your information is safe, and you haven’t lost any saved preferences."
          actions={[
            { label: "Try the scan again", icon: <ScanLine size={19} />, onClick: retry },
            { label: "Back to home", href: "/" },
          ]}
          foot="No photo or product information was saved." />
      )}
    </>
  );

  if (input === "photo" && reviewing && shots.length > 0) {
    const last = shots[shots.length - 1];
    const wraps = curved && shots.length === 1; // a curved package rarely fits one photo
    return (
      <Screen>
        <Back onClick={() => setReviewing(false)} />
        <div className="space-y-6">
          <Title title="Review your photo"
            sub="Make sure every ingredient and the allergen statement are clear before proceeding." />
          <div className="relative h-[332px] overflow-hidden rounded-3xl bg-accent-soft">
            {/* eslint-disable-next-line @next/next/no-img-element -- local data URL */}
            <img src={last} alt={`Photo ${shots.length}`} className="absolute inset-0 size-full object-cover" />
            <span className="absolute left-1/2 top-5 w-max -translate-x-1/2 whitespace-nowrap rounded-[30px] bg-accent-soft px-3 py-[7px] text-xs font-medium text-accent">
              {shots.length === 1 ? "Your label photo" : `Photo ${shots.length} of ${shots.length}`}
            </span>
          </div>
          {shots.length > 1 && <Thumbs shots={shots} onShots={setShots} />}
          {wraps ? (
            <div className="space-y-2 rounded-2xl bg-caution-bg p-4">
              <p className="text-sm font-medium text-caution-ink">This looks like a curved package</p>
              <p className="text-xs leading-[18px] text-ink">
                Its label probably wraps around. Turn the package a little and add another photo of the rest of the
                ingredients list, so we can read all of it.
              </p>
            </div>
          ) : (
            <div className="space-y-2 rounded-2xl bg-accent-soft p-4">
              <p className="flex items-center gap-2 text-sm font-medium text-navy">
                <ScanText size={18} className="text-accent" /> Is the full label readable?
              </p>
              <p className="text-xs leading-[18px] text-[#655f67]">
                Check for blur, glare or cut-off text. Retake if any part of the label is missing. Label wraps around
                the package? Add another photo of the rest.
              </p>
            </div>
          )}
          {front && (
            <p className="rounded-2xl border border-accent px-4 py-3 text-sm text-ink">
              Add a photo of the front of the package so we can tell which product this is.
            </p>
          )}
          <div className="grid gap-3">
            {!wraps && <button type="button" onClick={read} className={primary}>Proceed</button>}
            {shots.length < MAX_SHOTS && (
              <button type="button" onClick={() => setReviewing(false)} className={wraps ? primary : secondary}>
                <Camera size={18} variant="Bulk" aria-hidden="true" /> Add another photo
              </button>
            )}
            {wraps && <button type="button" onClick={read} className={secondary}>Proceed with one photo</button>}
            <button type="button" onClick={() => {
              setShots(shots.slice(0, -1));
              setReviewing(false);
            }} className="py-1 text-center text-sm font-medium text-accent">
              Retake photo
            </button>
          </div>
        </div>
        {errors}
      </Screen>
    );
  }

  return (
    <Screen>
      <Back href={known ? undefined : "/"} />
      <div className="space-y-6">
        <Title title={known ? "Check the label" : "Scan ingredients"}
          sub={known
            ? <>Photograph the back of <span className="font-kr font-semibold text-ink">{known.name}</span>: the ingredient list and the allergen box. The package is newer than the maker&apos;s report.</>
            : "Point your camera at the Korean ingredients list on the back of the package."} />
        <ModeToggle mode="ingredients" />
        {code && !id && (
          <p className="rounded-2xl bg-accent-soft px-4 py-3 text-xs text-ink">
            Barcode {code} isn&apos;t in our data yet. Photograph the ingredients label and we&apos;ll check it.
          </p>
        )}
        {front && (
          <p className="rounded-2xl border border-accent px-4 py-3 text-sm text-ink">
            Add a photo of the front of the package. Your label photos are kept.
          </p>
        )}
        {input === "photo" ? (
          <>
            <LabelCamera shots={shots} onText={() => setInput("text")} onCurved={() => setCurved(true)} onShots={(s) => {
              setShots(s);
              setReviewing(true);
            }} />
            {shots.length > 0 && (
              <button type="button" onClick={() => setReviewing(true)} className={secondary}>
                Review {shots.length} photo{shots.length === 1 ? "" : "s"}
              </button>
            )}
            <button type="button" onClick={() => setInput("text")} className="w-full text-center text-xs text-muted underline">
              Paste the label text instead
            </button>
          </>
        ) : (
          <>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={8}
              placeholder={"원재료명: 소맥분(밀:미국산), 팜유, …\n계란, 우유, 대두, 밀 함유"}
              className="w-full rounded-2xl border-[0.5px] border-line bg-white px-4 py-3 font-kr text-sm outline-none focus:border-accent"
            />
            <button type="button" onClick={() => check(text)} disabled={!text.trim()} className={primary}>Check</button>
            <button type="button" onClick={() => setInput("photo")} className="w-full text-center text-xs text-accent underline">
              Take photos instead
            </button>
          </>
        )}
      </div>
      {errors}
    </Screen>
  );
}

/** The photos taken so far, each removable. */
function Thumbs({ shots, onShots }: { shots: string[]; onShots: (s: string[]) => void }) {
  return (
    <ul className="flex gap-2 overflow-x-auto pt-1.5">
      {shots.map((s, i) => (
        <li key={s.slice(-40) + i} className="relative shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element -- local data URL */}
          <img src={s} alt={`Photo ${i + 1}`} className="h-20 w-16 rounded-lg border-[0.5px] border-line object-cover" />
          <button type="button" onClick={() => onShots(shots.filter((_, j) => j !== i))} aria-label={`Remove photo ${i + 1}`}
            className="absolute -right-1.5 -top-1.5 size-5 rounded-full bg-ink text-xs leading-5 text-white">×</button>
        </li>
      ))}
    </ul>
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

/** The label shots didn't say which product this is: ask for the front. */
function FrontNote({ onFront }: { onFront: () => void }) {
  return (
    <section className="space-y-2 rounded-2xl bg-accent-soft px-4 py-3 text-sm">
      <p className="font-semibold text-ink">Which product is this?</p>
      <p className="text-ink">
        The label photos don&apos;t show the product&apos;s name and maker. Add a photo of the front so we can
        tell which product this is.
      </p>
      <button type="button" onClick={onFront}
        className="rounded-[30px] bg-accent px-4 py-2 text-sm font-medium text-white">
        Add a front photo
      </button>
    </section>
  );
}

/** The maker's report this label was checked together with, and where the two lists differ. */
function ReportNote({ label, report, code }: { label: Product; report: Product; code: string }) {
  const tr = useTr();
  const diff = compareLists(label, report);
  const u = report.updated;
  const date = u && u.length >= 8 ? ` (updated ${u.slice(0, 4)}-${u.slice(4, 6)}-${u.slice(6, 8)})` : "";
  const href = code
    ? `/product?code=${encodeURIComponent(code)}&id=${encodeURIComponent(report.id)}`
    : `/product?id=${encodeURIComponent(report.id)}`;
  const link = <Link href={href} className="text-accent hover:underline">the maker&apos;s report{date}</Link>;
  return (
    <section className="space-y-1 rounded-2xl border-[0.5px] border-line bg-white px-4 py-3 text-xs text-ink">
      {diff.same ? (
        <p>Checked together with {link}: the two ingredient lists match.</p>
      ) : (
        <>
          <p>
            Checked together with {link}. The two lists differ: the result follows your label, which is newer, and
            the report can only make it stricter.
          </p>
          {diff.added.length > 0 && <p><span className="text-muted">Only on your label:</span> {diff.added.map(tr).join(", ")}</p>}
          {diff.missing.length > 0 && <p><span className="text-muted">Only in the report:</span> {diff.missing.map(tr).join(", ")}</p>}
        </>
      )}
    </section>
  );
}

/** Parts of the label the reader flagged as cut off or unreadable: the verdict can't cover them. */
function Unreadable({ notes }: { notes: string[] }) {
  return (
    <section className="rounded-[14px] bg-caution-bg px-4 py-3 text-xs text-caution-ink">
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

/** The text read from the photos: the shopper can correct a misread word and check again. */
function ReadText({ text, onText, onCheck }: { text: string; onText: (t: string) => void; onCheck: () => void }) {
  return (
    <details className="group/read mt-2 rounded-xl border-[0.5px] border-line bg-white p-3 text-xs">
      <summary className="cursor-pointer list-none">
        <span className="font-semibold text-ink">What we read from your photos</span>{" "}
        <span className="text-accent group-open/read:hidden">Show</span>
        <span className="hidden text-accent group-open/read:inline">Hide</span>
      </summary>
      <p className="mt-2 text-xs text-muted">
        Compare it with the package. If a word was misread, correct it and check again.
      </p>
      <textarea
        value={text}
        onChange={(e) => onText(e.target.value)}
        rows={8}
        className="mt-2 w-full rounded-xl border-[0.5px] border-line px-3 py-2 font-kr outline-none focus:border-accent"
      />
      <button
        type="button"
        onClick={onCheck}
        disabled={!text.trim()}
        className="mt-2 rounded-[30px] bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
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
    <section className="mt-2 space-y-3 border-t-[0.5px] border-line pt-3 text-xs">
      <h3 className="font-bold text-navy">Also on the label</h3>
      {label.declaredRaw && (
        <div>
          <p className="text-xs text-muted">Allergen declaration: checked as ingredients</p>
          <p className="font-kr text-ink">{label.declaredRaw}</p>
        </div>
      )}
      {label.crossContact.map((s) => (
        <div key={s}>
          <p className="text-xs text-muted">
            Made in the same facility as these: cross-contact is possible, but they are not ingredients
          </p>
          <p className="font-kr text-ink">{s}</p>
        </div>
      ))}
      {reports.map(({ no, products }) => (
        <div key={no}>
          <p className="text-xs text-muted">Report number {no}</p>
          {products.length ? (
            products.map((p) => (
              <Link key={p.id} href={`/product?id=${encodeURIComponent(p.id)}`} className="block text-accent hover:underline">
                <EnName name={p.name} maker={p.maker} /> — the maker&apos;s report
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
