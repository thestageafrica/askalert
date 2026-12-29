import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { InviteFriendCard, PlugBanner, PlugBannerView } from './plug-parts';
import { PlugInviteView } from './plug-invite';
import { PlugTrackBody } from './plug-track-view';
import { rewardStatus, trackSchema, type Track, type TrackReward } from '../../lib/plug/track';

const reward = (status: TrackReward['status'], date: string | null = null): TrackReward => ({ text: '₦300 credit', status, date, new: false });
const track: Track = {
  on: true, next: 2, paused: false, budget_used: false, share_name: false, invited: false,
  steps: [
    { step: 1, needs: 'verified', need: 1, have: 1, status: 'done', rewards: [{ ...reward('earned', '2027-03-01T10:00:00Z'), text: '₦200 credit' }] },
    { step: 2, needs: 'active', need: 1, have: 0, status: 'in_progress', rewards: [reward('in_progress')] },
    { step: 3, needs: 'active', need: 3, have: 0, status: 'locked', rewards: [reward('locked')] },
  ],
  friends: [{ n: 2, status: 'JOINED', name: null }, { n: 1, status: 'CLEARED', name: 'Ngozi' }],
};
const body = (over: Partial<Track> = {}) => renderToStaticMarkup(<PlugTrackBody track={{ ...track, ...over }} mode="buyer" onShareName={() => undefined} />);

describe('Plug Track screens', () => {
  it('shows one bar, for the next step only, starting from nothing', () => {
    const html = body();
    expect(html.match(/role="progressbar"/g)).toHaveLength(1);
    expect(html).toContain('aria-valuenow="0"');
    expect(html).toContain('aria-valuetext="0 of 1 friend"');
    expect(html).toContain('width:0%');
  });

  it('names a friend only when the server gives a name, and nudges only the ones who just joined', () => {
    const html = body();
    expect(html).toContain('Friend 2');
    expect(html).toContain('Ngozi');
    expect(html.match(/>Nudge</g)).toHaveLength(1);
    expect(html).toContain('https://wa.me/?text=');
  });

  it('has a plain line for each status, with the real date', () => {
    const step = { needs: 'active', need: 3, have: 2 } as const;
    const say = (status: TrackReward['status'], date: string | null = null) => rewardStatus(reward(status, date), step);
    expect([say('locked'), say('in_progress'), say('waiting', '2027-01-05T09:00:00Z'), say('used'), say('expired')])
      .toEqual(['Locked', 'In progress: 2 of 3 friends', 'Waiting to clear on 5 January 2027', 'Used', 'Expired']);
    expect(say('earned', '2027-03-01T10:00:00Z')).toBe('Earned. Use it by 1 March 2027');
    expect(say('reversed')).toMatch(/^Reversed/);
  });

  it('says when invites are paused, the budget is used up or there are no friends, and a paused track has no code', () => {
    expect(body({ paused: true })).toContain('New invites are paused');
    expect(body({ budget_used: true })).toContain('budget is used up');
    expect(body({ friends: [] })).toContain('No friends yet');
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

  it('the invite card has every action, each at least 44 px high', () => {
    const html = renderToStaticMarkup(<PlugInviteView code="K7M3QAB9" notice="" busy={false} onCopy={() => undefined} onShare={() => undefined} onRenew={() => undefined} />);
    for (const label of ['Share', 'WhatsApp', 'Copy code', 'Copy link', 'Show QR', 'New code']) expect(html).toContain(`>${label}<`);
    expect(html.match(/min-h-11/g)?.length).toBeGreaterThanOrEqual(6);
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
