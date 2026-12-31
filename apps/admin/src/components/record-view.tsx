'use client';

import { useState } from 'react';
import { Button } from '@askalert/ui';

export type RecordLine = { label: string; value: string };

const words = (key: string): string => {
  const said = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
  return said.charAt(0).toUpperCase() + said.slice(1);
};
const DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

function said(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'None';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string' && DATE.test(value) && !Number.isNaN(Date.parse(value))) {
    return new Date(value).toLocaleString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos' });
  }
  return String(value);
}

/** One line for each value. Values inside values keep the path to them, "Jobs, retried". */
export function recordLines(value: unknown, path = '', depth = 0): RecordLine[] {
  if (value === null || typeof value !== 'object') return [{ label: path || 'Value', value: said(value) }];
  const entries = Object.entries(value);
  if (entries.length === 0) return path ? [{ label: path, value: 'None' }] : [];
  if (Array.isArray(value) && value.every((v) => v === null || typeof v !== 'object')) return [{ label: path || 'Values', value: value.map(said).join(', ') }];
  if (depth >= 3) return [{ label: path, value: JSON.stringify(value) }];
  return entries.flatMap(([key, inner]) => {
    const name = Array.isArray(value) ? String(Number(key) + 1) : words(key);
    return recordLines(inner, path ? `${path}, ${name.charAt(0).toLowerCase()}${name.slice(1)}` : name, depth + 1);
  });
}

const SHOWN = 12;

/** A stored record as a list a person can read. The exact text is one tap away, in a box that scrolls inside itself. */
export function RecordView({ value }: { value: unknown }) {
  const [raw, setRaw] = useState(false);
  const [all, setAll] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const lines = recordLines(value);
  const text = JSON.stringify(value, null, 2) ?? '';
  const copy = () => void navigator.clipboard.writeText(text).then(() => setCopied('Copied'), () => setCopied('Could not copy. Select the text instead.'));
  return (
    <div className="min-w-0 text-xs">
      {lines.length === 0 ? <p className="text-muted-foreground">Nothing recorded.</p> : (
        <dl className="divide-y divide-border/60">
          {(all ? lines : lines.slice(0, SHOWN)).map((line, i) => (
            <div key={`${line.label}:${i}`} className="grid gap-x-3 py-1.5 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
              <dt className="text-muted-foreground">{line.label}</dt>
              <dd className="min-w-0 whitespace-pre-wrap font-medium text-foreground">{line.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="mt-1 flex flex-wrap items-center gap-1">
        {lines.length > SHOWN ? <Button type="button" variant="ghost" className="min-h-11 text-xs" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${lines.length}`}</Button> : null}
        <Button type="button" variant="ghost" className="min-h-11 text-xs" aria-expanded={raw} onClick={() => setRaw(!raw)}>{raw ? 'Hide raw' : 'Show raw'}</Button>
        {raw ? <Button type="button" variant="ghost" className="min-h-11 text-xs" onClick={copy}>Copy</Button> : null}
        {copied ? <span role="status" className="text-muted-foreground">{copied}</span> : null}
      </div>
      {raw ? <pre tabIndex={0} aria-label="Raw record" className="max-h-72 max-w-full overflow-auto rounded-xl border border-border bg-card-muted p-3 font-mono text-[11px] leading-relaxed">{text}</pre> : null}
    </div>
  );
}
