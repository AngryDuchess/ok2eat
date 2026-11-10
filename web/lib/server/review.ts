// What /review does that needs the Python service (pipeline/src/serve.py): the second look
// at a saved read, re-checking a corrected text, and the learned ingredients (learned.db,
// which the service owns because its running ontology must change with it).
import type { LabelResult, ReadCheck } from "../types";
import { callService } from "./label";
import {
  approveScan, autoApprove, editScan, forCheck, pendingText, refreshScan, setCheck,
} from "./scans";

const CHECK_MS = 180_000; // the service's READ_BUDGET is 120 s

/** Runs the second look at pending read `id`, stores it, then approves the read if an earlier
 *  read of its barcode agrees. Never throws: it runs after the shopper's answer has gone. */
export async function checkScan(id: number): Promise<void> {
  try {
    const s = forCheck(id);
    if (!s) return;
    const r = await callService("/check", s, CHECK_MS);
    if (r === "timeout" || !r || !r.ok) {
      const why = r === "timeout" ? "no answer in time" : !r ? "the label checker isn't running" : `HTTP ${r.status}`;
      setCheck(id, { failed: why });
      return;
    }
    setCheck(id, (await r.json()) as ReadCheck);
    autoApprove(id);
  } catch (e) {
    console.error(`checking scan ${id} failed:`, e);
  }
}

async function assess(text: string): Promise<Omit<LabelResult, "reports"> | string> {
  const r = await callService("/assess", { text }, 60_000);
  if (!r) return "the label checker isn't running";
  if (r === "timeout" || !r.ok) return "the label checker didn't answer";
  return (await r.json()) as Omit<LabelResult, "reports">;
}

/** The reviewer's corrected name, maker and text; the text is checked again. "" or an error. */
export async function editRead(id: number, name: string, maker: string, text: string): Promise<string> {
  const a = await assess(text);
  if (typeof a === "string") return a;
  return editScan(id, { name, maker, text, product: a.product, entries: a.entries }) ? "" : "already decided";
}

/** Approves a read with a fresh result for its text: ingredients reviewed since the scan count.
 *  If the service is down, the stored result is used. */
export async function approveRead(id: number): Promise<boolean> {
  const text = pendingText(id);
  if (text === undefined) return false;
  const a = await assess(text);
  if (typeof a !== "string") refreshScan(id, a.product, a.entries);
  return approveScan(id);
}

export interface LearnedRow {
  key: string; raw: string; en: string; kind: string; allergens: string; animal: string; pork: string;
  alcohol: string; vegetarian: string; vegan: string; halal: string; note: string;
  status: "unreviewed" | "unrecognised" | "confirmed" | "rejected"; model: string; created: string;
  reviewed: string | null; seen: number; sources: { title: string; uri: string }[]; findings: string | null;
}

/** learned.db's queue; undefined when the service isn't running. */
export async function learnedQueue(): Promise<{ pending: LearnedRow[]; reviewed: LearnedRow[] } | undefined> {
  const r = await callService("/learned", undefined, 10_000);
  return r && r !== "timeout" && r.ok ? r.json() : undefined;
}

/** The reviewer's decision on a learned ingredient; "" or an error. */
export async function reviewLearned(key: string, action: string, values?: object): Promise<string> {
  const r = await callService("/learned", { key, action, values }, 10_000);
  if (!r) return "the label checker isn't running";
  if (r === "timeout") return "the label checker didn't answer";
  return r.ok ? "" : ((await r.json()) as { error?: string }).error ?? `HTTP ${r.status}`;
}
