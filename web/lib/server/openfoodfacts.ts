// Open Food Facts (world.openfoodfacts.org): a name and brand for a barcode our Korean
// tables don't have, imports especially (로투스 비스코프). Best effort: a miss, an error
// or no answer within TIMEOUT_MS gives undefined and never holds up the result.
const TIMEOUT_MS = 3000;
// OFF asks API users to identify themselves
const USER_AGENT = "FoodScanner/0.1 (university project; label scans)";

export async function openFoodFacts(code: string): Promise<{ name: string; brand: string } | undefined> {
  try {
    const r = await fetch(
      `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,brands`,
      { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    if (!r.ok) return undefined;
    const d = (await r.json()) as { status?: number; product?: { product_name?: string; brands?: string } };
    if (d.status !== 1 || !d.product) return undefined;
    const name = d.product.product_name?.trim() ?? "";
    const brand = d.product.brands?.split(",")[0]?.trim() ?? "";
    return name || brand ? { name, brand } : undefined;
  } catch {
    return undefined;
  }
}
