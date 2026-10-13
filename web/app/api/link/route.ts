import { canonicalBarcode, validBarcode } from "@/lib/barcode";
import { getProduct } from "@/lib/server/db";
import { addLink, type LinkMethod } from "@/lib/server/links";

const METHODS: LinkMethod[] = ["report_no", "pick"];

/** The shopper says barcode `code` is product `productId`. Stored as unconfirmed until
 *  reviewed; only the barcode, the product and how it was matched are kept. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as
    { code?: unknown; productId?: unknown; method?: unknown } | null;
  const code = typeof body?.code === "string" ? body.code.replace(/\D/g, "") : "";
  const productId = typeof body?.productId === "string" ? body.productId : "";
  const method = METHODS.find((m) => m === body?.method);
  if (!validBarcode(code) || !method || !getProduct(productId)) {
    return Response.json({ error: "invalid link" }, { status: 400 });
  }
  return Response.json({ status: addLink(canonicalBarcode(code), productId, method) });
}
