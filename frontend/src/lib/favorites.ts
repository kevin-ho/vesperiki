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
 * cache, queues the op in a small pending-ops queue, and fires the
 * REST star/unstar in the background. On network failure the cache is
 * **not** reverted: the queued op is re-asserted by
 * `flushPendingFavorites()` on the next sync, which runs right before
 * the delta is applied so the next /api/sync pulls the confirmed row
 * into the WASM cache. (Note pin stays purely local, an
 * offline-availability feature; favourites now sync.)
 */

import { starFavorite, unstarFavorite } from './api';
import { getDataSource } from './data-source';

export const FAVORITES_STORAGE_KEY = 'vesperiki-favorite-slugs';

/** localStorage key for the pending-ops offline queue. */
export const FAVORITES_PENDING_KEY = 'vesperiki-favorite-pending-ops';

/** One queued favourite mutation, flushed on the next sync. */
export interface FavoritePendingOp {
  type: 'star' | 'unstar';
  slug: string;
  /** Client-side timestamp (ms); the server is authoritative for created_at. */
  createdAt: number;
}

/** Shape of the JSON payload stored under {@link FAVORITES_PENDING_KEY}. */
interface PendingOpsPayload {
  ops: FavoritePendingOp[];
}

/**
 * In-memory fallback so the helpers stay safe in non-browser
 * environments (no localStorage) — state changes still round-trip
 * within the process, nothing throws.
 */
const memorySlugs = new Set<string>();

/** In-memory fallback for the pending-ops queue (non-browser). */
const memoryOps: FavoritePendingOp[] = [];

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
 * Validate a parsed queue entry; corrupt payloads are dropped rather
 * than surfaced — queue corruption must never break the page.
 */
function isPendingOp(value: unknown): value is FavoritePendingOp {
  if (typeof value !== 'object' || value === null) return false;
  const op = value as Record<string, unknown>;
  return (
    (op.type === 'star' || op.type === 'unstar') &&
    typeof op.slug === 'string' &&
    typeof op.createdAt === 'number'
  );
}

/**
 * Read the pending-ops queue (localStorage, or the in-memory fallback
 * off-browser / when storage throws). Returns `[]` when the value is
 * missing or corrupt — favouriting must never break the page.
 */
export function readPendingOps(): FavoritePendingOp[] {
  if (typeof localStorage === 'undefined') return [...memoryOps];
  try {
    const raw = localStorage.getItem(FAVORITES_PENDING_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Partial<PendingOpsPayload>;
    if (!Array.isArray(parsed.ops)) return [];
    return parsed.ops.filter(isPendingOp);
  } catch {
    return [...memoryOps];
  }
}

/**
 * Write the pending-ops queue (localStorage, or the in-memory fallback
 * off-browser / when storage throws). Best-effort.
 */
export function writePendingOps(ops: FavoritePendingOp[]): void {
  if (typeof localStorage === 'undefined') {
    memoryOps.length = 0;
    for (const op of ops) memoryOps.push(op);
    return;
  }
  try {
    localStorage.setItem(FAVORITES_PENDING_KEY, JSON.stringify({ ops } satisfies PendingOpsPayload));
  } catch {
    memoryOps.length = 0;
    for (const op of ops) memoryOps.push(op);
  }
}

/**
 * Collapse a queue to one op per slug, keeping the LATEST op (a
 * star-then-unstar pair collapses to unstar; the reverse to star).
 */
function dedupeBySlug(ops: FavoritePendingOp[]): FavoritePendingOp[] {
  const bySlug = new Map<string, FavoritePendingOp>();
  for (const op of ops) bySlug.set(op.slug, op);
  return [...bySlug.values()];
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
 *   2. Queue the op in the pending-ops queue (always — success or
 *      failure) so {@link flushPendingFavorites} can re-assert it on
 *      the next sync. An offline star therefore survives: the server
 *      eventually gets it and the following /api/sync pulls the row
 *      into the WASM cache.
 *   3. Fire the REST star/unstar in a `void` promise — the caller
 *      never awaits the network. Failures are swallowed silently:
 *      the cache is *not* reverted (a starred page stays starred;
 *      the queued op makes it consistent with the server later).
 *      Queue + REST are duplicated in flight, which is fine: star is
 *      `INSERT OR IGNORE` and unstar is a tombstone, so both are
 *      idempotent.
 */
export async function toggleFavorite(slug: string): Promise<boolean> {
  const prior = readFavoriteSlugs();
  const idx = prior.indexOf(slug);
  const favorite = idx < 0;
  const next = idx < 0 ? [...prior, slug] : [...prior.slice(0, idx), ...prior.slice(idx + 1)];
  writeFavoriteSlugs(next);

  // Queue the op, replacing any earlier queued op for this slug (the
  // latest toggle is what the next flush re-asserts).
  writePendingOps([
    ...readPendingOps().filter((op) => op.slug !== slug),
    { type: favorite ? 'star' : 'unstar', slug, createdAt: Date.now() },
  ]);

  void (favorite ? starFavorite(slug) : unstarFavorite(slug)).catch(() => {
    // No cache revert: the queued op is re-asserted by
    // flushPendingFavorites() on the next sync.
  });

  return favorite;
}

/**
 * Re-assert the pending-ops queue against the server. Called
 * fire-and-forget by the sync driver right before the delta is
 * applied, so the next /api/sync cycle pulls the confirmed rows into
 * the WASM cache.
 *
 *   - No-op on an empty queue.
 *   - Deduplicates by slug, last write wins, before sending.
 *   - After the batch, the queue holds ONLY the failed slugs
 *     (original createdAt preserved); already-flushed ops are gone.
 *     Star is `INSERT OR IGNORE` and unstar is a tombstone, so
 *     re-sending is idempotent across multiple rapid calls.
 *   - Never throws.
 */
export async function flushPendingFavorites(): Promise<void> {
  try {
    const ops = dedupeBySlug(readPendingOps());
    if (ops.length === 0) return;
    const failed = new Map<string, FavoritePendingOp>();
    for (const op of ops) {
      try {
        if (op.type === 'star') await starFavorite(op.slug);
        else await unstarFavorite(op.slug);
      } catch {
        failed.set(op.slug, op);
      }
    }
    writePendingOps([...failed.values()]);
  } catch {
    /* never throw — a broken queue must not sink the sync */
  }
}
