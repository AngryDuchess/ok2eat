"use client";
import Link from "next/link";
import { isEmpty, useProfile } from "@/lib/profile";
import { profileSummary } from "@/lib/strings";

/** The active profile as chips, or a prompt to set one. */
export default function ProfileBar() {
  const [profile, , ready] = useProfile();
  if (!ready) return <div className="h-10" />;
  if (isEmpty(profile)) {
    return (
      <Link
        href="/profile"
        className="block rounded-lg border border-accent bg-card px-4 py-3 text-sm text-accent hover:bg-white"
      >
        <span className="font-semibold">Set up your profile first</span>: choose halal, vegetarian, allergies and
        more, and every product is checked against them.
      </Link>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted">Checking for</span>
      {profileSummary(profile).map((s) => (
        <span key={s} className="rounded-full border border-line bg-card px-2.5 py-0.5 text-ink">{s}</span>
      ))}
      <Link href="/profile" className="text-accent hover:underline">Edit</Link>
    </div>
  );
}
