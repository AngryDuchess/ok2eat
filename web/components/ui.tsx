"use client";
// Building blocks of the Figma design (M7): the phone-width screen, back link, title,
// the Barcode/Ingredients toggle, buttons, the modal card and the full-screen error.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { isEmpty, useProfile } from "@/lib/profile";
import { profileSummary } from "@/lib/strings";
import { ArrowLeft2, Barcode, Camera, Close, Lock } from "./icons";

export const icon = (name: string) => `/figma/${name}.svg`;

export function Screen({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return <div className={`mx-auto w-full ${wide ? "max-w-3xl" : "max-w-md"} px-4 pb-10`}>{children}</div>;
}

/** "‹ Back": a link when there is a fixed place to go, else the browser's back. */
export function Back({ href, onClick, label = "Back" }: { href?: string; onClick?: () => void; label?: string }) {
  const router = useRouter();
  const body = (
    <>
      <ArrowLeft2 size={18} color="#3e3638" aria-hidden="true" />
      <span className="text-sm text-ink">{label}</span>
    </>
  );
  const cls = "flex h-10 items-center gap-1.5";
  return (
    <nav className="flex h-[60px] items-center">
      {href ? <Link href={href} className={cls}>{body}</Link> : (
        <button type="button" onClick={onClick ?? (() => router.back())} className={cls}>{body}</button>
      )}
    </nav>
  );
}

export function Title({ title, sub }: { title: string; sub?: ReactNode }) {
  return (
    <header className="space-y-2.5 pt-3">
      <h1 className="text-[32px] font-semibold leading-[39px] text-navy">{title}</h1>
      {sub && <p className="text-[13px] leading-[19px] text-[#655f67]">{sub}</p>}
    </header>
  );
}

/** The two ways to check a product. */
export function ModeToggle({ mode }: { mode: "barcode" | "ingredients" }) {
  const tab = (on: boolean) => `flex flex-1 items-center justify-center gap-2 rounded-3xl text-sm ${
    on ? "border-[0.5px] border-line bg-white font-semibold text-accent shadow-[0_2px_4px_rgba(161,161,161,0.2)]"
      : "font-medium text-[#8c8789]"}`;
  return (
    <nav className="flex h-12 rounded-3xl border-[0.5px] border-line bg-toggle p-0.5" aria-label="How to check">
      <Link href="/?scan=1" className={tab(mode === "barcode")} aria-current={mode === "barcode" ? "page" : undefined}>
        <Barcode size={18} />
        Barcode
      </Link>
      <Link href="/label" className={tab(mode === "ingredients")}
        aria-current={mode === "ingredients" ? "page" : undefined}>
        <Camera size={18} variant="Bulk" aria-hidden="true" />
        Ingredients
      </Link>
    </nav>
  );
}

export const primary =
  "flex h-12 w-full items-center justify-center gap-2 rounded-[30px] border-[0.5px] border-accent-line bg-accent " +
  "px-4 text-sm font-medium text-white shadow-[0_4px_9px_rgba(88,52,207,0.19)] disabled:opacity-50";
export const secondary =
  "flex h-12 w-full items-center justify-center gap-2 rounded-[30px] border-[0.5px] border-line bg-white px-4 " +
  "text-sm font-medium text-accent disabled:opacity-50";

/** "Checking for: Halal  Milk allergy" with a way to change them, or a prompt to set them.
 *  `onEdit`: open the profile sheet in place (a result) instead of going to /profile. */
export function Preferences({ onEdit }: { onEdit?: () => void }) {
  const [profile, , ready] = useProfile();
  if (!ready) return <div className="h-6" />;
  const edit = (cls: string, children: ReactNode) => onEdit
    ? <button type="button" onClick={onEdit} className={cls}>{children}</button>
    : <Link href="/profile" className={cls}>{children}</Link>;
  if (isEmpty(profile)) {
    return edit("block w-full rounded-2xl bg-accent-soft px-4 py-3 text-left text-sm text-accent", <>
      <span className="font-semibold">Set up your profile first</span>: choose halal, vegetarian, allergies and
      more, and every product is checked against them.
    </>);
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs text-muted">Checking for:</span>
      {profileSummary(profile).map((s) => (
        <span key={s} className="rounded-2xl bg-accent-soft px-2 py-1 text-[11px] font-semibold text-accent">{s}</span>
      ))}
      {edit("text-[11px] text-muted underline", "Edit")}
    </div>
  );
}

/** "Show" / "Hide" for a <details className="group"> summary. */
export function ShowHide({ show = "Show", className = "text-xs text-accent" }: { show?: string; className?: string }) {
  return (
    <span className={className}>
      <span className="group-open:hidden">{show}</span>
      <span className="hidden group-open:inline">Hide</span>
    </span>
  );
}

/** The error card over a dimmed screen (error/not-in-our-database, label-not-visible, connection). */
export function Modal({ art, kicker, kickerTone, title, body, children, foot, onClose }: {
  art: ReactNode; kicker: string; kickerTone: string; title: string; body: string; children: ReactNode;
  foot?: string; onClose: () => void;
}) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-6" role="dialog" aria-modal="true"
      aria-label={title}>
      <div className="relative w-full max-w-[354px] rounded-[27px] border-[0.6px] border-white/70 bg-[#fbfaf5] px-[22px] pb-[19px] pt-[29px] shadow-[0_28px_32px_rgba(17,47,38,0.28)]">
        <button type="button" onClick={onClose} aria-label="Close"
          className="absolute right-4 top-3.5 grid size-9 place-items-center rounded-xl border-[0.6px] border-[#e5e7e1] bg-white">
          <Close size={19} color="#647a72" />
        </button>
        <div className="flex justify-center">{art}</div>
        <p className={`pt-[22px] text-center text-[9px] font-extrabold uppercase tracking-[1.08px] ${kickerTone}`}>{kicker}</p>
        <h2 className="px-5 pt-1.5 text-center text-[22px] leading-[26.4px] tracking-[-0.55px] text-[#173b30]">{title}</h2>
        <p className="pt-[9px] text-center text-xs leading-[18.6px] text-[#74847e]">{body}</p>
        <div className="grid gap-[9px] pt-5">{children}</div>
        {foot && <Foot text={foot} />}
      </div>
    </div>
  );
}

/** Tile with an icon and a small red ✕ badge (label-is-hard-to-read, connection modals). */
export function ErrorArt({ art, bg }: { art: ReactNode; bg: string }) {
  return (
    <div className="relative mt-[3px] size-[79px] -rotate-3 rounded-[25px]" style={{ background: bg }}>
      <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">{art}</span>
      <span className="absolute left-[60px] top-[58px] grid size-[27px] place-items-center rounded-full border-[3.6px] border-[#fbfaf5] bg-[#bf6658]">
        <Close size={13} color="#fff" />
      </span>
    </div>
  );
}

function Foot({ text, light = false }: { text: string; light?: boolean }) {
  return (
    <p className={`flex items-center justify-center gap-1.5 pt-3.5 text-[9px] ${light ? "text-[rgba(220,235,228,0.52)]" : "text-[#8b9994]"}`}>
      <Lock size={13} color={light ? "rgba(220,235,228,0.52)" : "#8b9994"} aria-hidden="true" />
      {text}
    </p>
  );
}

/** Full-screen errors: something-went-wrong (dark) and camera-not-detected (purple). */
export function FullError({ tone, kicker, title, body, art, actions, foot }: {
  tone: "dark" | "purple"; kicker: string; title: string; body: string; art: ReactNode;
  actions: { label: string; icon?: ReactNode; onClick?: () => void; href?: string }[]; foot: string;
}) {
  const bg = tone === "dark"
    ? "radial-gradient(circle at 50% 36%, rgba(210,123,96,0.25), transparent 32%), linear-gradient(134deg, #3d312b 8%, #28262c 68%)"
    : "radial-gradient(circle at 50% 30%, rgba(190,231,214,0.18), transparent 30%), linear-gradient(170deg, #6a3be0 0%, #3a1c78 55%, #24133f 100%)";
  const tile = tone === "dark" ? "#f6d9d2" : "#e9f6f0";
  const first = tone === "dark" ? "bg-[#f9e6e0] text-[#673d35]" : "bg-[#eef8f3] text-[#2b2059]";
  return (
    <div className="fixed inset-0 z-50 flex flex-col text-center" style={{ background: bg }} role="alertdialog" aria-label={title}>
      <div className="flex flex-1 flex-col items-center px-7 pt-[70px]">
        <p className={`text-[9px] font-extrabold uppercase tracking-[1.26px] ${tone === "dark" ? "text-[#e9aa98]" : "text-[#bfe7d6]"}`}>
          {kicker}
        </p>
        <div className="relative mt-6 size-[88px]">
          <div className="grid size-full -rotate-[4deg] place-items-center rounded-[27px] shadow-[0_20px_19px_rgba(4,19,14,0.25)]"
            style={{ background: tile }}>
            {art}
          </div>
          <span className="absolute -bottom-1 -right-2 grid size-[31px] place-items-center rounded-full border-[3.5px] border-[#39302b] bg-[#cf745f]">
            <Close size={16} color="#fff" />
          </span>
        </div>
        <h1 className="mt-12 text-[30px] leading-[33.6px] tracking-[-1.2px] text-white">{title}</h1>
        <p className="mt-3 max-w-[325px] text-xs leading-[19.2px] text-[rgba(229,240,235,0.7)]">{body}</p>
      </div>
      <div className="mx-auto grid w-full max-w-md gap-[9px] px-6 pb-7">
        {actions.map((a, i) => {
          const cls = `flex min-h-[47px] items-center justify-center gap-2 rounded-[15px] text-sm font-bold ${
            i === 0 ? `${first} shadow-[0_12px_12px_rgba(3,18,13,0.18)]`
              : "border-[0.6px] border-white/20 bg-white/5 text-xs text-[#e6f0ec]"}`;
          const inner = <>{a.icon}{a.label}</>;
          return a.href
            ? <Link key={a.label} href={a.href} className={cls}>{inner}</Link>
            : <button key={a.label} type="button" onClick={a.onClick} className={cls}>{inner}</button>;
        })}
        <Foot text={foot} light />
      </div>
    </div>
  );
}

/** Loading screen between the shutter and the result (the Figma frame is empty: kept plain). */
export function Busy({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 text-center" role="status">
      <div className="size-12 animate-spin rounded-full border-4 border-accent-soft border-t-accent" />
      <p className="text-base font-semibold text-navy">{title}</p>
      {sub && <p className="max-w-xs text-xs text-muted">{sub}</p>}
    </div>
  );
}
