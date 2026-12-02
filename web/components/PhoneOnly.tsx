"use client";
// Phones only (M8): on a desktop browser (wide screen and a mouse) the app shows a
// full-screen note instead, in the error-screen style. /review is the reviewer's
// desktop page and stays open.
import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { FullError } from "./ui";
import { Camera } from "./icons";

const DESKTOP = "(min-width: 820px) and (hover: hover) and (pointer: fine)";

function subscribe(cb: () => void) {
  const mq = window.matchMedia(DESKTOP);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

export default function PhoneOnly({ children }: { children: ReactNode }) {
  const desktop = useSyncExternalStore(subscribe, () => window.matchMedia(DESKTOP).matches, () => false);
  const path = usePathname();
  const [copied, setCopied] = useState(false);
  if (!desktop || path.startsWith("/review")) return children;
  const url = typeof window === "undefined" ? "" : window.location.origin;
  return (
    <FullError tone="purple" kicker="Made for phones" title="Please open this website on a phone"
      body={`OK2Eat uses your phone's camera to scan barcodes and ingredient labels in the store. Open ${url} in your phone's browser.`}
      art={<Camera size={38} variant="Bulk" color="#5834cf" aria-hidden="true" />}
      actions={[{
        label: copied ? "Link copied" : "Copy the link",
        onClick: () => navigator.clipboard?.writeText(url).then(() => setCopied(true), () => undefined),
      }]}
      foot="Your profile is saved on each device separately" />
  );
}
