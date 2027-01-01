'use client';

/**
 * Website, SEO (H24 E): the words search engines and share previews show for the public pages, the proof tags, analytics, and a
 * list of what is wrong now, read from the real pages. Super and operations admins edit; only a super admin turns it on.
 */
import { useCallback, useEffect, useState } from 'react';
import { Button, Input, cn } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import { contentUrl, uploadContent } from '../lib/content-media';
import { PUBLIC_SITE, SEO_PAGES, draftOf, findings, healthSchema, proofOf, seoProblem, seoSchema, type Finding, type SeoDraft, type SeoHealth, type SiteSeo } from '../lib/site-seo';
import { adminBrowserClient } from '../lib/supabase-browser';
import { ErrorState, LoadingRows, Notice, Panel, StatusBadge } from './admin-ui';

const LOW = { title: 30, description: 70 };
function Count({ now, best, max }: { now: number; best: number; max: number }) {
  const low = best > 100 ? LOW.description : LOW.title;
  const words = now === 0 ? 'Empty: the built-in words are used.' : now > best ? `${now} letters. Google cuts it at about ${best}.` : now < low ? `${now} letters. There is room for more.` : `${now} letters. Good.`;
  return <span className="block space-y-1"><span className="block h-1.5 overflow-hidden rounded-full bg-border" aria-hidden><span className={cn('block h-full rounded-full', now > best ? 'bg-warning' : now < low ? 'bg-chart-2' : 'bg-success')} style={{ width: `${Math.min(100, (now / max) * 100)}%` }} /></span><span className="block text-xs text-muted-foreground">{words}</span></span>;
}

function SharePicture({ path, editable, onChange }: { path: string; editable: boolean; onChange: (path: string) => void }) {
  const [said, setSaid] = useState<string | null>(null);
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold text-foreground">Share picture</p>
      {path ? <img src={contentUrl(path)} alt="" className="aspect-[1200/630] w-full max-w-xs rounded-2xl bg-card-muted object-cover" /> : null}
      {editable ? <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-border px-4 text-sm font-semibold text-foreground focus-within:ring-2 focus-within:ring-orange-500">{path ? 'Change' : 'Choose a picture'}
          <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            const client = adminBrowserClient();
            if (!file || !client) return;
            setSaid('Adding…');
            const reply = await uploadContent(client, 'blog', file, 300 * 1024, 'image/jpeg');
            setSaid('problem' in reply ? reply.problem : null);
            if ('path' in reply) onChange(reply.path);
          }} /></label>
        {path ? <Button variant="ghost" onClick={() => onChange('')}>Remove</Button> : null}
      </div> : null}
      <p className="text-xs text-muted-foreground">{said ?? 'Best at 1200 by 630. Empty uses the built-in one.'}</p>
    </div>
  );
}

/** What a search result may look like. */
function Look({ title, description, path }: { title: string; description: string; path: string }) {
  return (
    <div className="rounded-2xl border border-border/60 bg-surface-subtle p-4 dark:bg-navy-900">
      <p className="truncate text-xs text-muted-foreground">{PUBLIC_SITE.replace('https://', '')}{path === '/' ? '' : ` › ${path.replace(/\//g, '')}`}</p>
      <p className="mt-1 break-words text-lg font-semibold text-foreground">{title.length > 60 ? `${title.slice(0, 58)}…` : title}</p>
      <p className="mt-0.5 break-words text-sm text-muted-foreground">{description.length > 158 ? `${description.slice(0, 156)}…` : description}</p>
    </div>
  );
}

export function SeoHealthList({ rows }: { rows: Finding[] }) {
  if (rows.length === 0) return <Notice tone="success">Every public page and post has what search engines need.</Notice>;
  return <ul className="divide-y divide-border/60">{rows.map((row) => <li key={`${row.where}${row.words}`} className="flex items-start gap-3 py-2.5 text-sm"><StatusBadge tone={row.level === 'fix' ? 'warning' : 'info'}>{row.level === 'fix' ? 'Fix' : 'Look'}</StatusBadge><span className="min-w-0"><b className="block break-all text-foreground">{row.where}</b><span className="block text-muted-foreground">{row.words}</span></span></li>)}</ul>;
}

const FAILS: [string, string][] = [['word_not_allowed', 'The text has a word that our wording rules do not allow. Say it another way.'], ['seo_invalid', 'One of the boxes is not right yet. Look at the red words.'], ['not_authorised', 'Your role cannot change this.']];

export function SiteSeoPanel() {
  const [seo, setSeo] = useState<SiteSeo | null | undefined>(undefined);
  const [draft, setDraft] = useState<SeoDraft | null>(null);
  const [health, setHealth] = useState<SeoHealth | null | undefined>(undefined);
  const [page, setPage] = useState<(typeof SEO_PAGES)[number]>(SEO_PAGES[0]);
  const [said, setSaid] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const check = useCallback(async () => {
    setHealth(undefined);
    const raw: unknown = await fetch(`${PUBLIC_SITE}/seo/health.json`, { cache: 'no-store' }).then((res) => (res.ok ? res.json() : null)).catch(() => null);
    const parsed = healthSchema.safeParse(raw);
    setHealth(parsed.success ? parsed.data : null);
  }, []);
  const load = useCallback(async () => {
    const client = adminBrowserClient();
    const reply = client ? await adminRpc(client, 'admin_site_seo') : null;
    const parsed = seoSchema.safeParse(reply?.data);
    setSeo(parsed.success ? parsed.data : null);
    if (parsed.success) setDraft(draftOf(parsed.data));
  }, []);
  useEffect(() => { void load(); void check(); }, [load, check]);
  if (seo === undefined) return <LoadingRows rows={6} label="Loading the SEO settings" />;
  if (!seo || !draft) return <ErrorState message="The SEO settings did not load." onRetry={() => void load()} />;

  const was = draftOf(seo);
  const changed = (Object.keys(was) as (keyof SeoDraft)[]).filter((key) => JSON.stringify(was[key]) !== JSON.stringify(draft[key]));
  const wrong = (['title_template', 'google_verification', 'bing_verification', 'analytics_id', 'indexnow_key'] as const).some((key) => seoProblem(key, draft[key]));
  const own = draft.pages[page.key] ?? {};
  const setOwn = (more: Partial<typeof own>) => setDraft({ ...draft, pages: { ...draft.pages, [page.key]: { ...own, ...more } } });
  const real = health?.pages.find((one) => one.key === page.key);
  const title = own.title ? (page.key === 'home' ? own.title : draft.title_template.replace('%s', () => own.title!)) : real?.title ?? page.label;
  const box = (key: 'google_verification' | 'bing_verification' | 'analytics_id' | 'indexnow_key', label: string, hint: string) => <Input label={label} disabled={!seo.can_edit} value={draft[key]} hint={hint} error={seoProblem(key, draft[key]) ?? undefined} onChange={(event) => setDraft({ ...draft, [key]: key.endsWith('verification') ? proofOf(event.target.value) : event.target.value.trim() })} />;

  const save = async () => {
    const client = adminBrowserClient();
    if (!client) return;
    setBusy(true);
    const { error } = await adminRpc(client, 'admin_save_site_seo', { p: Object.fromEntries(changed.map((key) => [key, draft[key]])) });
    setBusy(false);
    if (error) return setSaid({ tone: 'danger', text: FAILS.find(([code]) => error.message.includes(code))?.[1] ?? 'It was not saved. Check your connection and try again.' });
    setSaid({ tone: 'success', text: seo.on ? 'Saved. The public site shows it within 5 minutes.' : 'Saved. Nothing changes on the public site until SEO settings are turned on below.' });
    await load();
  };
  const flip = async (key: string, on: boolean, words: string) => {
    const client = adminBrowserClient();
    if (!client) return;
    setBusy(true);
    const { error } = await adminRpc(client, 'admin_set_feature_switch', { p_key: key, p_enabled: on, p_reason: reason.trim() });
    setBusy(false);
    setSaid(error ? { tone: 'danger', text: 'That switch could not be changed.' } : { tone: 'success', text: `${words} ${on ? 'on' : 'off'}. The public site follows within 5 minutes.` });
    if (!error) setReason('');
    await load();
  };
  const field = 'w-full rounded-xl border border-border bg-surface p-3 text-base font-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 dark:bg-navy-900';

  return (
    <div className="space-y-4">
      {said ? <Notice tone={said.tone}>{said.text}</Notice> : null}
      <Panel title="SEO health" description="Read from the real public pages now, and from your published posts." actions={<Button variant="secondary" onClick={() => void check()}>Check again</Button>}>
        {health === undefined ? <LoadingRows rows={3} label="Checking the public pages" /> : health === null ? <Notice tone="warning">The public site did not answer this check. It works once this version of the website is deployed.</Notice> : <SeoHealthList rows={findings(health, seo.blog_on ? seo.posts : [])} />}
      </Panel>

      <Panel title="Switches" description="Both start off. Only a super admin can change them, with a reason of 5 characters or more.">
        <ul className="space-y-2">
          {[{ key: 'site_seo_enabled', label: 'Use these SEO settings on the public site', on: seo.on, ready: true }, { key: 'site_analytics_enabled', label: 'Google Analytics', on: seo.analytics_on, ready: seo.analytics_id !== '' }].map((row) => (
            <li key={row.key} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3"><span className="text-sm font-semibold">{row.label}{row.ready ? '' : <span className="block text-xs font-normal text-muted-foreground">Save an id first.</span>}</span>
              <span className="flex items-center gap-2"><StatusBadge status={row.on ? 'active' : 'off'}>{row.on ? 'On' : 'Off'}</StatusBadge>{seo.is_super ? <Button variant="secondary" disabled={busy || reason.trim().length < 5 || (!row.on && !row.ready)} onClick={() => void flip(row.key, !row.on, row.label)}>{row.on ? 'Turn off' : 'Turn on'}</Button> : null}</span></li>
          ))}
        </ul>
        {seo.is_super ? <div className="mt-3"><Input label="Reason for the change" value={reason} maxLength={200} onChange={(event) => setReason(event.target.value)} /></div> : null}
      </Panel>

      <Panel title="Each page">
        <div className="space-y-4">
          <div role="group" aria-label="Page" className="flex flex-wrap gap-2">{SEO_PAGES.map((one) => <button key={one.key} type="button" aria-pressed={page.key === one.key} onClick={() => setPage(one)} className={cn('min-h-11 rounded-full border px-4 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500', page.key === one.key ? 'border-orange-500 bg-orange-500/15' : 'border-border')}>{one.label}</button>)}</div>
          <Look title={title} description={own.description || (page.key === 'home' && draft.description) || real?.description || 'The description shows here.'} path={page.path} />
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="space-y-4">
              <div className="space-y-2"><Input label="Title" disabled={!seo.can_edit} value={own.title ?? ''} maxLength={100} placeholder={real?.title} onChange={(event) => setOwn({ title: event.target.value })} /><Count now={own.title ? title.length : 0} best={60} max={100} /></div>
              <label className="block space-y-2 text-sm font-semibold text-foreground">Description<textarea rows={3} disabled={!seo.can_edit} maxLength={200} value={own.description ?? ''} placeholder={real?.description} onChange={(event) => setOwn({ description: event.target.value })} className={field} /><Count now={(own.description ?? '').length} best={155} max={200} /></label>
            </div>
            <SharePicture path={own.share_image ?? ''} editable={seo.can_edit} onChange={(share_image) => setOwn({ share_image })} />
          </div>
        </div>
      </Panel>

      <Panel title="For every page">
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="space-y-4">
            <Input label="Title pattern" disabled={!seo.can_edit} value={draft.title_template} maxLength={60} hint="%s is the title of the page. The homepage uses its own title as it is." error={seoProblem('title_template', draft.title_template) ?? undefined} onChange={(event) => setDraft({ ...draft, title_template: event.target.value })} />
            <label className="block space-y-2 text-sm font-semibold text-foreground">Site description<textarea rows={3} disabled={!seo.can_edit} maxLength={200} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} className={field} /><Count now={draft.description.length} best={155} max={200} /></label>
          </div>
          <SharePicture path={draft.share_image} editable={seo.can_edit} onChange={(share_image) => setDraft({ ...draft, share_image })} />
        </div>
      </Panel>

      <Panel title="Google, Bing and analytics" description="docs/SEO_GUIDE.md says where to find each code, click by click.">
        <div className="grid gap-4 sm:grid-cols-2">
          {box('google_verification', 'Google Search Console code', 'Paste the whole tag or only its code.')}
          {box('bing_verification', 'Bing Webmaster code', 'Paste the whole tag or only its code.')}
          {box('analytics_id', 'Google Analytics id', 'Used only while its switch is on. No cookies are set.')}
          <div className="space-y-2">{box('indexnow_key', 'IndexNow key', 'Tells Bing about a new post at once. Empty turns it off.')}{seo.can_edit && !draft.indexnow_key ? <Button variant="ghost" onClick={() => setDraft({ ...draft, indexnow_key: crypto.randomUUID().replace(/-/g, '') })}>Make a key</Button> : null}</div>
        </div>
      </Panel>

      {seo.can_edit ? <div className="sticky bottom-3 flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-3 shadow-sm"><Button disabled={busy || changed.length === 0 || wrong} onClick={() => void save()}>{changed.length ? 'Save changes' : 'No change to save'}</Button>{changed.length ? <Button variant="ghost" onClick={() => setDraft(was)}>Undo changes</Button> : null}</div> : <Notice tone="info">You can read this page, not change it.</Notice>}
    </div>
  );
}
