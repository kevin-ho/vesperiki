import { useState } from 'react';
import { isFavorite, toggleFavorite } from '../lib/favorites';

function StarIcon({ filled }: { filled: boolean }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 2.5l2.9 5.9 6.6 1-4.7 4.6 1.1 6.5L12 17.4l-5.9 3.1 1.1-6.5L2.5 9.4l6.6-1z" />
    </svg>
  );
}

/**
 * Star toggle for the page-reader header. Client-only state
 * (localStorage via lib/favorites) — no server round-trip, works
 * offline like the rest of the reader.
 */
export function FavoriteStar({ slug }: { slug: string }) {
  // Initialise from storage on mount; slug is stable per mounted
  // route component instance, so a plain useState seed is enough.
  const [favorite, setFavorite] = useState(() => isFavorite(slug));

  const label = favorite ? 'Remove from favourites' : 'Add to favourites';
  return (
    <button
      type="button"
      data-testid="favorite-star"
      aria-pressed={favorite}
      aria-label={label}
      title={label}
      className="focus-ring inline-flex min-h-11 min-w-11 items-center justify-center border-2 border-border bg-surface text-text transition-transform duration-100 hover:-translate-y-0.5 hover:brightness-95 data-[pressed]:text-peach"
      data-pressed={favorite ? '' : undefined}
      onClick={() => setFavorite(toggleFavorite(slug).favorite)}
    >
      <StarIcon filled={favorite} />
    </button>
  );
}