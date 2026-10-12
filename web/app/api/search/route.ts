import { search } from "@/lib/server/db";

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q") ?? "";
  return Response.json(q.trim().length > 0 ? search(q.slice(0, 50)) : []);
}
