/**
 * `favorites.ts — page favouriting.
 *
 * A favourite is a slug the reader has starred for quick access.
 * Mirrors `pin.ts`: localStorage is the right tool for a small,
 * synchronous, infrequently-updated string list — IndexedDB would
 * be overkill, and the list must survive offline (it is client
 * state, never synced to the server).
 */

export const FAVORITES_STORAGE_KEY = 'vesperiki-favorite-slugs';

/**
 * Read the favourite list from localStorage. Returns `[]` when the
 * value is missing or corrupt — favouriting must never break the page.
 */
export function readFavoriteSlugs(): string[] {
  if (typeof localStorage === 'undefined') return [];
  const raw = localStorage.getItem(FAVORITES_STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((s): s is string => typeof s === 'string');
  } catch {
    return [];
  }
}

/** Persistent write of the favourite-slug list. */
export function writeFavoriteSlugs(slugs: string[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(slugs));
  } catch {
    /* storage quota / private mode — non-fatal */
  }
}

/** True if `slug` is a favourite. */
export function isFavorite(slug: string): boolean {
  return readFavoriteSlugs().includes(slug);
}

/**
 * Toggle a slug's favourite state. Returns the new set so callers
 * can render the resulting state without re-reading storage.
 */
export function toggleFavorite(slug: string): { slugs: string[]; favorite: boolean } {
  const current = readFavoriteSlugs();
  const idx = current.indexOf(slug);
  let favorite: boolean;
  let next: string[];
  if (idx >= 0) {
    next = [...current.slice(0, idx), ...current.slice(idx + 1)];
    favorite = false;
  } else {
    next = [...current, slug];
    favorite = true;
  }
  writeFavoriteSlugs(next);
  return { slugs: next, favorite };
}