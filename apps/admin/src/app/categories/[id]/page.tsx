import { listSeedCategories } from '@askalert/category-engine';
import { CategoryRedirect } from '../../../components/category-redirect';

/** Static export only serves these paths. Each one redirects to Catalog with the slug kept. */
export function generateStaticParams() {
  return [
    { id: 'new' },
    ...listSeedCategories().map((category) => ({ id: category.slug })),
  ];
}

export const dynamicParams = false;

export default function CategoryDetailRedirectPage() {
  return <CategoryRedirect />;
}
