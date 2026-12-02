"use client";
import Link from "next/link";
import ProfileForm from "@/components/ProfileForm";
import { EMPTY_PROFILE, useProfile } from "@/lib/profile";

export default function ProfilePage() {
  const [, setProfile, ready] = useProfile();
  if (!ready) return null;
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-[32px] font-semibold leading-[39px] text-navy">My profile</h1>
        <p className="text-sm text-muted">Saved on this device only. Change it any time.</p>
      </div>
      <ProfileForm />
      <div className="flex items-center gap-4">
        <Link href="/" className="rounded-[30px] bg-accent px-6 py-2.5 text-sm font-medium text-white shadow-[0_4px_9px_rgba(88,52,207,0.19)]">
          Done
        </Link>
        <button type="button" onClick={() => setProfile(EMPTY_PROFILE)} className="text-sm text-muted hover:text-avoid">
          Clear profile
        </button>
      </div>
    </div>
  );
}
