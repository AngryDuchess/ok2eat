"use client";
// The profile as a sheet over a result: the shopper sets it up and the verdict updates
// in place, without leaving the page (so a label scan isn't lost).
import { useEffect } from "react";
import ProfileForm from "./ProfileForm";
import { primary } from "./ui";

export default function ProfileSheet({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", esc);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50" role="dialog" aria-modal="true"
      aria-label="Your profile" onClick={onClose}>
      <div className="flex max-h-[88dvh] w-full max-w-md flex-col rounded-t-[27px] bg-page"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-center pt-2.5"><span className="h-1 w-10 rounded-full bg-line" /></div>
        <div className="px-4 pb-2 pt-3">
          <h2 className="text-[22px] font-semibold text-navy">What should we check for?</h2>
          <p className="text-xs text-muted">The result updates as you choose. Saved on this device only.</p>
        </div>
        <div className="flex-1 overflow-y-auto px-4 pb-4 pt-2"><ProfileForm /></div>
        <div className="border-t-[0.5px] border-line px-4 pb-6 pt-3">
          <button type="button" onClick={onClose} className={primary}>Show my result</button>
        </div>
      </div>
    </div>
  );
}
