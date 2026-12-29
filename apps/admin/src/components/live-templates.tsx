import { liveFlags, type LiveTemplateRow, type LiveTemplates } from '../lib/live-templates';
import { StatusBadge } from './admin-ui';

/** The live side of one template: status, category, text, and what differs from ours. */
export function LiveTemplate({ row }: { row: LiveTemplateRow | undefined }) {
  if (!row) return null;
  const flags = liveFlags(row);
  return (
    <div className="mt-4 space-y-2 rounded-2xl border border-border/70 bg-surface-subtle p-3 text-xs">
      <p className="font-bold text-foreground">In Meta: {row.live_status ? `${row.live_status}, ${(row.live_category ?? 'category not known').toLowerCase()}` : 'not live'}</p>
      {flags.map((flag) => <p key={flag}><StatusBadge tone={row.category_differs ? 'danger' : 'warning'}>{flag}</StatusBadge></p>)}
      {row.live_status && flags.length === 0 ? <p><StatusBadge tone="success">Same as our text</StatusBadge></p> : null}
      {row.do_not_use ? <p className="font-semibold text-foreground">{row.do_not_use}</p> : null}
      {row.live_body ? <p className="whitespace-pre-wrap leading-relaxed text-muted-foreground">{row.live_body}</p> : null}
      {row.live_status ? <p className="text-muted-foreground">{row.live_buttons === null ? 'Buttons: not known until Sync now.' : `Buttons: ${row.live_buttons.map((b) => b.text).join(', ') || 'none'}.`}</p> : null}
    </div>
  );
}

/** Live in Meta, but nothing in the code sends them. */
export function UnknownLiveTemplates({ data }: { data: LiveTemplates }) {
  return (
    <section aria-label="Live in Meta, not used by code" className="rounded-[1.5rem] border border-border/70 bg-card p-5 sm:p-6">
      <h2 className="text-base font-extrabold text-foreground">Live in Meta, not used by code ({data.unknown.length})</h2>
      <p className="text-xs text-muted-foreground">{data.synced_at ? 'From the last Sync now.' : 'From the list copied from WhatsApp Manager on 29 December 2026. Press Sync now to read Meta itself.'} AskAlert never sends these.</p>
      <ul className="mt-3 space-y-2">
        {data.unknown.map((t) => (
          <li key={`${t.name}:${t.language}`} className="rounded-2xl border border-border p-3 text-xs">
            <p className="break-all font-bold text-foreground">{t.name}</p>
            <p className="text-muted-foreground">{t.status}, {(t.category ?? 'category not known').toLowerCase()}, {t.language}. Not used by code.</p>
            {t.body ? <p className="mt-1 leading-relaxed text-muted-foreground">{t.body}</p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
