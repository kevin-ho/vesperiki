import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getDataSource } from '../lib/data-source';
import { readFavoriteSlugs } from '../lib/favorites';
import { ErrorState, LoadingState, PageList } from '../components/PageList';
import type { Page } from '../lib/types';

/**
 * Favourites — the pages the reader has starred, sorted by last
 * updated date (newest first, matching the home list). The slug
 * set is client state (localStorage); page metadata comes from the
 * normal data source so it works online and from the offline copy.
 *
 * `favoriteVersion` re-seeds the local slug snapshot whenever the
 * Home/toc star toggles elsewhere write storage; the sync-invalidate
 * listener in App.tsx doesn't fire for localStorage changes, so the
 * route re-reads on mount — remount-on-navigate covers the normal
 * flow (star a page → navigate to Favourites).
 */
export function FavoritesPage() {
  const pages = useQuery({
    queryKey: ['favorite-pages'],
    queryFn: async () => {
      const ds = await getDataSource();
      // 200 is the data-source list cap; the favourite subset is
      // small, and ordering by updated_at is applied below anyway.
      return ds.list({ status: 'active', limit: 200 });
    },
    staleTime: 30_000,
  });
  const favorites = useMemo(() => {
    const slugs = new Set(readFavoriteSlugs());
    const all = pages.data?.pages ?? [];
    return all
      .filter((page: Page) => slugs.has(page.slug))
      .sort((a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0));
  }, [pages.data]);

  return (
    <section>
      <h1 className="font-display text-3xl leading-none sm:text-4xl md:text-5xl">
        Favourites
      </h1>
      <p className="mt-5 max-w-xl text-lg text-muted">
        Pages you've starred, newest change first.
      </p>
      <div className="mt-12" data-testid="favorites-list">
        {pages.isPending ? (
          <LoadingState />
        ) : pages.isError ? (
          <ErrorState message={pages.error.message} />
        ) : favorites.length === 0 ? (
          <div className="border-3 border-border bg-butter p-8 text-center text-lg shadow-brutal">
            No favourites yet — tap the star on any page.
          </div>
        ) : (
          <PageList pages={favorites} />
        )}
      </div>
    </section>
  );
}