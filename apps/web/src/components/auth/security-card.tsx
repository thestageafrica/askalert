import type { ReactNode } from 'react';
import { Skeleton } from '@askalert/ui';

export type Status = { text: string; tone: 'done' | 'todo' | 'neutral' };

const TONES: Record<Status['tone'], string> = {
  done: 'bg-success/15 text-foreground',
  todo: 'border border-notice-danger-border bg-notice-danger text-notice-danger-text',
  neutral: 'bg-card-muted text-foreground',
};

/** The Settings card: title, one line, a status, and the actions at the bottom. */
export function SecurityCard({ id, title, description, status, loading = false, skeleton = 'h-11', notice, actions, children }: {
  id?: string;
  title: string;
  description: string;
  status?: Status;
  loading?: boolean;
  /** Height of what will replace the placeholder, so nothing jumps. */
  skeleton?: string;
  notice?: string | null;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section id={id} aria-busy={loading || undefined} className="space-y-3 rounded-[1.5rem] border border-border/60 bg-card p-4 shadow-[0_10px_24px_color-mix(in_srgb,var(--navy-950)_6%,transparent)]">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-sm font-bold text-foreground">{title}</h2>
        {loading ? (
          <Skeleton className="h-6 w-14 rounded-full" />
        ) : status ? (
          <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold ${TONES[status.tone]}`}>{status.text}</span>
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground">{description}</p>
      {loading ? (
        <Skeleton className={`w-full ${skeleton}`} />
      ) : (
        <>
          {children}
          {notice ? (
            <p role="status" className="text-sm font-semibold text-foreground">
              {notice}
            </p>
          ) : null}
          {actions ? <div className="flex flex-wrap gap-2 border-t border-border/60 pt-3">{actions}</div> : null}
        </>
      )}
    </section>
  );
}
