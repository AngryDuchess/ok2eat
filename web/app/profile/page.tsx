"use client";
import Link from "next/link";
import { EMPTY_PROFILE, useProfile } from "@/lib/profile";
import { ALLERGENS, DIETS } from "@/lib/strings";
import type { Profile } from "@/lib/types";

export default function ProfilePage() {
  const [profile, setProfile, ready] = useProfile();
  if (!ready) return null;

  const set = (patch: Partial<Profile>) => setProfile({ ...profile, ...patch });
  const toggleAllergen = (key: string) =>
    set({
      allergens: profile.allergens.includes(key)
        ? profile.allergens.filter((a) => a !== key)
        : [...profile.allergens, key],
    });
  // halal includes pork avoidance and vegan includes vegetarian: shown ticked, not editable
  const implied = (key: string) =>
    (key === "avoidPork" && profile.halal) || (key === "vegetarian" && profile.vegan);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-navy">My profile</h1>
        <p className="text-sm text-muted">Saved on this device only. Change it any time.</p>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-navy">Diet</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {DIETS.map((d) => {
            const on = profile[d.key] || implied(d.key);
            return (
              <label
                key={d.key}
                className={`flex cursor-pointer gap-3 rounded-lg border px-4 py-3 ${
                  on ? "border-accent bg-card" : "border-line"} ${implied(d.key) ? "opacity-70" : ""}`}
              >
                <input
                  type="checkbox"
                  checked={on}
                  disabled={implied(d.key)}
                  onChange={(e) => set({ [d.key]: e.target.checked })}
                  className="mt-1 accent-accent"
                />
                <span>
                  <span className="block font-bold text-ink">{d.ko} <span className="font-normal text-muted">{d.en}</span></span>
                  <span className="block text-xs text-muted">
                    {implied(d.key) ? `Included by ${d.key === "avoidPork" ? "halal" : "vegan"}.` : d.hint}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-navy">Allergies</h2>
        {[true, false].map((mandatory) => (
          <div key={String(mandatory)} className="space-y-2">
            <p className="text-xs text-muted">
              {mandatory
                ? "Allergens Korean labels must declare (식품 등의 표시기준)"
                : "Not mandatory on Korean labels: checked only when the ingredient is listed by name"}
            </p>
            <div className="flex flex-wrap gap-2">
              {ALLERGENS.filter((a) => a.mandatory === mandatory).map((a) => {
                const on = profile.allergens.includes(a.key);
                return (
                  <button
                    key={a.key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleAllergen(a.key)}
                    className={`rounded-full border px-3 py-1 text-sm ${
                      on ? "border-accent bg-accent text-white" : "border-line text-ink hover:border-accent"}`}
                  >
                    <span className="font-bold">{a.ko}</span> <span className={on ? "text-white/80" : "text-muted"}>{a.en}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </section>

      <div className="flex items-center gap-4">
        <Link href="/" className="rounded-lg bg-accent px-5 py-2.5 font-semibold text-white hover:bg-navy">
          Done: search products
        </Link>
        <button type="button" onClick={() => setProfile(EMPTY_PROFILE)} className="text-sm text-muted hover:text-avoid">
          Clear profile
        </button>
      </div>
    </div>
  );
}
