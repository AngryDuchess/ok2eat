"use client";
// English on the results page (M8): product names, makers and categories exist only in
// Korean, and so do ingredients our list doesn't know. They are translated once
// (app/api/names) and shown in English; the Korean stays in the "Original Korean" card.
import { createContext, useContext, useEffect, useState } from "react";
import { loadEnglish, type English } from "@/lib/data";
import type { Meta, Product } from "@/lib/types";

/** Korean → English for ingredient names; the Korean itself when there is no translation. */
export const EnglishContext = createContext<(ko: string) => string>((ko) => ko);
export const useTr = () => useContext(EnglishContext);

/** English for a product's name, maker, category and the given ingredient names. */
export function useEnglish(name: string, maker: string, category: string, terms: string[]):
  { english?: English; loading: boolean } {
  const key = JSON.stringify([name, maker, category, terms]);
  const [got, setGot] = useState<{ key: string; english?: English } | null>(null);
  useEffect(() => {
    let live = true;
    const [n, m, c, t] = JSON.parse(key) as [string, string, string, string[]];
    loadEnglish(n, m, c, t).then((english) => live && setGot({ key, english }));
    return () => {
      live = false;
    };
  }, [key]);
  return got?.key === key ? { english: got.english, loading: false } : { loading: true };
}

const KOREAN = /[가-힣]/;

/** The ingredient names of a product that have no English in our ingredient list. */
export function untranslated(product: Product, meta: Meta, extra: string[] = []): string[] {
  const out = new Set<string>();
  for (const it of product.items) {
    if (it.d) continue; // the allergen box: named by lib/strings declaredName
    const en = it.m?.some((m) => (m[1] === "root" ? meta.roots : meta.entries)[m[0]]?.[0]);
    if (!en && KOREAN.test(it.r)) out.add(it.r);
  }
  for (const t of extra) if (KOREAN.test(t)) out.add(t);
  return [...out].sort();
}

/** A product's name in English (record lists, the chooser). */
export function EnName({ name, maker }: { name: string; maker: string }) {
  const { english, loading } = useEnglish(name, maker, "", []);
  if (loading) return <span className="inline-block h-3.5 w-32 animate-pulse rounded bg-accent-soft align-middle" />;
  return <>{english?.name || name}</>;
}

/** A maker's name in English. */
export function EnMaker({ maker }: { maker: string }) {
  const { english } = useEnglish("", maker, "", []);
  return <>{english?.maker || maker}</>;
}
