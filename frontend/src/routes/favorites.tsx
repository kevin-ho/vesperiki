import { createFileRoute } from '@tanstack/react-router';
import { lazyRouteComponent } from '@tanstack/react-router';

export const Route = createFileRoute('/favorites')({
  component: lazyRouteComponent(() => import('./favorites.lazy'), 'FavoritesPage'),
});