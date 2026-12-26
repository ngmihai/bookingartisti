export type RecentShareItem = {
  reference: string;
  shareToken: string;
  artistName: string;
  createdAt: string;
};

const STORAGE_KEY = "bookingartisti:recent-shares";
const MAX_ITEMS = 5;

export function readRecentShares(): RecentShareItem[] {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecentShareItem =>
        Boolean(item)
        && typeof item === "object"
        && typeof item.reference === "string"
        && typeof item.shareToken === "string"
        && typeof item.artistName === "string"
        && typeof item.createdAt === "string" && Date.now()-Date.parse(item.createdAt)<3600000,
    ).slice(0, MAX_ITEMS);
  } catch {
    return [];
  }
}

export function saveRecentShare(item: RecentShareItem) {
  try {
    const current = readRecentShares().filter((existing) => existing.shareToken !== item.shareToken);
    const next = [item, ...current].slice(0, MAX_ITEMS);
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors (private mode / blocked storage).
  }
}

export function clearRecentShares() {
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}
