import { canonicalBarcode, validBarcode } from "@/lib/barcode";
import { lookupBarcode } from "@/lib/server/db";
import { logMiss } from "@/lib/server/links";

export async function GET(request: Request) {
  const code = new URL(request.url).searchParams.get("code") ?? "";
  const products = lookupBarcode(code);
  // remember codes we couldn't answer, for the review page (only real barcodes)
  if (!products.length && validBarcode(code.replace(/\D/g, ""))) logMiss(canonicalBarcode(code));
  return Response.json(products);
}
