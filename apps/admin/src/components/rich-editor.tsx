'use client';

import { cn } from '@askalert/ui';
import { plainFields, richProblems } from '@askalert/core';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { uploadContent, type ContentKind } from '../lib/content-media';
import { adminBrowserClient } from '../lib/supabase-browser';

const svg = (d: string) => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
type Tool = { label: string; icon: ReactNode; run: () => void };

/** A plain text box with buttons that write the formatting marks. What comes out is always made safe by one renderer. */
export function RichEditor({ label, value, onChange, kind, maxBytes, rows = 8, maxLength, mergeFields = false, insert }: { label: string; value: string; onChange: (next: string) => void; kind: ContentKind; maxBytes: number; rows?: number; maxLength: number; mergeFields?: boolean; /** Filled with a function that writes text at the cursor. */ insert?: RefObject<((text: string) => void) | null> }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<'link' | 'button' | null>(null);
  const [form, setForm] = useState({ words: '', url: '' });
  const [picture, setPicture] = useState<{ file: File; alt: string } | null>(null);

  const put = (make: (chosen: string) => string) => {
    const el = box.current;
    const [from, to] = el ? [el.selectionStart, el.selectionEnd] : [value.length, value.length];
    const text = make(value.slice(from, to));
    onChange(value.slice(0, from) + text + value.slice(to));
    window.requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(from + text.length, from + text.length); });
  };
  useEffect(() => { if (insert) insert.current = (text) => put(() => text); });
  /** A mark at the start of every chosen line. */
  const lines = (mark: string) => {
    const el = box.current;
    const at = el?.selectionStart ?? value.length;
    const from = value.lastIndexOf('\n', at - 1) + 1;
    const to = Math.max(el?.selectionEnd ?? at, at);
    const text = value.slice(from, to).split('\n').map((line, i) => (mark === '1. ' ? `${i + 1}. ` : mark) + line.replace(/^(#{1,3}|[-*>]|\d{1,3}[.)])\s+/, '')).join('\n');
    onChange(value.slice(0, from) + text + value.slice(to));
    window.requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(from + text.length, from + text.length); });
  };
  /** A block of its own, with an empty line on both sides. */
  const block = (text: string) => put(() => `\n\n${text}\n\n`);
  const tools: Tool[] = [
    { label: 'Heading', icon: <b className="text-sm">H</b>, run: () => lines('## ') }, { label: 'Bold', icon: <b className="text-base">B</b>, run: () => put((t) => `**${t || 'bold'}**`) }, { label: 'Italic', icon: <i className="font-serif text-base">I</i>, run: () => put((t) => `*${t || 'italic'}*`) },
    { label: 'List', icon: svg('M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01'), run: () => lines('- ') }, { label: 'Numbered list', icon: <span className="text-xs font-bold">1.</span>, run: () => lines('1. ') }, ...(kind === 'blog' ? [{ label: 'Quote', icon: <span className="text-lg font-bold">”</span>, run: () => lines('> ') }] : []),
    { label: 'Link', icon: svg('M10 13a5 5 0 0 0 7.1 0l3-3a5 5 0 0 0-7.1-7.1l-1.7 1.7M14 11a5 5 0 0 0-7.1 0l-3 3a5 5 0 0 0 7.1 7.1l1.7-1.7'), run: () => { const el = box.current; setForm({ words: el ? value.slice(el.selectionStart, el.selectionEnd) : '', url: '' }); setAsking('link'); } },
    { label: 'Button', icon: svg('M4 8h16a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Zm4 4h8'), run: () => { setForm({ words: '', url: '' }); setAsking('button'); } },
    { label: 'Picture', icon: svg('M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm-1 12 5-5 4 4 3-3 6 6M15 8.5h.01'), run: () => file.current?.click() },
  ];
  const problems = richProblems(mergeFields ? plainFields(value) : value).filter((p) => mergeFields || !p.includes('is not a field'));
  const upload = async () => {
    const client = adminBrowserClient();
    if (!client || !picture) return;
    setBusy(true);
    const reply = await uploadContent(client, kind, picture.file, maxBytes);
    setBusy(false);
    if ('problem' in reply) { setSaid(reply.problem); return; }
    block(`![${picture.alt.trim().replace(/[[\]\n]/g, ' ')}](${reply.path})`);
    setPicture(null);
    setSaid(null);
  };
  const field = 'min-h-11 w-full min-w-0 rounded-xl border border-border bg-surface px-3 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 dark:bg-navy-900';
  const small = 'min-h-11 rounded-full border border-border px-4 text-sm font-semibold text-foreground disabled:opacity-60';
  return (
    <div className="space-y-2">
      <div role="toolbar" aria-label="Formatting" className="flex flex-wrap">{tools.map((tool) => <button key={tool.label} type="button" title={tool.label} aria-label={tool.label} onClick={tool.run} className="flex size-11 items-center justify-center rounded-xl text-muted-foreground hover:bg-surface-subtle hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">{tool.icon}</button>)}</div>
      {asking ? (
        <div className="space-y-2 rounded-2xl border border-border p-3">
          <input aria-label={asking === 'link' ? 'Words to show' : 'Words on the button'} placeholder={asking === 'link' ? 'Words to show' : 'Words on the button'} value={form.words} maxLength={asking === 'link' ? 200 : 60} onChange={(event) => setForm({ ...form, words: event.target.value })} className={field} />
          <input aria-label="Address" placeholder="https://… or /app/plan/" value={form.url} maxLength={500} onChange={(event) => setForm({ ...form, url: event.target.value.trim() })} className={field} />
          <div className="flex gap-2">
            <button type="button" className={small} disabled={!form.words.trim() || richProblems(`[x](${form.url})`).length > 0 || form.url === ''} onClick={() => { const words = form.words.trim().replace(/[[\]\n]/g, ' '); if (asking === 'link') put(() => `[${words}](${form.url})`); else block(`[[${words}]](${form.url})`); setAsking(null); }}>Add</button>
            <button type="button" className={small} onClick={() => setAsking(null)}>Cancel</button>
          </div>
        </div>
      ) : null}
      <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1} aria-label="Choose a picture" onChange={(event) => { const picked = event.target.files?.[0]; if (picked) setPicture({ file: picked, alt: '' }); event.target.value = ''; }} />
      {picture ? (
        <div className="space-y-2 rounded-2xl border border-border p-3">
          <input aria-label="What the picture shows" placeholder="What the picture shows" value={picture.alt} maxLength={200} onChange={(event) => setPicture({ ...picture, alt: event.target.value })} className={field} />
          <div className="flex gap-2"><button type="button" className={small} disabled={busy || picture.alt.trim().length < 3} onClick={() => void upload()}>{busy ? 'Adding…' : 'Add the picture'}</button><button type="button" className={small} onClick={() => setPicture(null)}>Cancel</button></div>
        </div>
      ) : null}
      <textarea ref={box} aria-label={label} placeholder={label} rows={rows} maxLength={maxLength} value={value} onChange={(event) => onChange(event.target.value)} className={cn(field, 'p-3')} />
      {said ? <p role="alert" className="text-sm text-danger">{said}</p> : null}
      {problems.map((problem) => <p key={problem} className="break-words text-sm text-danger">{problem}</p>)}
    </div>
  );
}
