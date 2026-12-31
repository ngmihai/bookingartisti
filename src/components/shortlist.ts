"use client";

import { useSyncExternalStore } from "react";

export type ShortlistItem = { slug: string; displayName: string };

const STORAGE_KEY = "ba_shortlist_v1";
const MAX_ITEMS = 10;
const EMPTY: ShortlistItem[] = [];

const listeners = new Set<() => void>();
let memoryFallback: ShortlistItem[] | null = null;
let cachedRaw: string | null = null;
let cachedList: ShortlistItem[] = EMPTY;

function notify() {
  for (const listener of listeners) listener();
}

function parseRaw(raw: string | null): ShortlistItem[] {
  if (!raw) return EMPTY;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return EMPTY;
    return parsed
      .filter(
        (item): item is ShortlistItem =>
          Boolean(item) &&
          typeof item.slug === "string" &&
          /^[a-z0-9-]+$/.test(item.slug) &&
          typeof item.displayName === "string" &&
          item.displayName.length > 0,
      )
      .slice(0, MAX_ITEMS);
  } catch {
    return EMPTY;
  }
}

function readSnapshot(): ShortlistItem[] {
  if (memoryFallback) return memoryFallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedList;
    cachedRaw = raw;
    cachedList = parseRaw(raw);
    return cachedList;
  } catch {
    memoryFallback = EMPTY;
    return EMPTY;
  }
}

function writeSnapshot(next: ShortlistItem[]) {
  const clean = next.slice(0, MAX_ITEMS);
  try {
    const raw = JSON.stringify(clean);
    window.localStorage.setItem(STORAGE_KEY, raw);
    cachedRaw = raw;
    cachedList = clean;
    memoryFallback = null;
  } catch {
    memoryFallback = clean;
  }
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  function onStorage(event: StorageEvent) {
    if (event.key === STORAGE_KEY) {
      cachedRaw = null;
      listener();
    }
  }
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useShortlist(): ShortlistItem[] {
  return useSyncExternalStore(subscribe, readSnapshot, () => EMPTY);
}

export function toggleShortlist(item: ShortlistItem) {
  const current = readSnapshot();
  const exists = current.some((entry) => entry.slug === item.slug);
  if (exists) {
    writeSnapshot(current.filter((entry) => entry.slug !== item.slug));
    return false;
  }
  if (current.length >= MAX_ITEMS) return true;
  writeSnapshot([...current, { slug: item.slug, displayName: item.displayName }]);
  return true;
}

export function clearShortlist() {
  writeSnapshot([]);
}
