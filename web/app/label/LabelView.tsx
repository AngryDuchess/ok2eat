"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import ProfileBar from "@/components/ProfileBar";
import { assessLabel, loadMeta } from "@/lib/data";
import { useProfile } from "@/lib/profile";
import type { LabelResult, Meta } from "@/lib/types";
import { judgeProduct } from "@/lib/verdict";
import { Result } from "../product/ProductView";

type State =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "service" }
  | { status: "error" }
  | { status: "ready"; result: LabelResult };

/** Paste the text of a package label (or just its 원재료명) and check it against the profile. */
export default function LabelView() {
  const [profile, , ready] = useProfile();
  const [meta, setMeta] = useState<Meta | null>(null);
  const [text, setText] = useState("");
  const [state, setState] = useState<State>({ status: "idle" });

  useEffect(() => {
    loadMeta().then(setMeta, () => setState({ status: "error" }));
  }, []);

  const check = () => {
    setState({ status: "checking" });
    assessLabel(text).then(
      (r) => setState(r === "service" ? { status: "service" } : { status: "ready", result: r }),
      () => setState({ status: "error" }),
    );
  };

  if (state.status === "ready" && meta && ready) {
    const { product, label, reports } = state.result;
    return (
      <div className="space-y-4">
        <button type="button" onClick={() => setState({ status: "idle" })} className="text-sm text-accent hover:underline">
          ← Edit the text
        </button>
        <Result product={product} verdict={judgeProduct(product, profile, meta)} profile={profile} meta={meta}
          records={<WhatWeRead label={label} reports={reports} />} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ProfileBar />
      <h1 className="text-2xl font-bold text-navy">Check a label</h1>
      <p className="text-sm text-muted">
        Type or paste the text from the back of the package: the ingredient list (원재료명), and if the package has
        them, the allergen box (…함유) and the 품목보고번호.
      </p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={8}
        placeholder={"원재료명: 소맥분(밀:미국산), 팜유, …\n계란, 우유, 대두, 밀 함유\n품목보고번호: …"}
        className="w-full rounded-lg border border-line px-4 py-3 text-base outline-none focus:border-accent"
      />
      <button
        type="button"
        onClick={check}
        disabled={!text.trim() || state.status === "checking"}
        className="w-full rounded-lg bg-accent px-4 py-3 text-lg font-semibold text-white hover:bg-navy disabled:opacity-50"
      >
        {state.status === "checking" ? "Checking…" : "Check"}
      </button>
      {state.status === "service" && (
        <p className="rounded-lg border border-caution px-3 py-2 text-sm text-ink">
          The label checker isn&apos;t running. Start it with{" "}
          <code className="text-xs">cd pipeline &amp;&amp; python -m src.serve</code> and try again.
        </p>
      )}
      {state.status === "error" && <p className="text-sm text-avoid">Something went wrong. Try again.</p>}
    </div>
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
