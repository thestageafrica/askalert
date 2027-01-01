'use client';

import Link from 'next/link';
import { useEffect, useRef, type ReactNode } from 'react';
import { Button, cn } from '@askalert/ui';
import { OnThisPage } from './on-this-page';
import { statusLabel, toneForStatus, type Tone } from '../lib/status-tone';

/* ------------------------------------------------------------------ */
/* Tone styles: one colour meaning everywhere                          */
/* ------------------------------------------------------------------ */

const TONE_BADGE: Record<Tone, string> = {
  neutral: 'bg-card-muted text-muted-foreground',
  info: 'bg-navy-700/15 text-navy-900 dark:bg-surface/10 dark:text-surface',
  success: 'bg-success/15 text-navy-900 dark:text-surface',
  warning: 'bg-warning/25 text-navy-900 dark:text-surface',
  danger: 'bg-danger/15 text-navy-900 dark:text-surface',
  accent: 'bg-orange-500/15 text-navy-900 dark:text-surface',
};

const TONE_DOT: Record<Tone, string> = {
  neutral: 'bg-muted-foreground',
  info: 'bg-navy-700 dark:bg-surface',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  accent: 'bg-orange-500',
};

const TONE_TEXT: Record<Tone, string> = {
  neutral: 'text-foreground',
  info: 'text-foreground',
  success: 'text-foreground',
  warning: 'text-foreground',
  danger: 'text-danger',
  accent: 'text-orange-text',
};

/** A small coloured pill. Pass a status word, or a tone with your own label. */
export function StatusBadge({
  status,
  tone,
  children,
  className,
}: {
  status?: string | null;
  tone?: Tone;
  children?: ReactNode;
  className?: string;
}) {
  const resolved = tone ?? toneForStatus(status);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold',
        TONE_BADGE[resolved],
        className,
      )}
    >
      <span aria-hidden className={cn('size-1.5 rounded-full', TONE_DOT[resolved])} />
      {children ?? statusLabel(status)}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Page header                                                         */
/* ------------------------------------------------------------------ */

/** The top of a page: title, short description and the main actions. */
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  back,
  badges,
  children,
  hero = false,
}: {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { href: string; label: string };
  badges?: ReactNode;
  /** Key facts or extra content under the title. */
  children?: ReactNode;
  /** Navy card style, used on detail pages. */
  hero?: boolean;
}) {
  return (
    <header
      className={cn(
        'relative overflow-hidden rounded-3xl border p-5 sm:p-7',
        hero
          ? 'border-navy-700/60 bg-gradient-to-br from-navy-900 via-navy-900 to-navy-700 text-surface shadow-lg shadow-navy-950/20'
          : 'border-border/70 bg-card text-foreground shadow-sm',
      )}
    >
      {hero ? (
        <span
          aria-hidden
          className="pointer-events-none absolute -right-16 -top-20 size-64 rounded-full bg-orange-500/25 blur-3xl"
        />
      ) : (
        <span aria-hidden className="absolute inset-y-0 left-0 w-1.5 bg-gradient-to-b from-orange-500 to-orange-400" />
      )}
      <div className="relative space-y-4">
        {back ? (
          <Link
            href={back.href}
            className={cn(
              '-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-full px-2 text-sm font-semibold',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500',
              hero ? 'text-surface/80 hover:text-surface' : 'text-orange-text hover:underline',
            )}
          >
            <span aria-hidden>←</span> {back.label}
          </Link>
        ) : null}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-2">
            {eyebrow ? (
              <p
                className={cn(
                  'text-[11px] font-bold uppercase tracking-[0.16em]',
                  hero ? 'text-orange-400' : 'text-orange-text',
                )}
              >
                {eyebrow}
              </p>
            ) : null}
            <h1 className="break-words text-2xl font-extrabold tracking-tight sm:text-3xl">{title}</h1>
            {description ? (
              <p className={cn('max-w-2xl text-sm', hero ? 'text-surface/75' : 'text-muted-foreground')}>
                {description}
              </p>
            ) : null}
            {badges ? <div className="flex flex-wrap items-center gap-2 pt-1">{badges}</div> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
        {children}
      </div>
    </header>
  );
}

/* ------------------------------------------------------------------ */
/* Stat tiles                                                          */
/* ------------------------------------------------------------------ */

export function StatGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('grid grid-cols-2 gap-3 lg:grid-cols-4', className)}>{children}</div>;
}

/** One headline number with a label. */
export function StatTile({
  label,
  value,
  hint,
  tone = 'neutral',
  loading = false,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: Tone;
  loading?: boolean;
}) {
  return (
    <div className="min-w-0 rounded-2xl border border-border/70 bg-card p-4 shadow-sm">
      <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
        <span aria-hidden className={cn('size-1.5 rounded-full', TONE_DOT[tone])} />
        {label}
      </p>
      {loading ? (
        <div className="mt-2 h-7 w-20 animate-pulse rounded-lg bg-card-muted" aria-busy="true" />
      ) : (
        <p className={cn('mt-1.5 truncate text-xl font-extrabold tabular-nums sm:text-2xl', TONE_TEXT[tone])}>
          {value}
        </p>
      )}
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Panel                                                               */
/* ------------------------------------------------------------------ */

/** A titled card that groups one thing on a page. */
export function Panel({
  title,
  description,
  actions,
  children,
  tone = 'neutral',
  id,
  className,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  tone?: 'neutral' | 'warning' | 'danger';
  id?: string;
  className?: string;
}) {
  const titleId = id ? `${id}-title` : undefined;
  return (
    <section
      id={id}
      aria-labelledby={title && titleId ? titleId : undefined}
      className={cn(
        'min-w-0 rounded-2xl border bg-card p-4 shadow-sm sm:p-5',
        tone === 'neutral' && 'border-border/70',
        tone === 'warning' && 'border-warning/50 bg-warning/10',
        tone === 'danger' && 'border-danger/40',
        className,
      )}
    >
      {title || actions ? (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            {title ? (
              <h2 id={titleId} className="text-base font-extrabold tracking-tight">
                {title}
              </h2>
            ) : null}
            {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Notices and states                                                  */
/* ------------------------------------------------------------------ */

export function Notice({
  tone = 'info',
  children,
  className,
}: {
  tone?: 'info' | 'success' | 'warning' | 'danger';
  children: ReactNode;
  className?: string;
}) {
  return (
    <p
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn(
        'rounded-xl border px-3.5 py-2.5 text-sm',
        tone === 'info' && 'border-border bg-card-muted/60 text-foreground',
        tone === 'success' && 'border-success/40 bg-success/10 text-foreground',
        tone === 'warning' && 'border-warning/50 bg-warning/15 text-foreground',
        tone === 'danger' && 'border-danger/40 bg-danger/10 text-foreground',
        className,
      )}
    >
      {children}
    </p>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border bg-card/60 px-6 py-10 text-center">
      <span aria-hidden className="grid size-11 place-items-center rounded-full bg-orange-500/15 text-xl text-orange-text">
        ∅
      </span>
      <p className="font-extrabold">{title}</p>
      {description ? <p className="max-w-md text-sm text-muted-foreground">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-danger/40 bg-danger/10 px-4 py-3"
    >
      <p className="text-sm font-semibold">{message}</p>
      {onRetry ? (
        <Button type="button" variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

/** Pulsing placeholder rows while a list loads. */
export function LoadingRows({ rows = 4, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div className="space-y-2" aria-busy="true" aria-label={label} role="status">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-16 animate-pulse rounded-2xl bg-card-muted/70" />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Filters                                                             */
/* ------------------------------------------------------------------ */

/** A card that holds search and filter fields. */
export function FilterBar({
  children,
  summary,
  onClear,
  className,
}: {
  children: ReactNode;
  /** For example "12 shown of 80". */
  summary?: ReactNode;
  /** Shown as "Clear filters" when given. */
  onClear?: (() => void) | null;
  className?: string;
}) {
  return (
    <div className={cn('space-y-3 rounded-2xl border border-border/70 bg-card p-3 shadow-sm sm:p-4', className)}>
      {children}
      {summary || onClear ? (
        <div className="flex min-h-11 items-center justify-between gap-3 border-t border-border/60 pt-2">
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {summary}
          </p>
          {onClear ? (
            <Button type="button" variant="ghost" onClick={onClear}>
              Clear filters
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export const FILTER_FIELD_CLASS =
  'min-h-11 w-full rounded-xl border border-border bg-surface px-3 text-base text-navy-900 placeholder:text-navy-700/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-navy-900 dark:text-surface dark:placeholder:text-surface/40';

export function SearchField({
  label = 'Search',
  value,
  onChange,
  placeholder,
  maxLength = 60,
}: {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  maxLength?: number;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium">
      {label}
      <input
        type="search"
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className={FILTER_FIELD_CLASS}
      />
    </label>
  );
}

/** A row of pill buttons for choosing one status. Scrolls sideways on a phone. */
export function FilterChips<T extends string>({
  label,
  value,
  options,
  onChange,
  soft = false,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string; count?: number }>;
  onChange: (value: T) => void;
  /** A second row of filters: the chosen one is tinted, not filled. */
  soft?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className="-mx-1 flex min-w-0 max-w-full gap-1.5 overflow-x-auto px-1 pb-1 aa-scroll">
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(option.value)}
            className={cn(
              'inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm font-bold transition',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500',
              on
                ? soft ? 'border-orange-500 bg-orange-500/15 text-foreground' : 'border-orange-400/40 bg-orange-500 text-navy-900'
                : 'border-border bg-card text-foreground hover:bg-surface-subtle',
            )}
          >
            {option.label}
            {option.count !== undefined ? (
              <span className={cn('rounded-full px-1.5 text-xs tabular-nums', on ? 'bg-navy-900/15' : 'bg-card-muted')}>
                {option.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Data table that becomes cards on a phone                            */
/* ------------------------------------------------------------------ */

export type Column<T> = {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  align?: 'left' | 'right';
  /** The main cell: the row link on desktop, the card title on mobile. */
  primary?: boolean;
  /** Skip this column in the mobile card. */
  hideOnMobile?: boolean;
  className?: string;
};

/** Dense table from md up, stacked cards below. One `primary` column links to the row. */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  rowHref,
  caption,
}: {
  columns: ReadonlyArray<Column<T>>;
  rows: ReadonlyArray<T>;
  rowKey: (row: T) => string;
  rowHref?: (row: T) => string;
  caption: string;
}) {
  const primary = columns.find((c) => c.primary) ?? columns[0];
  return (
    <>
      <div className="hidden overflow-x-auto rounded-2xl border border-border/70 bg-card shadow-sm md:block aa-scroll">
        <table className="w-full min-w-[40rem] border-collapse text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-border bg-card-muted/50 text-left">
              {columns.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  className={cn(
                    'px-4 py-3 text-[11px] font-bold uppercase tracking-wide text-muted-foreground',
                    c.align === 'right' && 'text-right',
                  )}
                >
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const href = rowHref?.(row);
              return (
                <tr
                  key={rowKey(row)}
                  className={cn(
                    'relative border-b border-border/50 last:border-b-0',
                    href && 'hover:bg-orange-500/5 focus-within:bg-orange-500/5',
                  )}
                >
                  {columns.map((c) => (
                    <td
                      key={c.key}
                      className={cn(
                        'px-4 py-3 align-middle',
                        c.align === 'right' && 'text-right tabular-nums',
                        c.className,
                      )}
                    >
                      {href && c === primary ? (
                        <Link
                          href={href}
                          className="font-bold after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-orange-500"
                        >
                          {c.cell(row)}
                        </Link>
                      ) : (
                        c.cell(row)
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <ul className="space-y-3 md:hidden">
        {rows.map((row) => {
          const href = rowHref?.(row);
          const body = (
            <>
              <div className="text-base font-bold">{primary?.cell(row)}</div>
              <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2">
                {columns
                  .filter((c) => c !== primary && !c.hideOnMobile)
                  .map((c) => (
                    <div key={c.key} className="min-w-0">
                      <dt className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                        {c.header}
                      </dt>
                      <dd className="mt-0.5 break-words text-sm">{c.cell(row)}</dd>
                    </div>
                  ))}
              </dl>
            </>
          );
          return (
            <li key={rowKey(row)}>
              {href ? (
                <Link
                  href={href}
                  className="block min-h-11 rounded-2xl border border-border/70 bg-card p-4 shadow-sm transition active:bg-card-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                >
                  {body}
                </Link>
              ) : (
                <div className="rounded-2xl border border-border/70 bg-card p-4 shadow-sm">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function Pagination({
  page,
  lastPage,
  onPrev,
  onNext,
}: {
  page: number;
  lastPage: number;
  onPrev: () => void;
  onNext: () => void;
}) {
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3">
      <Button type="button" variant="secondary" disabled={page === 0} onClick={onPrev}>
        Previous
      </Button>
      <span className="text-sm text-muted-foreground">
        Page {page + 1} of {lastPage + 1}
      </span>
      <Button type="button" variant="secondary" disabled={page >= lastPage} onClick={onNext}>
        Next
      </Button>
    </nav>
  );
}

/* ------------------------------------------------------------------ */
/* Detail page pieces                                                  */
/* ------------------------------------------------------------------ */

/** Header on top, content in the main column, actions in a side column on wide screens. */
export function DetailLayout({
  header,
  main,
  aside,
}: {
  header: ReactNode;
  main: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className="space-y-5">
      {header}
      <OnThisPage>
        <div className={cn('grid gap-5', aside ? 'xl:grid-cols-[minmax(0,1fr)_22rem]' : null)}>
          <div className="min-w-0 space-y-5">{main}</div>
          {aside ? <aside className="min-w-0 space-y-5 xl:sticky xl:top-4 xl:self-start">{aside}</aside> : null}
        </div>
      </OnThisPage>
    </div>
  );
}

/** Label and value pairs. On a hero header pass `onDark`. */
export function KeyFacts({
  items,
  onDark = false,
  columns = 3,
}: {
  items: ReadonlyArray<{ label: string; value: ReactNode }>;
  onDark?: boolean;
  columns?: 2 | 3 | 4;
}) {
  return (
    <dl
      className={cn(
        'grid grid-cols-2 gap-x-4 gap-y-3',
        columns === 3 && 'sm:grid-cols-3',
        columns === 4 && 'sm:grid-cols-4',
      )}
    >
      {items.map((item) => (
        <div key={item.label} className="min-w-0">
          <dt
            className={cn(
              'text-[11px] font-bold uppercase tracking-wide',
              onDark ? 'text-surface/60' : 'text-muted-foreground',
            )}
          >
            {item.label}
          </dt>
          <dd className="mt-0.5 break-words text-sm font-semibold">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export type TimelineItem = {
  key: string;
  title: ReactNode;
  meta?: ReactNode;
  detail?: ReactNode;
  tone?: Tone;
};

/** A vertical activity list with a dot per event, newest wherever the caller puts it. */
export function Timeline({ items, empty = 'Nothing yet.' }: { items: ReadonlyArray<TimelineItem>; empty?: string }) {
  if (items.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ol className="relative space-y-4 border-l border-border pl-5">
      {items.map((item) => (
        <li key={item.key} className="relative">
          <span
            aria-hidden
            className={cn(
              'absolute -left-[1.6rem] top-1.5 size-2.5 rounded-full ring-4 ring-card',
              TONE_DOT[item.tone ?? 'neutral'],
            )}
          />
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <p className="text-sm font-semibold">{item.title}</p>
            {item.meta ? <p className="text-xs text-muted-foreground">{item.meta}</p> : null}
          </div>
          {item.detail ? <p className="mt-0.5 text-xs text-muted-foreground">{item.detail}</p> : null}
        </li>
      ))}
    </ol>
  );
}

/** A compact list row: title and subtitle on the left, value or time on the right. */
export function ListRow({
  title,
  subtitle,
  right,
  badge,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  right?: ReactNode;
  badge?: ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 rounded-xl border border-border/60 bg-card-muted/40 px-3.5 py-3 text-sm">
      <div className="min-w-0">
        <p className="break-words font-semibold">{title}</p>
        {subtitle ? <p className="mt-0.5 break-words text-xs text-muted-foreground">{subtitle}</p> : null}
      </div>
      <div className="flex flex-col items-end gap-1 text-right text-xs text-muted-foreground">
        {badge}
        {right}
      </div>
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* Confirm dialog                                                      */
/* ------------------------------------------------------------------ */

/** Asks before a sensitive action. Esc and Cancel close it. Focus stays inside while it is open. */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  danger = false,
  busy = false,
  disabled = false,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  /** Something the person must fill in first. */
  disabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open && typeof el.showModal === 'function') el.showModal();
    if (!open && el.open && typeof el.close === 'function') el.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby="confirm-title"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      className="m-auto w-[min(92vw,26rem)] rounded-3xl border border-border bg-card p-0 text-foreground shadow-2xl backdrop:bg-navy-950/60"
    >
      {open ? (
        <div className="space-y-4 p-6">
          <div className="space-y-1.5">
            <h2 id="confirm-title" className="text-lg font-extrabold tracking-tight">
              {title}
            </h2>
            {description ? <div className="text-sm text-muted-foreground">{description}</div> : null}
          </div>
          {children}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
              {cancelLabel}
            </Button>
            <Button
              type="button"
              variant="primary"
              loading={busy}
              disabled={disabled}
              onClick={onConfirm}
              className={danger ? 'from-danger to-danger text-surface border-danger' : undefined}
            >
              {confirmLabel}
            </Button>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}

/** Wraps rows of action buttons with a small heading, so actions read as one labelled group. */
export function ActionGroup({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div>
        <h3 className="text-sm font-bold">{title}</h3>
        {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}
