import { reviewer } from "@/lib/server/reviewer";
import { scanPhoto } from "@/lib/server/scans";

/** ?scan=<id>&n=<photo index>[&token=] → the shopper's label photo, for the reviewer only. */
export async function GET(request: Request) {
  if (!reviewer(request)) return new Response("forbidden", { status: 403 });
  const p = new URL(request.url).searchParams;
  const photo = scanPhoto(Number(p.get("scan")), Number(p.get("n")));
  if (!photo) return new Response("not found", { status: 404 });
  return new Response(new Uint8Array(photo), {
    headers: { "content-type": "image/jpeg", "cache-control": "private, no-store" },
  });
}
