import { lookupBarcode } from "@/lib/server/db";

export async function GET(request: Request) {
  const code = new URL(request.url).searchParams.get("code") ?? "";
  return Response.json(lookupBarcode(code));
}
