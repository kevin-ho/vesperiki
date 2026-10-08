/**
 * `reloadApp` — one-tap "hard refresh" for installed PWAs.
 *
 * iOS home-screen PWAs expose no browser reload affordance, and the
 * service worker layers (precache + stale-while-revalidate assets +
 * TanStack Query + the OPFS sync cursor) can each hold stale state.
 * This module collapses the manual devtools dance into one call:
 *
 *   1. Deregister every service worker registration.
 *   2. Delete every Cache API entry (kills precached shell + assets).
 *   3. Clear the OPFS sync cursor so the next boot re-pulls the whole
 *      wiki via `/api/sync?since=0` (a full re-sync heals any stale or
 *      corrupted local copy; favourites survive — they live in the
 *      synced `page_favorites` table and localStorage flags are
 *      re-seeded by the next sync).
 *   4. `location.reload()` — the shell is re-fetched network-first and
 *      the SW re-registers + precaches on the fresh load.
 *
 * Each step is individually guarded: any failure still falls through
 * to the reload, which is the part that must never be skipped.
 */

export async function reloadApp(): Promise<void> {
  // 1 + 2: service workers and Cache API entries. Both no-op safely
  // on browsers where the APIs are absent (or insecure contexts).
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((reg) => reg.unregister()));
    }
  } catch {
    /* SW deregistration failed — the reload below still helps. */
  }
  try {
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
  } catch {
    /* Cache wipe failed — proceed. */
  }

  // 3: force a full offline re-sync on the next boot. The meta table
  // read/write needs the DB open; if OPFS isn't booted yet, opening
  // it here would be wasteful AND the DB has no cursor worth
  // resetting anyway — so we only touch an already-active source.
  try {
    const ds = await import('./data-source');
    const source = ds.peekActiveWasmSource();
    if (source) {
      await source.resetSyncCursor();
    }
  } catch {
    /* Cursor reset failed — reload anyway. */
  }

  // 4: the part that must always happen.
  window.location.reload();
}
