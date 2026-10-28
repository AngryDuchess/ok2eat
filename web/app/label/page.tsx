import { Suspense } from "react";
import LabelView from "./LabelView";

export default function LabelPage() {
  return (
    <Suspense fallback={<p className="text-sm text-faint">Loading…</p>}>
      <LabelView />
    </Suspense>
  );
}
