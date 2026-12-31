'use client';

/** The weekly Channel post, written from anonymous counts, and a check for a post somebody wrote. Nothing written here is stored. */
import { useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import { channelPost, checkPost, lastWeek, numbersSchema } from '../lib/channel';
import { can } from '../lib/permissions';
import { useAdminStore } from '../lib/admin-store';
import { adminBrowserClient } from '../lib/supabase-browser';
import { Notice, PageHeader, Panel } from './admin-ui';

export function PostCheck() {
  const [text, setText] = useState('');
  const warnings = checkPost(text);
  return (
    <Panel title="Check a post" description="Paste any post before it goes out. This only warns. It is not saved or sent anywhere.">
      <label className="block text-sm font-semibold">
        The post
        <textarea className="mt-1 block min-h-32 w-full rounded-xl border border-border bg-card p-3 font-normal" value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <div role="status" className="mt-3">
        {!text.trim() ? null : warnings.length
          ? <Notice tone="warning"><ul className="space-y-1">{warnings.map((w) => <li key={w}>{w}</li>)}</ul></Notice>
          : <Notice tone="success">Nothing found. Still read it once yourself.</Notice>}
      </div>
    </Panel>
  );
}

export function ChannelPostView() {
  const { role } = useAdminStore();
  const [week] = useState(() => lastWeek(Date.now()));
  const [from, setFrom] = useState(week.from);
  const [to, setTo] = useState(week.to);
  const [busy, setBusy] = useState(false);
  const [post, setPost] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function write() {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    setBusy(true);
    setPost(null);
    const res = await adminRpc(client, 'admin_channel_numbers', { p_from: from, p_to: to });
    setBusy(false);
    const parsed = numbersSchema.safeParse(res.data);
    if (res.error || !parsed.success) {
      return setNotice(res.error?.message.includes('period_invalid') ? 'Choose up to 31 days that are not in the future.' : 'Could not read the numbers.');
    }
    if (!parsed.data.enough) return setNotice('Fewer than 20 requests in these days. That is not enough to post without pointing at somebody.');
    setNotice(null);
    setPost(channelPost(parsed.data, from === week.from && to === week.to));
  }
  async function copy() {
    if (!post) return;
    await navigator.clipboard.writeText(post).then(() => setNotice('Copied.'), () => setNotice('It could not be copied. Select the text and copy it.'));
  }

  if (!can(role, 'admin_channel_numbers')) return <Notice tone="warning">Only a super admin and operations can write Channel posts.</Notice>;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Growth" title="Channel post helper" description="Writes the Monday post from the number of requests. A count under 5 goes with the other services." />
      <Panel title="This week's numbers">
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <Input label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            <Input label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            <Button type="button" className="min-h-11" loading={busy} loadingText="Counting…" onClick={() => void write()}>Write the post</Button>
          </div>
          {notice ? <Notice tone={notice === 'Copied.' ? 'success' : 'warning'}>{notice}</Notice> : null}
          {post ? (
            <>
              <pre className="whitespace-pre-wrap rounded-xl border border-border bg-background p-3 font-sans text-sm">{post}</pre>
              <Button type="button" variant="secondary" className="min-h-11" onClick={() => void copy()}>Copy</Button>
              <p className="text-xs text-muted-foreground">A second person reads a post with numbers before it goes out.</p>
            </>
          ) : null}
        </div>
      </Panel>
      <PostCheck />
    </div>
  );
}
