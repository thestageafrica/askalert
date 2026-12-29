'use client';

import type { StagedCopy } from '@askalert/core';
import { Card, Section } from '@askalert/ui';
import { useStagedCopy } from '../../lib/staged-wording';

const buildItems = (copy: StagedCopy) => [
  {
    title: 'Verified vendors',
    body: 'We check who we alert so you are not starting from strangers every time.',
  },
  {
    title: copy.trustTitle,
    body: copy.trustBody,
  },
  {
    title: 'Private contact details',
    body: 'Your number stays private until payment. No open broadcasts.',
  },
  {
    title: 'Real reviews',
    body: 'Reviews come from completed jobs, not empty promises.',
  },
] as const;

export function Trust() {
  const items = buildItems(useStagedCopy());
  return (
    <Section
      eyebrow="Why AskAlert"
      title="Trust built in"
      description="Clear rules. Your choice. Less guessing."
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {items.map((item) => (
          <Card key={item.title} className="h-full">
            <h3 className="text-lg font-bold text-foreground">{item.title}</h3>
            <p className="mt-2 text-sm text-muted-foreground">{item.body}</p>
          </Card>
        ))}
      </div>
    </Section>
  );
}
