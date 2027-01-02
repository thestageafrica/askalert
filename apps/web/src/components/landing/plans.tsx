'use client';

import Link from '../site/site-link';
import { useState } from 'react';
import { Section, cn } from '@askalert/ui';
import { chatExplainer } from '../../lib/plan-marketing';
import { usePublicPlans } from '../../lib/public-plans';
import { PublicPlanCards } from './public-plans';

export function Plans() {
  const { plans, reload } = usePublicPlans();
  const [mode, setMode] = useState<'buyer' | 'vendor'>('buyer');

  return (
    <Section
      id="plans"
      eyebrow="Plans"
      title="Simple plans. Clear limits."
      description="What you can do each month, and what it costs."
      className="scroll-mt-24"
    >
      <div role="group" aria-label="Who the plans are for" className="mb-5 flex gap-2">
        {(['buyer', 'vendor'] as const).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => setMode(m)}
            className={cn('min-h-11 rounded-full border px-4 text-sm font-bold', mode === m ? 'border-orange-500 bg-orange-500/10 text-foreground' : 'border-border text-muted-foreground')}
          >
            {m === 'buyer' ? 'For buyers' : 'For vendors'}
          </button>
        ))}
      </div>
      <PublicPlanCards key={mode} mode={mode} plans={plans} onRetry={reload} />

      <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-2">
        <ExplainerCard title={chatExplainer.inApp.title} body={chatExplainer.inApp.body} />
        <ExplainerCard title={chatExplainer.whatsapp.title} body={chatExplainer.whatsapp.body} />
      </div>

      <p className="mt-8 text-center text-sm text-muted-foreground">
        Want the full breakdown?{' '}
        <Link
          href="/plans"
          className="font-bold text-orange-700 underline-offset-4 hover:underline dark:text-orange-400"
        >
          See all plans and FAQ
        </Link>
      </p>
    </Section>
  );
}

function ExplainerCard({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-[1.5rem] border border-border/70 bg-gradient-to-br from-card to-surface-subtle p-5 shadow-sm dark:from-navy-900 dark:to-navy-950">
      <h3 className="text-base font-extrabold text-foreground">{title}</h3>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{body}</p>
    </div>
  );
}
