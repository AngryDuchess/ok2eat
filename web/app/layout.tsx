import type { Metadata, Viewport } from "next";
import { Inter, Noto_Sans_KR } from "next/font/google";
import PhoneOnly from "@/components/PhoneOnly";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
// Korean glyphs: too many to preload, fetched as the page uses them
const notoKr = Noto_Sans_KR({ weight: ["400", "700"], variable: "--font-noto-kr", preload: false });

export const metadata: Metadata = {
  title: "OK2Eat",
  description: "Check Korean food labels against your dietary restrictions.",
};

export const viewport: Viewport = { themeColor: "#fafafa" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`h-full antialiased ${inter.variable} ${notoKr.variable}`}>
      <body className="flex min-h-full flex-col">
        <main className="w-full flex-1"><PhoneOnly>{children}</PhoneOnly></main>
      </body>
    </html>
  );
}
