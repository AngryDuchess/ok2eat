import { getProduct, searchAll } from "@/lib/server/db";
import { reviewLink, reviewQueue, type LinkRow } from "@/lib/server/links";
import { approveRead, checkScan, editRead, learnedQueue, reviewLearned } from "@/lib/server/review";
import { reviewer } from "@/lib/server/reviewer";
import { rejectScan, scanQueue, type ScanView } from "@/lib/server/scans";

// The reviewer's page (lib/server/reviewer.ts says who may use it): label scans of
// products we don't have, the ingredients the model described, and barcode links from
// the former miss flow.
export const maxDuration = 180; // "check again" waits for the model

const withProduct = (l: LinkRow) => {
  const p = getProduct(l.product_id);
  return { ...l, name: p?.name ?? "", maker: p?.maker ?? "", reportNo: p?.reportNo ?? "" };
};

/** A read that didn't reach a record: the products in our data with a name like it, maybe the same one. */
const withSuggestions = (s: ScanView) => ({
  ...s,
  suggestions: !s.record_id && s.name ? searchAll(s.name, s.barcode).slice(0, 3) : [],
});

export async function GET(request: Request) {
  if (!reviewer(request)) return Response.json({ error: "forbidden" }, { status: 403 });
  const q = reviewQueue();
  const scans = scanQueue();
  return Response.json({
    scans: { pending: scans.pending.map(withSuggestions), reviewed: scans.reviewed },
    ingredients: (await learnedQueue()) ?? null,
    links: { pending: q.pending.map(withProduct), reviewed: q.reviewed.map(withProduct) },
  });
}

type Body = {
  scan?: unknown; scans?: unknown; ingredient?: unknown; values?: unknown;
  name?: unknown; maker?: unknown; text?: unknown; code?: unknown; productId?: unknown; action?: unknown;
};
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** {scan, action: approve | reject | check | edit (+ name, maker, text)} · {scans: [ids], action: approve}
 *  · {ingredient, action: confirm | reject, values?} · {code, productId, action: confirm | reject} → {ok, error?} */
export async function POST(request: Request) {
  if (!reviewer(request)) return Response.json({ error: "forbidden" }, { status: 403 });
  const body = await request.json().catch(() => null) as Body | null;
  if (!body) return Response.json({ error: "invalid" }, { status: 400 });
  const done = (error: string) => Response.json(error ? { ok: false, error } : { ok: true });

  if (Array.isArray(body.scans) && body.action === "approve") {
    const ids = body.scans.filter(Number.isInteger) as number[];
    let n = 0;
    for (const id of ids) if (await approveRead(id)) n++;
    return Response.json({ ok: true, approved: n });
  }
  if (Number.isInteger(body.scan)) {
    const id = body.scan as number;
    switch (body.action) {
      case "approve": return done(await approveRead(id) ? "" : "already decided");
      case "reject": return done(rejectScan(id) ? "" : "already decided");
      case "check": await checkScan(id); return done("");
      case "edit": {
        const text = str(body.text);
        if (!text) return Response.json({ error: "text is empty" }, { status: 400 });
        return done(await editRead(id, str(body.name), str(body.maker), text.slice(0, 20_000)));
      }
    }
    return Response.json({ error: "invalid" }, { status: 400 });
  }
  if (typeof body.ingredient === "string") {
    const values = body.values && typeof body.values === "object" ? body.values : undefined;
    return done(await reviewLearned(body.ingredient, String(body.action), values));
  }
  const status = body.action === "confirm" ? "confirmed" : body.action === "reject" ? "rejected" : null;
  if (!status || typeof body.code !== "string" || typeof body.productId !== "string") {
    return Response.json({ error: "invalid" }, { status: 400 });
  }
  return Response.json({ ok: reviewLink(body.code, body.productId, status) });
}
