import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_VERIFICATION_SETTINGS,
  describeRuleError,
  loadPresenceRules,
  loadVerificationSettings,
  parseVerificationSettings,
  savePresenceChecks,
  saveVerificationSetting,
  type VerificationRulesClient,
} from './verification-rules';

type Rows = Record<string, { data: unknown; error: { message: string } | null }>;

function fakeClient(rows: Rows, rpcError: string | null = null) {
  const rpc = vi.fn(async () => ({
    data: null,
    error: rpcError ? { message: rpcError } : null,
  }));
  const client: VerificationRulesClient = {
    from: (table) => ({
      select: async () => rows[table] ?? { data: [], error: null },
    }),
    rpc,
  };
  return { client, rpc };
}

describe('presence rules', () => {
  it('loads both tables into one lookup', async () => {
    const { client } = fakeClient({
      catalog_category_rules: { data: [{ category_slug: 'security', presence_checks: true }], error: null },
      catalog_service_rules: {
        data: [{ category_slug: 'tutors', service_slug: 'online-lessons', presence_checks: false }],
        error: null,
      },
    });
    const result = await loadPresenceRules(client);
    expect(result).toEqual({
      ok: true,
      value: {
        categories: { security: true },
        services: { 'tutors/online-lessons': false },
      },
    });
  });

  it('says so when a table cannot be read', async () => {
    const { client } = fakeClient({
      catalog_category_rules: { data: null, error: { message: 'boom' } },
    });
    const result = await loadPresenceRules(client);
    expect(result.ok).toBe(false);
  });

  it('rejects rows that look wrong', async () => {
    const { client } = fakeClient({
      catalog_category_rules: { data: [{ category_slug: 3 }], error: null },
    });
    const result = await loadPresenceRules(client);
    expect(result.ok).toBe(false);
  });

  it('saves through the set_presence_checks function', async () => {
    const { client, rpc } = fakeClient({});
    const result = await savePresenceChecks(client, {
      categorySlug: 'tutors',
      serviceSlug: 'home-lessons',
      value: null,
    });
    expect(result.ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith('set_presence_checks', {
      p_category: 'tutors',
      p_service: 'home-lessons',
      p_value: null,
    });
  });

  it('shows a plain message when the role is not allowed', async () => {
    const { client } = fakeClient({}, 'not_authorised');
    const result = await savePresenceChecks(client, {
      categorySlug: 'security',
      serviceSlug: null,
      value: false,
    });
    expect(result).toEqual({ ok: false, error: 'Your role cannot change this.' });
  });
});

describe('verification settings', () => {
  it('defaults to off, kill switch off, and manual', () => {
    expect(parseVerificationSettings([])).toEqual(DEFAULT_VERIFICATION_SETTINGS);
    expect(parseVerificationSettings('nonsense')).toEqual(DEFAULT_VERIFICATION_SETTINGS);
    expect(DEFAULT_VERIFICATION_SETTINGS).toEqual({
      identityCheckEnabled: false,
      identityKillSwitch: false,
      faceCheckMode: 'manual',
    });
  });

  it('reads saved values and ignores bad ones', () => {
    expect(
      parseVerificationSettings([
        { key: 'verification.identity_check_enabled', value: { enabled: true } },
        { key: 'verification.identity_kill_switch', value: { enabled: true } },
        { key: 'verification.face_check_mode', value: { mode: 'wild' } },
        { key: 'other', value: 1 },
      ]),
    ).toEqual({ identityCheckEnabled: true, identityKillSwitch: true, faceCheckMode: 'manual' });
  });

  it('loads from app_settings', async () => {
    const { client } = fakeClient({
      app_settings: {
        data: [{ key: 'verification.identity_check_enabled', value: { enabled: true } }],
        error: null,
      },
    });
    const result = await loadVerificationSettings(client);
    expect(result).toEqual({
      ok: true,
      value: { identityCheckEnabled: true, identityKillSwitch: false, faceCheckMode: 'manual' },
    });
  });

  it('saves each setting in the shape the database expects', async () => {
    const { client, rpc } = fakeClient({});
    await saveVerificationSetting(client, { key: 'verification.identity_check_enabled', enabled: true });
    await saveVerificationSetting(client, { key: 'verification.identity_kill_switch', enabled: true });
    await saveVerificationSetting(client, { key: 'verification.face_check_mode', mode: 'manual' });
    expect(rpc).toHaveBeenNthCalledWith(1, 'set_verification_setting', {
      p_key: 'verification.identity_check_enabled',
      p_value: { enabled: true },
    });
    expect(rpc).toHaveBeenNthCalledWith(2, 'set_verification_setting', {
      p_key: 'verification.identity_kill_switch',
      p_value: { enabled: true },
    });
    expect(rpc).toHaveBeenNthCalledWith(3, 'set_verification_setting', {
      p_key: 'verification.face_check_mode',
      p_value: { mode: 'manual' },
    });
  });

  it('explains refusals in plain English', async () => {
    const { client } = fakeClient({}, 'auto_not_built');
    const result = await saveVerificationSetting(client, {
      key: 'verification.face_check_mode',
      mode: 'auto',
    });
    expect(result).toEqual({ ok: false, error: 'Automatic face matching is not built yet.' });
    expect(describeRuleError('weird')).toBe('We could not save that. Please try again.');
  });
});
