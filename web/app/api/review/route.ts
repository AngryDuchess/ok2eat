import { getProduct } from "@/lib/server/db";
import { reviewLink, reviewQueue, type LinkRow } from "@/lib/server/links";

// The reviewer's page. With REVIEW_TOKEN set (web/.env.local) it needs that token in
// the x-review-token header; without it, only requests to localhost are allowed, so a
// phone on the LAN can scan but can't review.
function allowed(request: Request): boolean {
  const token = process.env.REVIEW_TOKEN;
  if (token) return request.headers.get("x-review-token") === token;
  const host = (request.headers.get("host") ?? "").replace(/:\d+$/, "");
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

const withProduct = (l: LinkRow) => {
  const p = getProduct(l.product_id);
  return { ...l, name: p?.name ?? "", maker: p?.maker ?? "", reportNo: p?.reportNo ?? "" };
};

export async function GET(request: Request) {
  if (!allowed(request)) return Response.json({ error: "forbidden" }, { status: 403 });
  const q = reviewQueue();
  return Response.json({ pending: q.pending.map(withProduct), reviewed: q.reviewed.map(withProduct), misses: q.misses });
}

export async function POST(request: Request) {
  if (!allowed(request)) return Response.json({ error: "forbidden" }, { status: 403 });
  const body = await request.json().catch(() => null) as
    { code?: unknown; productId?: unknown; action?: unknown } | null;
  const status = body?.action === "confirm" ? "confirmed" : body?.action === "reject" ? "rejected" : null;
  if (!status || typeof body?.code !== "string" || typeof body?.productId !== "string") {
    return Response.json({ error: "invalid" }, { status: 400 });
  }
  return Response.json({ ok: reviewLink(body.code, body.productId, status) });
}
