"use client";
// Icons (M8 clean-up). Library icons come from Iconsax (iconsax-reactjs, MIT), the set the
// Figma design uses; they take `size` and `color` (default: the text colour). The few glyphs
// Iconsax doesn't have are single SVGs in public/figma-exports drawn in the text colour through a CSS
// mask, so one file serves every colour. Illustrations (frames, corners, shutter) stay images.
import type { CSSProperties } from "react";
import { Add } from "iconsax-reactjs";

export { ArrowLeft2, Camera, Flash, Gallery, Heart, Lock, Refresh, SearchNormal1, TickCircle, Translate, Wifi } from "iconsax-reactjs";

export function figmaAsset(name: string) {
  return `/figma-exports/${name}.svg`;
}

/** ×: Iconsax's plus, turned. */
export function Close({ size = 19, color = "currentColor", className = "" }: { size?: number; color?: string; className?: string }) {
  return <Add size={size} color={color} className={`rotate-45 ${className}`} aria-hidden="true" />;
}

/** A one-colour glyph in the current text colour. */
function Glyph({ name, width, height, className = "" }: { name: string; width: number; height: number; className?: string }) {
  const mask = `url(${figmaAsset(name)}) center / contain no-repeat`;
  const style: CSSProperties = { width, height, mask, WebkitMask: mask };
  return <span aria-hidden="true" className={`inline-block shrink-0 bg-current ${className}`} style={style} />;
}

type GlyphProps = { size?: number; className?: string };
/** The barcode with a scan line (Figma's own drawing). */
export const Barcode = ({ size = 18, className }: GlyphProps) =>
  <Glyph name="barcode" width={size} height={Math.round(size * 0.76)} className={className} />;
export const Sparkles = ({ size = 17, className }: GlyphProps) =>
  <Glyph name="sparkles" width={size} height={size} className={className} />;
export const ScanLine = ({ size = 19, className }: GlyphProps) =>
  <Glyph name="scan-line" width={size} height={size} className={className} />;
export const ScanText = ({ size = 18, className }: GlyphProps) =>
  <Glyph name="scan-text" width={size} height={size} className={className} />;
