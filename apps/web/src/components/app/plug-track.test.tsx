import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { InviteFriendCard, PlugBanner, PlugBannerView } from './plug-parts';
import { ToastProvider } from '@askalert/ui';
import { PlugInviteView, type Invite } from './plug-invite';
import { PlugTrackBody } from './plug-track-view';
import { friendPill, heroLine, rewardAmount, stepLine, stepRules, summary } from '../../lib/plug/summary';
import { inviteMessage } from '../../lib/plug/my-code';
import { trackSchema, type Track, type TrackReward, type TrackStep } from '../../lib/plug/track';

const NOW = Date.parse('2027-01-01T10:00:00Z');
const reward = (status: TrackReward['status'], amount: number, date: string | null = null, kind: TrackReward['kind'] = 'CREDIT', left = status === 'earned' ? amount : 0): TrackReward =>
  ({ text: '₦ credit', status, date, new: false, kind, amount_minor: amount, left_minor: left });
const steps: TrackStep[] = [
  { step: 1, needs: 'verified', need: 1, have: 1, status: 'done', rewards: [reward('earned', 20_000, '2027-03-30T10:00:00Z')] },
  { step: 2, needs: 'active', need: 1, have: 0, status: 'in_progress', rewards: [reward('in_progress', 30_000)] },
  { step: 3, needs: 'active', need: 3, have: 0, status: 'locked', rewards: [reward('locked', 100_000)] },
  { step: 4, needs: 'cleared', need: 1, have: 0, status: 'locked', rewards: [reward('locked', 100_000, null, 'STARTER_DISCOUNT')] },
];
const track: Track = {
  on: true, next: 2, paused: false, budget_used: false, share_name: false, invited: false, share_text: 'Use my code {code} or this link: {link}', reward_days: 90, wait_days: 7, steps,
  friends: [{ n: 2, status: 'JOINED', name: null, joined_at: '2026-12-29T10:00:00Z', checking: false }, { n: 1, status: 'CLEARED', name: 'Ngozi', joined_at: '2026-12-28T10:00:00Z', checking: false }],
};
const nothing = () => undefined;
const invite: Invite = { state: 'ready', code: 'K7M3QAB9', message: 'Join me', panel: null, busy: false, setPanel: nothing, copy: nothing, share: nothing, renew: nothing };
const body = (over: Partial<Track> = {}) => renderToStaticMarkup(<ToastProvider><PlugTrackBody track={{ ...track, ...over }} mode="buyer" invite={invite} now={NOW} onShareName={nothing} /></ToastProvider>);

describe('Plug Track screens', () => {
  it('the top card adds up credit only, and its bar has a text for a screen reader', () => {
    const html = body();
    expect(html).toContain('aria-valuetext="1 of 4 steps done"');
    expect(html).toContain('₦200');
    expect(html).toContain('₦1,300 more to unlock · use it by 30 March 2027');
    expect(html).toContain('Credit is not cash and expires on the date shown');
  });

  it('adds up used, ending and ended credit, and never counts money off a plan as credit', () => {
    const one = (r: TrackReward) => summary([{ ...steps[0]!, rewards: [r] }, steps[3]!], NOW);
    expect(one(reward('earned', 20_000, '2027-03-30T10:00:00Z', 'CREDIT', 5_000))).toMatchObject({ earned: 20_000, left: 5_000, toUnlock: 0, warning: null });
    expect(heroLine(one(reward('earned', 20_000, '2027-03-30T10:00:00Z', 'CREDIT', 5_000)))).toBe('₦50 still to use · use it by 30 March 2027');
    expect(one(reward('used', 20_000))).toMatchObject({ earned: 20_000, left: 0, useBy: null });
    expect(one(reward('earned', 20_000, '2027-01-10T10:00:00Z')).warning).toBe('₦200 ends on 10 January 2027. Use it before then.');
    expect(one(reward('expired', 20_000, '2026-12-20T10:00:00Z'))).toMatchObject({ earned: 0, warning: 'A reward of ₦200 ended on 20 December 2026.' });
    expect(rewardAmount(reward('locked', 100_000, null, 'STARTER_DISCOUNT'))).toBe('₦1,000 off');
    expect(rewardAmount(reward('locked', 1, null, 'STARTER_PLAN'))).toBe('Free month');
  });

  it('names a friend only when the server gives a name, and reminds only the ones who just joined', () => {
    const html = body();
    for (const text of ['Friend 2', 'Ngozi', '2 invited', 'Joined 29 Dec', 'Waiting to use AskAlert', 'Counted']) expect(html).toContain(text);
    expect(html.match(/>Remind them</g)).toHaveLength(1);
    expect(friendPill({ status: 'REVERSED', checking: false })).toMatchObject({ text: 'Not counted', why: expect.any(String) });
    expect(friendPill({ status: 'ACTIVE', checking: true }).text).toBe('Being checked');
  });

  it('has a plain line for each step, with the real date and the real rule', () => {
    const with_ = (status: TrackReward['status'], date: string | null = null) => stepLine({ ...steps[0]!, rewards: [reward(status, 1, date)] });
    expect([with_('earned', '2027-03-30T10:00:00Z'), with_('used'), with_('expired', '2026-12-20T10:00:00Z'), with_('waiting', '2027-01-05T09:00:00Z')])
      .toEqual(['Done · use by 30 March 2027', 'Done · used', 'Done · ended on 20 December 2026', 'Waiting to clear on 5 January 2027']);
    expect(steps.slice(1).map(stepLine)).toEqual(['In progress', 'Unlocks when 3 friends have used AskAlert', 'Unlocks when 1 friend has finished a paid job']);
    expect(stepRules(steps[2]!, track).join(' ')).toMatch(/3 friends must join.*7 days after.*90 days to use it.*taken back/);
  });

  it('says when invites are paused, the budget is used up, there are no friends or every step is done', () => {
    const paused = body({ paused: true });
    expect(paused).toContain('New invites are paused');
    expect(paused).not.toContain('Get a new code');
    expect(body({ budget_used: true })).toContain('budget is used up');
    expect(body({ friends: [] })).toContain('No friends yet');
    expect(body({ steps: steps.map((step) => ({ ...step, status: 'done', rewards: [reward('used', 1)] })) })).toContain('You reached every reward');
  });

  it('the name switch is a real switch', () => {
    expect(body()).toMatch(/role="switch" aria-checked="false"/);
    expect(body({ share_name: true })).toMatch(/role="switch" aria-checked="true"/);
  });

  it('the banner has the step, one Open button and a way to hide it', () => {
    const html = renderToStaticMarkup(<PlugBannerView banner={{ on: true, step: 2, total: 5, needs: 'active', have: 0, need: 1 }} mode="vendor" onHide={() => undefined} />);
    expect(html).toContain('step 2 of 5');
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain('/vendor/plug/');
    expect(html).toContain('Hide Plug Track for 7 days');
  });

  it('shows nothing until the server says so, and reads an off answer', () => {
    expect(renderToStaticMarkup(<PlugBanner mode="buyer" />)).toBe('');
    expect(renderToStaticMarkup(<InviteFriendCard moment="job" ready />)).toBe('');
    expect(trackSchema.parse({ on: false })).toEqual({ on: false });
  });

  it('the invite card has every action, and the code and link go into the words staff wrote', () => {
    const html = renderToStaticMarkup(<PlugInviteView invite={invite} />);
    for (const label of ['Invite friends', 'WhatsApp', 'Copy link', 'Show QR', 'Get a new code']) expect(html).toContain(`${label}</`);
    expect(html).toContain('Copy your code, K 7 M 3 Q A B 9');
    expect(inviteMessage(track.share_text, 'K7M3QAB9')).toBe('Use my code K7M3QAB9 or this link: https://www.askalert.com/p/K7M3QAB9');
  });

  it('the wording check fails when a banned word is put on these screens', () => {
    const root = mkdtempSync(join(tmpdir(), 'copy-lint-'));
    const lint = (file: string, text: string) => {
      mkdirSync(join(root, 'apps/web/src/lib/plug'), { recursive: true });
      mkdirSync(join(root, 'apps/web/src/components/app'), { recursive: true });
      writeFileSync(join(root, file), `export const a = '${text}';\n`);
      try {
        execFileSync(process.execPath, [join(__dirname, '../../../../../scripts/copy-lint.mjs')], { env: { ...process.env, COPY_LINT_ROOT: root }, stdio: 'pipe' });
        return 'ok';
      } catch {
        return 'refused';
      } finally {
        rmSync(join(root, file));
      }
    };
    try {
      expect(lint('apps/web/src/lib/plug/a.ts', 'Your friend finished a job')).toBe('ok');
      expect(lint('apps/web/src/lib/plug/a.ts', 'Turn it into cash today')).toBe('refused');
      expect(lint('apps/web/src/components/app/plug-hero.tsx', 'Credit is not cash and expires on the date shown')).toBe('ok');
      expect(lint('apps/web/src/components/app/plug-hero.tsx', 'Credit is not cash and expires on the date shown, or take cash')).toBe('refused');
      expect(lint('apps/web/src/components/app/plug-parts.tsx', 'Withdraw your reward')).toBe('refused');
      expect(lint('apps/web/src/components/app/other.tsx', 'A guaranteed reward for you')).toBe('refused');
      expect(lint('apps/web/src/components/app/other.tsx', 'Pay in cash')).toBe('ok');
      expect(lint('apps/web/src/components/app/other.tsx', 'You will win a phone')).toBe('refused');
      expect(lint('apps/web/src/components/app/prize-card.tsx', 'You are a winner')).toBe('refused');
      expect(lint('apps/web/src/components/app/prize-card.tsx', 'We hold your prize')).toBe('refused');
      expect(lint('apps/web/src/components/app/prize-card.tsx', 'A cash prize')).toBe('ok');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
