import { Suspense } from "react";
import ProductView from "./ProductView";

// One static page; the product id comes from ?id= and is read client-side
// (14,142 products would otherwise mean 14,142 prerendered pages).
export default function ProductPage() {
  return (
    <Suspense fallback={<p className="text-sm text-faint">Loading…</p>}>
      <ProductView />
    </Suspense>
  );
}
