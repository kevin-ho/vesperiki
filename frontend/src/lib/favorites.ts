/**
 * `favorites.ts` — page favouriting.
 *
 * The **source of truth is the server-side `page_favorites` table**
 * (REST `/api/favorites` + the sync delta); favourites round-trip to
 * the server so the reader's stars are consistent across devices.
 *
 * localStorage is an **optimistic UI cache only**: it lets the star
 * render instantly on mount and makes toggles feel snappy, but it
 * never wins over the server table. `toggleFavorite()` writes the
 * cache first, then fires the REST star/unstar in the background and
 * reverts the cache entry on network failure (the pin.ts-style
 * optimistic write-through — note pin stays purely local, an
 * offline-availability feature; favourites now sync).
 */

import { starFavorite, unstarFavorite } from './api';
import { getDataSource } from './data-source';

export const FAVORITES_STORAGE_KEY = 'vesperiki-favorite-slugs';

/**
 * In-memory fallback so the helpers stay safe in non-browser
 * environments (no localStorage) — state changes still round-trip
 * within the process, nothing throws.
 */
const memorySlugs = new Set<string>();

/**
 * Read the favourite slug list from the optimistic cache
 * (localStorage, or the in-memory fallback off-browser). Returns `[]`
 * when the value is missing or corrupt — favouriting must never break
 * the page. This reflects the *cache*; the authoritative list is
 * `listFavorites()` below.
 */
export function readFavoriteSlugs(): string[] {
  if (typeof localStorage === 'undefined') return [...memorySlugs];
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

/**
 * Write the optimistic cache (localStorage, or the in-memory fallback
 * off-browser). Best-effort — the server table is authoritative.
 */
export function writeFavoriteSlugs(slugs: string[]): void {
  if (typeof localStorage === 'undefined') {
    memorySlugs.clear();
    for (const slug of slugs) memorySlugs.add(slug);
    return;
  }
  try {
    localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(slugs));
  } catch {
    /* storage quota / private mode — non-fatal */
  }
}

/**
 * Synchronous cache read for fast UI seeding (the reader-header star
 * initialises from this on mount). Reflects the *optimistic cache*,
 * not the server: the /favorites route uses the async
 * `listFavorites()` for authoritative data.
 */
export function isFavorite(slug: string): boolean {
  return readFavoriteSlugs().includes(slug);
}

/**
 * List the reader's favourites from the authoritative source
 * (server via the active data source), as slugs in the row order the
 * data source returns them (created_at DESC).
 */
export async function listFavorites(): Promise<string[]> {
  const ds = await getDataSource();
  return (await ds.listFavorites()).map((row) => row.slug);
}

/**
 * Toggle a slug's favourite state with an optimistic write-through:
 *
 *   1. Update the localStorage cache immediately (add/remove the
 *      slug) and return the new favourite state, so callers can set
 *      UI state without a round-trip.
 *   2. Fire the REST star/unstar in a `void` promise — the caller
 *      never awaits the network. On failure (non-2xx throws from
 *      `request`; network errors) revert this one entry in the cache
 *      to its pre-toggle state. Failures are otherwise swallowed
 *      silently, pin-style.
 */
export async function toggleFavorite(slug: string): Promise<boolean> {
  const prior = readFavoriteSlugs();
  const idx = prior.indexOf(slug);
  const favorite = idx < 0;
  const next = idx < 0 ? [...prior, slug] : [...prior.slice(0, idx), ...prior.slice(idx + 1)];
  writeFavoriteSlugs(next);

  void (favorite ? starFavorite(slug) : unstarFavorite(slug)).catch(() => {
    // Revert just this entry: if the cache still reflects the failed
    // toggle, flip it back (concurrent toggles of other slugs in the
    // same list are left untouched).
    const current = readFavoriteSlugs();
    const has = current.includes(slug);
    if (has === favorite) {
      writeFavoriteSlugs(favorite ? current.filter((s) => s !== slug) : [...current, slug]);
    }
  });

  return favorite;
}
