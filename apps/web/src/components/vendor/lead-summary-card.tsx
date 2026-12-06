'use client';

import { askSummaryBulletLines, askSummaryShortTitle } from '../../lib/format-ask-summary';

export function LeadSummaryCard({
  summary,
  fallbackTitle = 'Buyer ask',
}: {
  summary: string;
  fallbackTitle?: string;
}) {
  const lines = askSummaryBulletLines(summary);
  const title = askSummaryShortTitle(summary, fallbackTitle);

  if (lines.length <= 1) {
    return (
      <>
        <p className="text-sm font-extrabold text-foreground">{title}</p>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{summary}</p>
      </>
    );
  }

  return (
    <>
      <p className="text-sm font-extrabold text-foreground">{title}</p>
      <ul className="mt-3 space-y-1.5 rounded-xl border border-border/60 bg-card-muted/50 px-3 py-2.5 text-sm leading-snug text-foreground">
        {lines.map((line) => (
          <li key={line} className="flex gap-2">
            <span className="shrink-0 text-orange-text" aria-hidden>
              •
            </span>
            <span>{line}</span>
          </li>
        ))}
      </ul>
    </>
  );
}