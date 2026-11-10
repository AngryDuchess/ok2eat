import { getProduct } from "@/lib/server/db";
import { reviewLink, reviewQueue, type LinkRow } from "@/lib/server/links";
import { reviewer } from "@/lib/server/reviewer";
import { approveScan, rejectScan, scanQueue } from "@/lib/server/scans";

// The reviewer's page (lib/server/reviewer.ts says who may use it): label scans of
// products we don't have, and barcode links from the former miss flow.

const withProduct = (l: LinkRow) => {
  const p = getProduct(l.product_id);
  return { ...l, name: p?.name ?? "", maker: p?.maker ?? "", reportNo: p?.reportNo ?? "" };
};

export async function GET(request: Request) {
  if (!reviewer(request)) return Response.json({ error: "forbidden" }, { status: 403 });
  const q = reviewQueue();
  return Response.json({
    scans: scanQueue(),
    links: { pending: q.pending.map(withProduct), reviewed: q.reviewed.map(withProduct) },
  });
}

/** {scan: id, action: "approve" | "reject"}, or {code, productId, action: "confirm" | "reject"} for a link */
export async function POST(request: Request) {
  if (!reviewer(request)) return Response.json({ error: "forbidden" }, { status: 403 });
  const body = await request.json().catch(() => null) as
    { scan?: unknown; code?: unknown; productId?: unknown; action?: unknown } | null;
  if (Number.isInteger(body?.scan)) {
    const id = body!.scan as number;
    if (body!.action === "approve") return Response.json({ ok: approveScan(id) });
    if (body!.action === "reject") return Response.json({ ok: rejectScan(id) });
    return Response.json({ error: "invalid" }, { status: 400 });
  }
  const status = body?.action === "confirm" ? "confirmed" : body?.action === "reject" ? "rejected" : null;
  if (!status || typeof body?.code !== "string" || typeof body?.productId !== "string") {
    return Response.json({ error: "invalid" }, { status: 400 });
  }
  return Response.json({ ok: reviewLink(body.code, body.productId, status) });
}
