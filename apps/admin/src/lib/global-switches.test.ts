import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  STAGED_WORDING_KEY,
  STAGED_WORDING_PHRASE,
  formatChanged,
  parseSwitchStatus,
  PUSH_EVENTS_KEY,
  quietKey,
  savePushEvents,
  saveQuietSwitch,
  saveStagedWording,
  stagedPhraseMatches,
} from './global-switches';
import type { VerificationRulesClient } from './verification-rules';

function client(result: { data?: unknown; error?: string }) {
  const rpc = vi.fn(async () => ({ data: result.data ?? null, error: result.error ? { message: result.error } : null }));
  return { client: { from: () => ({ select: async () => ({ data: [], error: null }) }), rpc } as unknown as VerificationRulesClient, rpc };
}

describe('admin global switches', () => {
  it('defaults: staged wording off, every quiet hours switch on, never changed', () => {
    const status = parseSwitchStatus(null);
    expect(status[STAGED_WORDING_KEY]?.enabled).toBe(false);
    for (const c of ['whatsapp', 'push', 'email'] as const) expect(status[quietKey(c)]?.enabled).toBe(true);
    expect(status[PUSH_EVENTS_KEY]?.enabled).toBe(true);
    expect(formatChanged(status[STAGED_WORDING_KEY]!)).toBe('Never changed.');
  });

  it('reads the state, who changed it and when', () => {
    const status = parseSwitchStatus([{ key: 'quiet_hours_push', enabled: false, changed_by: 'Ada', changed_at: '2026-12-15T10:00:00Z' }]);
    expect(status.quiet_hours_push).toEqual({ enabled: false, changedBy: 'Ada', changedAt: '2026-12-15T10:00:00Z' });
    expect(formatChanged(status.quiet_hours_push!)).toMatch(/Last changed by Ada on .*Lagos time/);
  });

  it('turning the staged wording on needs the exact phrase', () => {
    expect(STAGED_WORDING_PHRASE).toBe('SHOW STAGED PAYOUTS');
    expect(stagedPhraseMatches('SHOW STAGED PAYOUTS')).toBe(true);
    expect(stagedPhraseMatches('  SHOW STAGED PAYOUTS  ')).toBe(true);
    expect(stagedPhraseMatches('show staged payouts')).toBe(false);
    expect(stagedPhraseMatches('SHOW STAGED')).toBe(false);
  });

  it('saves through the one database setter and maps a refusal to plain words', async () => {
    const ok = client({});
    expect(await saveStagedWording(ok.client, true)).toEqual({ ok: true, value: null });
    expect(ok.rpc).toHaveBeenCalledWith('set_staged_wording', { p_enabled: true });
    const refused = client({ error: 'not_authorised' });
    const result = await saveStagedWording(refused.client, true);
    expect(result.ok).toBe(false);
    const quiet = client({ data: 3 });
    expect(await saveQuietSwitch(quiet.client, 'email', false)).toEqual({ ok: true, value: 3 });
    expect(quiet.rpc).toHaveBeenCalledWith('set_quiet_hours_switch', { p_channel: 'email', p_enabled: false });
  });

  it('the push kill switch saves through its one setter and maps a refusal', async () => {
    const ok = client({});
    expect(await savePushEvents(ok.client, false)).toEqual({ ok: true, value: null });
    expect(ok.rpc).toHaveBeenCalledWith('set_push_events_enabled', { p_enabled: false });
    expect((await savePushEvents(client({ error: 'not_authorised' }).client, false)).ok).toBe(false);
  });

  it('the cards carry the required wording and write no payment flag', () => {
    const staged = readFileSync(join(__dirname, '..', 'components', 'staged-wording-panel.tsx'), 'utf8');
    expect(staged).toContain('This changes wording only. It does not turn staged payouts on.');
    expect(staged).toContain("Turn it on only after the payment switches are live,");
    expect(staged).toContain('legal opinion is in hand');
    expect(staged).not.toMatch(/savePaymentProviderSettings|admin_save_payment_provider_settings/);
    const quietPanel = readFileSync(join(__dirname, '..', 'components', 'quiet-hours-panel.tsx'), 'utf8');
    expect(quietPanel).toContain('On: notices wait until 07:00. Off: sent at any hour.');
    expect(quietPanel).toContain('People may be notified at night.');
    const page = readFileSync(join(__dirname, '..', 'app', 'settings', 'page.tsx'), 'utf8');
    expect(page).toContain('<StagedWordingPanel locked={locked} />');
    expect(page).toContain('<QuietHoursPanel locked={locked} />');
    expect(page).toContain('<PushEventsPanel locked={locked} />');
    expect(page.indexOf('<PushEventsPanel')).toBeGreaterThan(page.indexOf('<QuietHoursPanel'));
    const pushPanel = readFileSync(join(__dirname, '..', 'components', 'push-events-panel.tsx'), 'utf8');
    expect(pushPanel).toContain('Only locked messages and the test push still send.');
    expect(pushPanel).toContain('savePushEvents');
  });
});
