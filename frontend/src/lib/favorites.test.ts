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
  isFavorite,
  listFavorites,
  readFavoriteSlugs,
  toggleFavorite,
  writeFavoriteSlugs,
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

  it('reverts the cache entry when the star fails', async () => {
    // Delayed rejection so the optimistic state is observable before
    // the write-through fails.
    vi.mocked(starFavorite).mockImplementation(
      () => new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error('boom')), 5)),
    );
    const favorite = await toggleFavorite('alpha');
    expect(favorite).toBe(true);
    expect(isFavorite('alpha')).toBe(true); // optimistic
    await vi.waitFor(() => expect(readFavoriteSlugs()).toEqual([]));
    expect(isFavorite('alpha')).toBe(false);
  });

  it('reverts the cache entry when the unstar fails', async () => {
    writeFavoriteSlugs(['alpha']);
    vi.mocked(unstarFavorite).mockImplementation(
      () => new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error('boom')), 5)),
    );
    const favorite = await toggleFavorite('alpha');
    expect(favorite).toBe(false);
    expect(isFavorite('alpha')).toBe(false); // optimistic
    await vi.waitFor(() => expect(isFavorite('alpha')).toBe(true));
  });

  it('does not clobber other slugs when reverting a failed toggle', async () => {
    writeFavoriteSlugs(['alpha']);
    vi.mocked(starFavorite).mockImplementation(
      () => new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error('boom')), 5)),
    );
    await toggleFavorite('alpha');
    // Concurrent toggle of another slug lands while the first is in flight.
    vi.mocked(starFavorite).mockResolvedValue({ slug: 'beta', starred: true });
    await toggleFavorite('beta');
    await vi.waitFor(() => expect(readFavoriteSlugs()).toEqual(['beta']));
  });
});

describe('non-browser environments', () => {
  it('toggleFavorite works via the in-memory fallback without throwing', async () => {
    vi.stubGlobal('localStorage', undefined);
    writeFavoriteSlugs([]); // reset the in-memory fallback
    expect(isFavorite('alpha')).toBe(false);
    expect(await toggleFavorite('alpha')).toBe(true);
    expect(isFavorite('alpha')).toBe(true);
    expect(await toggleFavorite('alpha')).toBe(false);
    expect(isFavorite('alpha')).toBe(false);
  });
});
