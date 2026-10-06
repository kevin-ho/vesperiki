import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./api', () => ({
  starFavorite: vi.fn(),
  unstarFavorite: vi.fn(),
}));
vi.mock('./data-source', () => ({
  getDataSource: vi.fn(),
}));

import { starFavorite, unstarFavorite } from './api';
import { getDataSource } from './data-source';
import {
  FAVORITES_STORAGE_KEY,
  flushPendingFavorites,
  isFavorite,
  listFavorites,
  readFavoriteSlugs,
  readPendingOps,
  toggleFavorite,
  writeFavoriteSlugs,
  writePendingOps,
} from './favorites';

/**
 * `favorites.test.ts` — covers the optimistic-cache helpers plus the
 * write-through to the server. The REST layer is mocked; the data
 * source is mocked for `listFavorites()`.
 */

beforeEach(() => {
  localStorage.clear();
  vi.mocked(starFavorite).mockReset().mockResolvedValue({ slug: 'alpha', starred: true });
  vi.mocked(unstarFavorite).mockReset().mockResolvedValue({ slug: 'alpha', starred: false });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('read/write favourite slugs (optimistic cache)', () => {
  it('returns an empty list when nothing has been favourited', () => {
    expect(readFavoriteSlugs()).toEqual([]);
  });

  it('round-trips a list through localStorage', () => {
    writeFavoriteSlugs(['alpha', 'beta']);
    expect(readFavoriteSlugs()).toEqual(['alpha', 'beta']);
  });

  it('survives corrupted localStorage payloads without throwing', () => {
    localStorage.setItem(FAVORITES_STORAGE_KEY, '{not valid json');
    expect(readFavoriteSlugs()).toEqual([]);
  });

  it('isFavorite reads the cache', () => {
    writeFavoriteSlugs(['alpha']);
    expect(isFavorite('alpha')).toBe(true);
    expect(isFavorite('beta')).toBe(false);
  });
});

describe('listFavorites (authoritative source)', () => {
  it('maps the data-source rows to slugs in row order', async () => {
    vi.mocked(getDataSource).mockResolvedValue({
      listFavorites: async () => [
        { slug: 'beta', created_at: '2026-01-02T00:00:00Z' },
        { slug: 'alpha', created_at: '2026-01-01T00:00:00Z' },
      ],
    } as never);
    expect(await listFavorites()).toEqual(['beta', 'alpha']);
    expect(getDataSource).toHaveBeenCalledOnce();
  });
});

describe('toggleFavorite (optimistic write-through)', () => {
  it('adds an unfavourited slug: updates the cache and fires the REST star', async () => {
    const favorite = await toggleFavorite('alpha');
    expect(favorite).toBe(true);
    expect(isFavorite('alpha')).toBe(true);
    expect(vi.mocked(starFavorite).mock.calls).toEqual([['alpha']]);
    expect(unstarFavorite).not.toHaveBeenCalled();
  });

  it('removes a favourited slug: updates the cache and fires the REST unstar', async () => {
    writeFavoriteSlugs(['alpha']);
    const favorite = await toggleFavorite('alpha');
    expect(favorite).toBe(false);
    expect(readFavoriteSlugs()).toEqual([]);
    expect(vi.mocked(unstarFavorite).mock.calls).toEqual([['alpha']]);
    expect(starFavorite).not.toHaveBeenCalled();
  });

  it('does not revert the cache when the star fails offline — the op is queued instead', async () => {
    vi.mocked(starFavorite).mockRejectedValue(new Error('offline'));
    const favorite = await toggleFavorite('alpha');
    expect(favorite).toBe(true);
    expect(readFavoriteSlugs()).toContain('alpha'); // no revert
    expect(readPendingOps()).toEqual([expect.objectContaining({ type: 'star', slug: 'alpha' })]);
    vi.mocked(starFavorite).mockResolvedValue({ slug: 'alpha', starred: true });
    await flushPendingFavorites();
    expect(readPendingOps()).toEqual([]);
    expect(readFavoriteSlugs()).toContain('alpha');
  });

  it('does not revert the cache when the unstar fails — the op is queued instead', async () => {
    writeFavoriteSlugs(['alpha']);
    vi.mocked(unstarFavorite).mockRejectedValue(new Error('offline'));
    const favorite = await toggleFavorite('alpha');
    expect(favorite).toBe(false);
    expect(readFavoriteSlugs()).toEqual([]); // no revert
    expect(readPendingOps()).toEqual([expect.objectContaining({ type: 'unstar', slug: 'alpha' })]);
    vi.mocked(unstarFavorite).mockResolvedValue({ slug: 'alpha', starred: false });
    await flushPendingFavorites();
    expect(readPendingOps()).toEqual([]);
  });

  it('replaces (not duplicates) a previously queued op for the same slug', async () => {
    await toggleFavorite('alpha'); // star
    await toggleFavorite('alpha'); // unstar
    expect(readPendingOps()).toEqual([expect.objectContaining({ type: 'unstar', slug: 'alpha' })]);
  });
});

describe('flushPendingFavorites (offline queue)', () => {
  it('queues the op even when the REST call succeeds, cleared on flush', async () => {
    vi.mocked(starFavorite).mockResolvedValue({ slug: 'alpha', starred: true });
    await toggleFavorite('alpha');
    expect(readPendingOps()).toEqual([expect.objectContaining({ type: 'star', slug: 'alpha' })]);
    await flushPendingFavorites();
    expect(readPendingOps()).toEqual([]);
    expect(starFavorite).toHaveBeenCalledWith('alpha');
  });

  it('deduplicates by slug, last write wins', async () => {
    vi.mocked(starFavorite).mockResolvedValue({ slug: 'alpha', starred: true });
    vi.mocked(unstarFavorite).mockResolvedValue({ slug: 'alpha', starred: false });
    writePendingOps([
      { type: 'star', slug: 'alpha', createdAt: 1 },
      { type: 'star', slug: 'alpha', createdAt: 2 },
      { type: 'unstar', slug: 'alpha', createdAt: 3 },
    ]);
    await flushPendingFavorites();
    expect(starFavorite).not.toHaveBeenCalled();
    expect(unstarFavorite).toHaveBeenCalledExactlyOnceWith('alpha');
    expect(readPendingOps()).toEqual([]);
  });

  it('keeps only the failed slugs queued on partial failure', async () => {
    vi.mocked(starFavorite).mockImplementation(async (slug: string) => {
      if (slug === 'beta') throw new Error('offline');
      return { slug, starred: true };
    });
    writePendingOps([
      { type: 'star', slug: 'alpha', createdAt: 10 },
      { type: 'star', slug: 'beta', createdAt: 20 },
    ]);
    await flushPendingFavorites();
    expect(readPendingOps()).toEqual([{ type: 'star', slug: 'beta', createdAt: 20 }]);
  });

  it('is a no-op on an empty queue', async () => {
    await flushPendingFavorites();
    expect(starFavorite).not.toHaveBeenCalled();
    expect(unstarFavorite).not.toHaveBeenCalled();
    expect(readPendingOps()).toEqual([]);
  });

  it('works via the in-memory fallback when localStorage throws', async () => {
    vi.stubGlobal(
      'localStorage',
      {
        getItem: () => {
          throw new Error('storage unavailable');
        },
        setItem: () => {
          throw new Error('storage unavailable');
        },
      } as unknown as Storage,
    );
    writePendingOps([]); // reset the in-memory fallback through the throwing path
    writePendingOps([{ type: 'star', slug: 'alpha', createdAt: 5 }]);
    expect(readPendingOps()).toEqual([{ type: 'star', slug: 'alpha', createdAt: 5 }]);
    vi.mocked(starFavorite).mockResolvedValue({ slug: 'alpha', starred: true });
    await flushPendingFavorites();
    expect(starFavorite).toHaveBeenCalledWith('alpha');
    expect(readPendingOps()).toEqual([]);
  });
});

describe('non-browser environments', () => {
  it('toggleFavorite works via the in-memory fallback without throwing', async () => {
    vi.stubGlobal('localStorage', undefined);
    writeFavoriteSlugs([]); // reset the in-memory fallbacks
    writePendingOps([]);
    expect(isFavorite('alpha')).toBe(false);
    expect(await toggleFavorite('alpha')).toBe(true);
    expect(isFavorite('alpha')).toBe(true);
    expect(readPendingOps()).toEqual([expect.objectContaining({ type: 'star', slug: 'alpha' })]);
    expect(await toggleFavorite('alpha')).toBe(false);
    expect(isFavorite('alpha')).toBe(false);
    expect(readPendingOps()).toEqual([expect.objectContaining({ type: 'unstar', slug: 'alpha' })]);
  });
});
