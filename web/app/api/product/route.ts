import { getProduct } from "@/lib/server/db";

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  const product = getProduct(id);
  return product ? Response.json(product) : Response.json({ error: "not found" }, { status: 404 });
}
