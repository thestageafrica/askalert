import { mergeBuyerCategories } from '../../lib/buyer-categories';
import { Card, Section } from '@askalert/ui';

const categories = mergeBuyerCategories([]);

export function Categories() {
  return (
    <Section
      id="categories"
      eyebrow="Browse"
      title="Categories"
      description="Start with what is live in Lagos. More categories are on the way."
      className="scroll-mt-24"
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {categories.map((category) => {
          const live = category.status === 'pilot' || category.status === 'live';
          return (
            <Card
              key={category.slug}
              className={
                live
                  ? 'min-h-28 border-orange-500/25 bg-linear-to-br from-card to-orange-500/5'
                  : 'min-h-28 border-dashed border-border bg-transparent opacity-90'
              }
            >
              <p className="text-lg font-bold text-foreground">{category.name}</p>
              <p
                className={
                  live
                    ? 'mt-2 text-sm font-medium text-orange-700 dark:text-orange-400'
                    : 'mt-2 text-sm text-muted-foreground'
                }
              >
                {live ? 'Live in Lagos' : 'Coming soon'}
              </p>
            </Card>
          );
        })}
      </div>
    </Section>
  );
}
