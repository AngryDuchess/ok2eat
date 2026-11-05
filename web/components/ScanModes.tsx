import Link from "next/link";

/** The two equal ways to check a product: scan its barcode, or read its ingredient label. */
export default function ScanModes({ mode }: { mode: "barcode" | "ingredients" }) {
  const tab = (active: boolean) =>
    `flex-1 rounded-md px-3 py-2 text-center text-sm font-semibold ${
      active ? "bg-white text-navy shadow-sm" : "text-muted hover:text-ink"}`;
  return (
    <nav className="flex gap-1 rounded-lg bg-card p-1" aria-label="How to check">
      <Link href="/?scan=1" className={tab(mode === "barcode")} aria-current={mode === "barcode" ? "page" : undefined}>
        Barcode <span className="font-normal">바코드</span>
      </Link>
      <Link href="/label" className={tab(mode === "ingredients")}
        aria-current={mode === "ingredients" ? "page" : undefined}>
        Ingredients <span className="font-normal">원재료</span>
      </Link>
    </nav>
  );
}
