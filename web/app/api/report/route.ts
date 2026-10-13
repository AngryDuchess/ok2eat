import { lookupReport } from "@/lib/server/db";

/** Products with the 품목(제조)보고번호 typed from a package. */
export async function GET(request: Request) {
  const no = new URL(request.url).searchParams.get("no") ?? "";
  return Response.json(lookupReport(no.slice(0, 40)));
}
