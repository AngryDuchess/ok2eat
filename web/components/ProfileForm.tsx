"use client";
// The diet and allergy choices: on /profile and in the sheet over a result (ProfileSheet).
import { useProfile } from "@/lib/profile";
import { ALLERGENS, DIETS } from "@/lib/strings";
import type { Profile } from "@/lib/types";

export default function ProfileForm() {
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
      <section className="space-y-3">
        <h2 className="text-lg font-bold text-navy">Diet</h2>
        <div className="grid gap-2">
          {DIETS.map((d) => {
            const on = profile[d.key] || implied(d.key);
            return (
              <label
                key={d.key}
                className={`flex cursor-pointer gap-3 rounded-2xl border-[0.5px] bg-white px-4 py-3 ${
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
                  <span className="block font-bold text-ink">{d.en}</span>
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
                ? "Allergens Korean labels must declare"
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
                    {a.en}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
