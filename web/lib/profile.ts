"use client";
// The user's profile, kept in this browser only (no accounts).
import { useCallback, useSyncExternalStore } from "react";
import type { Profile } from "./types";

const KEY = "dietProfile.v1";
export const EMPTY_PROFILE: Profile = {
  halal: false, avoidPork: false, avoidAlcohol: false, vegetarian: false, vegan: false, allergens: [],
};

const listeners = new Set<() => void>();
let cached: { raw: string | null; value: Profile } | null = null;
let memory: string | null = null; // used when storage is blocked (private mode)

function read(): Profile {
  let raw = memory;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    // storage blocked: keep this session's in-memory profile
  }
  if (cached && cached.raw === raw) return cached.value;
  let value = EMPTY_PROFILE;
  try {
    if (raw) value = { ...EMPTY_PROFILE, ...JSON.parse(raw) };
  } catch {
    // corrupt entry: start over
  }
  cached = { raw, value };
  return value;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}

/** [profile, setProfile, ready]; `ready` is false during prerendering. */
export function useProfile(): [Profile, (p: Profile) => void, boolean] {
  const profile = useSyncExternalStore(subscribe, read, () => EMPTY_PROFILE);
  const ready = useSyncExternalStore(subscribe, () => true, () => false);
  const save = useCallback((p: Profile) => {
    memory = JSON.stringify(p);
    try {
      localStorage.setItem(KEY, memory);
    } catch {
      // not persisted; `memory` keeps it for this session
    }
    listeners.forEach((l) => l());
  }, []);
  return [profile, save, ready];
}

export const isEmpty = (p: Profile) =>
  !p.halal && !p.avoidPork && !p.avoidAlcohol && !p.vegetarian && !p.vegan && p.allergens.length === 0;
