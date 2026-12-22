import { describe, expect, it } from 'vitest';
import {
  buildProcessJobsRequest,
  formatKoboNgn,
  parseProcessHealthResponse,
  renderTemplatePreview,
  ROLLOUT_CHECKLIST,
} from './whatsapp-templates-admin';
import { publicSupabaseEnv } from '@askalert/db';

describe('whatsapp-templates-admin', () => {
  it('builds process-jobs headers from the same env shape the admin app uses', () => {
    const env = publicSupabaseEnv({
      useSupabase: 'true',
      url: 'https://krrvatcjgytdbsiyvqyh.supabase.co/',
      anonKey: 'anon-test-key',
    });
    const req = buildProcessJobsRequest(env, 'user-access-token');
    expect(req).not.toBeNull();
    expect(req?.url).toBe('https://krrvatcjgytdbsiyvqyh.supabase.co');
    expect(req?.headers.Authorization).toBe('Bearer user-access-token');
    expect(req?.headers.apikey).toBe('anon-test-key');
  });

  it('returns null when there is no signed-in session or no URL', () => {
    const env = publicSupabaseEnv({ useSupabase: 'true', url: 'https://x.supabase.co', anonKey: 'k' });
    expect(buildProcessJobsRequest(env, null)).toBeNull();
    expect(buildProcessJobsRequest(publicSupabaseEnv({}), 'token')).toBeNull();
  });

  it('parses process-jobs health payload into Graph health, rollout, and ops metrics', () => {
    const parsed = parseProcessHealthResponse({
      ok: true,
      health: {
        qualityRating: 'GREEN',
        messagingLimitTier: 'TIER_1K',
        verifiedName: 'AskAlert',
        displayPhoneNumber: '+234 802 604 7303',
      },
      rollout: {
        liveEnabled: true,
        replyMode: 'allowlist',
        allowlistCount: 3,
      },
      ops: {
        lastWebhookAt: '2026-12-04T12:00:00Z',
        outboxSent24h: 14,
        outboxFailed24h: 1,
        deadLetterCount: 0,
      },
    });

    expect(parsed.ok).toBe(true);
    expect(parsed.phoneHealth).toEqual({
      qualityRating: 'GREEN',
      messagingLimitTier: 'TIER_1K',
      verifiedName: 'AskAlert',
      displayPhoneNumber: '+234 802 604 7303',
    });
    expect(parsed.rollout).toEqual({
      liveEnabled: true,
      replyMode: 'allowlist',
      allowlistCount: 3,
    });
    expect(parsed.ops.outboxSent24h).toBe(14);
    expect(parsed.ops.outboxFailed24h).toBe(1);
    expect(parsed.ops.deadLetterCount).toBe(0);
  });

  it('defaults gracefully when health payload is empty or malformed', () => {
    const parsed = parseProcessHealthResponse(null);
    expect(parsed.ok).toBe(false);
    expect(parsed.phoneHealth.qualityRating).toBe('UNKNOWN');
    expect(parsed.phoneHealth.messagingLimitTier).toBe('UNKNOWN');
    expect(parsed.rollout.replyMode).toBe('shadow');
  });

  it('renders template variables and formats kobo in NGN', () => {
    const rendered = renderTemplatePreview(
      'AskAlert vendor status update for {{business_name}}: {{count}} tickets in {{area}}.',
      { business_name: 'Lekki Plumbers', count: '4', area: 'Lekki' },
    );
    expect(rendered).toBe(
      'AskAlert vendor status update for Lekki Plumbers: 4 tickets in Lekki.',
    );
    expect(formatKoboNgn(12500)).toContain('125.00');
  });

  it('exposes the pre-launch rollout checklist items', () => {
    expect(ROLLOUT_CHECKLIST.length).toBeGreaterThanOrEqual(9);
    expect(ROLLOUT_CHECKLIST.some((i) => i.id === 'templates_approved')).toBe(true);
  });
});

describe('vendor copy effective state', () => {
  it('is used only when the switch is on and Meta shows approved', async () => {
    const { vendorCopyEffective, isVendorCopy, vendorCopyOriginalName } = await import('./whatsapp-templates-admin');
    expect(vendorCopyEffective('approved', true).used).toBe(true);
    for (const status of ['draft', 'submitted', 'rejected', 'paused', 'disabled']) {
      expect(vendorCopyEffective(status, true).used).toBe(false);
      expect(vendorCopyEffective(status, true).reason).toContain(status);
    }
    expect(vendorCopyEffective('approved', false).used).toBe(false);
    expect(vendorCopyEffective('approved', false).reason).toContain('switch is off');
    expect(isVendorCopy('askalert_job_price_ready_vendor')).toBe(true);
    expect(isVendorCopy('askalert_job_price_ready')).toBe(false);
    expect(vendorCopyOriginalName('askalert_job_price_ready_vendor')).toBe('askalert_job_price_ready');
  });
});
