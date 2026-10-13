import { makerHint, searchAll } from "@/lib/server/db";

/** For a barcode we don't know: ?hint=<code> gives the company its prefix points to;
 *  ?q=[&code=] searches every report record, optionally only that company's makers. */
export async function GET(request: Request) {
  const p = new URL(request.url).searchParams;
  const hint = p.get("hint");
  if (hint !== null) return Response.json(makerHint(hint));
  return Response.json(searchAll((p.get("q") ?? "").slice(0, 50), (p.get("code") ?? "").slice(0, 20)));
}
