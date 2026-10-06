import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getDataSource } from '../lib/data-source';
import { ErrorState, LoadingState, PageList } from '../components/PageList';
import type { FavoriteRow, Page } from '../lib/types';

/**
 * Favourites — the pages the reader has starred, sorted by last
 * updated date (newest first, matching the home list). The source of
 * truth is the server-side `page_favorites` table via the active data
 * source, so the list is consistent across devices.
 */

/**
 * Map a favourite row onto the shape `PageList` consumes. The row's
 * page fields are best-effort (a delta row for a page the client can't
 * resolve still carries its slug), so missing fields fall back to
 * displayable defaults; `updated_at` falls back to the star time
 * (`created_at`) for ordering/display.
 */
function rowToPage(row: FavoriteRow): Page {
  return {
    slug: row.slug,
    title: row.title ?? row.slug,
    type: row.type ?? 'note',
    tags: [],
    sources: [],
    body: '',
    status: 'active',
    updated_at: row.updated_at ?? row.created_at,
  };
}

export function FavoritesPage() {
  const rows = useQuery({
    queryKey: ['favorites'],
    queryFn: async () => {
      const ds = await getDataSource();
      return ds.listFavorites();
    },
    staleTime: 30_000,
  });
  const favorites = useMemo(
    () =>
      (rows.data ?? [])
        .map(rowToPage)
        .sort((a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0)),
    [rows.data],
  );

  return (
    <section>
      <h1 className="font-display text-3xl leading-none sm:text-4xl md:text-5xl">
        Favourites
      </h1>
      <p className="mt-5 max-w-xl text-lg text-muted">
        Pages you've starred, newest change first.
      </p>
      <div className="mt-12" data-testid="favorites-list">
        {rows.isPending ? (
          <LoadingState />
        ) : rows.isError ? (
          <ErrorState message={rows.error.message} />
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
