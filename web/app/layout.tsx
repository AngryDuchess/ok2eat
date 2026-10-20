import type { Metadata } from "next";
import Link from "next/link";
import { APP } from "@/lib/strings";
import "./globals.css";

export const metadata: Metadata = {
  title: `${APP.ko} · ${APP.en}`,
  description: "Check Korean food labels against your dietary restrictions.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        <header className="border-b border-line">
          <nav className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
            <Link href="/" className="leading-tight">
              <span className="block text-lg font-bold text-navy">{APP.ko}</span>
              <span className="block text-xs text-muted">{APP.en}</span>
            </Link>
            <div className="flex gap-4 text-sm font-semibold">
              <Link href="/" className="text-ink hover:text-accent">Search</Link>
              <Link href="/label" className="text-ink hover:text-accent">Label</Link>
              <Link href="/profile" className="text-ink hover:text-accent">My profile</Link>
            </div>
          </nav>
        </header>
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6">{children}</main>
        <footer className="border-t border-line">
          <p className="mx-auto max-w-3xl px-4 py-3 text-xs text-faint">
            Checks the ingredient list against your profile. It never certifies a product as halal,
            vegan or allergen-free. Data: MFDS 식품(첨가물)품목제조보고(원재료).
          </p>
        </footer>
      </body>
    </html>
  );
}
