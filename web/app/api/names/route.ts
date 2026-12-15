import { callService } from "@/lib/server/label";
import { allowed } from "@/lib/server/limit";

// English for the results page (pipeline/src/names.py): the product's name, maker and
// category and the ingredient names our list doesn't know. Cached by the service in
// data/names.db, so the model is asked once per name. Display only.
const MAX_LEN = 80;
const MAX_TERMS = 60;

/** POST {name, maker, category, terms[]} → {name, maker, category, terms: {ko: en}};
 *  503 when the service isn't running, 502 when the model failed. */
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "expected JSON" }, { status: 400 });
  }
  const text = (v: unknown) => (typeof v === "string" ? v.slice(0, MAX_LEN) : "");
  const terms = Array.isArray(body.terms)
    ? body.terms.filter((t): t is string => typeof t === "string").map(text).slice(0, MAX_TERMS) : [];
  if (!allowed(request, "names")) return Response.json({ error: "model" }, { status: 502 }); // the Korean stays
  const r = await callService("/names", {
    name: text(body.name), maker: text(body.maker), category: text(body.category), terms,
  }, 30_000);
  if (!r) return Response.json({ error: "service" }, { status: 503 });
  if (r === "timeout" || !r.ok) return Response.json({ error: "model" }, { status: 502 });
  return Response.json(await r.json());
}
