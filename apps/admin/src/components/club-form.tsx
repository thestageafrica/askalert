'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { Button } from '@askalert/ui';

/** Asks before leaving while something typed is not saved: closing the tab, or following a link in the app. */
export function useUnsaved(dirty: boolean): void {
  const now = useRef(dirty);
  now.current = dirty;
  useEffect(() => {
    const closing = (event: BeforeUnloadEvent) => {
      if (now.current) event.preventDefault();
    };
    const leaving = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.('a[href]');
      if (!now.current || !link || link.getAttribute('target') === '_blank') return;
      if (!window.confirm('Leave without saving your changes?')) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', closing);
    document.addEventListener('click', leaving, true);
    return () => {
      window.removeEventListener('beforeunload', closing);
      document.removeEventListener('click', leaving, true);
    };
  }, []);
}

export const mayLeave = (dirty: boolean): boolean => !dirty || window.confirm('Leave without saving your changes?');

export function FormSection({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="border-t border-border/60 pt-5 first:border-0 first:pt-0">
      <legend className="float-left w-full text-base font-extrabold">{title}</legend>
      {hint ? <p className="clear-both text-sm text-muted-foreground">{hint}</p> : null}
      <div className="clear-both grid gap-4 pt-3 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

const box = 'w-full rounded-xl border border-border bg-surface px-3 text-base text-navy-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 dark:bg-navy-900 dark:text-surface';

export function LongText({ label, value, onChange, max, hint, rows = 4 }: { label: string; value: string; onChange: (value: string) => void; max: number; hint?: string; rows?: number }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium sm:col-span-2">
      {label}
      <textarea className={`${box} py-2`} rows={rows} value={value} maxLength={max} onChange={(event) => onChange(event.target.value)} />
      <span className="flex justify-between gap-3 text-xs font-normal text-muted-foreground"><span>{hint}</span><span className="tabular-nums">{value.length} / {max}</span></span>
    </label>
  );
}

export function Tick({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return <label className="flex min-h-11 items-center gap-3 text-sm font-medium"><input type="checkbox" className="size-5 accent-orange-500" checked={checked} onChange={(event) => onChange(event.target.checked)} />{label}</label>;
}

/** Rows with the same boxes: specifications, options, questions, checks. */
export function RowsEditor<T extends Record<string, string>>({ label, rows, boxes, blank, onChange, max }: { label: string; rows: T[]; boxes: { key: keyof T & string; label: string; wide?: boolean }[]; blank: T; onChange: (rows: T[]) => void; max: number }) {
  return (
    <div className="space-y-2 sm:col-span-2">
      <p className="text-sm font-medium">{label}</p>
      {rows.map((row, i) => (
        <div key={i} className="flex items-end gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row">
            {boxes.map((b) => (
              <label key={b.key} className={`flex min-w-0 flex-col gap-1 text-xs text-muted-foreground ${b.wide ? 'flex-[2]' : 'flex-1'}`}>{b.label}
                <input className={`${box} min-h-11`} value={row[b.key]} onChange={(event) => onChange(rows.map((r, n) => (n === i ? { ...r, [b.key]: event.target.value } : r)))} />
              </label>
            ))}
          </div>
          <Button type="button" variant="ghost" className="px-3" aria-label={`Remove row ${i + 1} of ${label}`} onClick={() => onChange(rows.filter((_, n) => n !== i))}>Remove</Button>
        </div>
      ))}
      {rows.length < max ? <Button type="button" variant="secondary" onClick={() => onChange([...rows, blank])}>Add a row</Button> : null}
    </div>
  );
}

/** The bar at the end of a long form: what is wrong, whether anything is unsaved, and Save. */
export function SaveBar({ dirty, busy, errors, label = 'Save', children }: { dirty: boolean; busy: boolean; errors: string[]; label?: string; children?: ReactNode }) {
  return (
    <div className="sticky bottom-2 z-10 space-y-2 rounded-2xl border border-border bg-card p-3 shadow-lg">
      {errors.length ? <div role="alert" className="text-sm"><p className="font-bold">Please correct:</p><ul className="list-disc pl-5">{errors.map((e) => <li key={e}>{e}</li>)}</ul></div> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" loading={busy} disabled={!dirty}>{label}</Button>
        {children}
        <span className="text-sm text-muted-foreground" role="status">{dirty ? 'You have unsaved changes.' : 'Everything is saved.'}</span>
      </div>
    </div>
  );
}
