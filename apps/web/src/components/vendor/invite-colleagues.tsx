'use client';

/** An approved vendor shares up to a few links with colleagues. AskAlert never contacts them and never asks for their number. */
import { useCallback, useEffect, useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { clubCall as call } from '../../lib/app/club';
import { inviteWords, joinLink, myInvitesSchema, type MyInvites } from '../../lib/vendor/vendor-invite';
import { waShare } from '../../lib/plug/my-code';
import { HomeHeading, homeCard, homeRow } from '../app/home-parts';

const words = (slug: string | null) => (slug ?? '').replaceAll('-', ' ').replace(/^./, (c) => c.toUpperCase());

export function InviteColleaguesView({ data, busy, notice, onMake, onCopy }: { data: MyInvites; busy: boolean; notice: string; onMake: (category: string) => void; onCopy: (code: string) => void }) {
  const left = data.max - data.invites.length;
  return (
    <section aria-labelledby="invite-colleagues" className="space-y-3">
      <HomeHeading id="invite-colleagues" title="Know other good vendors?" />
      <div className={cn(homeCard, 'space-y-4 p-4')}>
        <p className="text-sm text-muted-foreground">Invite up to {data.max} colleagues you would trust with a job. Share the link yourself. We do not contact them.</p>
        {data.invites.map((invite) => (
          <div key={invite.code} className={cn(homeRow, 'flex-wrap')}>
            <span className="min-w-0 flex-1 text-sm">
              <span className="block font-bold text-foreground">{words(invite.category)}</span>
              <span className="text-muted-foreground">{invite.approved ? 'Approved' : invite.joined ? 'Signed up' : 'Not used yet'}</span>
            </span>
            {invite.joined ? null : (
              <span className="flex gap-2">
                <Button type="button" variant="secondary" onClick={() => onCopy(invite.code)}>Copy link</Button>
                <Button variant="secondary" href={waShare(inviteWords(invite.code))} target="_blank" rel="noopener noreferrer">WhatsApp</Button>
              </span>
            )}
          </div>
        ))}
        {left > 0 ? (
          <div className="flex flex-wrap gap-2">
            {data.categories.map((c) => <Button key={c} type="button" loading={busy} onClick={() => onMake(c)}>{data.categories.length === 1 ? 'Make an invite link' : `Invite for ${words(c)}`}</Button>)}
          </div>
        ) : null}
        <p role="status" className="text-sm font-semibold text-foreground">{notice}</p>
      </div>
    </section>
  );
}

export function InviteColleagues() {
  const [data, setData] = useState<MyInvites | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    const res = await call('my_vendor_invites');
    const parsed = myInvitesSchema.safeParse(res.data);
    setData(parsed.success ? parsed.data : null);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  if (!data?.open || (data.max === 0 && data.invites.length === 0)) return null;
  const make = async (category: string) => {
    setBusy(true);
    const { error } = await call('vendor_nominate', { p_category: category });
    setBusy(false);
    setNotice(error ? 'We could not make the link. Try again.' : 'Your link is ready to share.');
    if (!error) await load();
  };
  const copy = (code: string) => void navigator.clipboard.writeText(joinLink(code)).then(() => setNotice('Copied.'), () => setNotice('Could not copy. Use WhatsApp instead.'));
  return <InviteColleaguesView data={data} busy={busy} notice={notice} onMake={(c) => void make(c)} onCopy={copy} />;
}
