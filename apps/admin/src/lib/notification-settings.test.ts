import { describe, expect, it, vi } from 'vitest';
import {
  loadVendorStatusEmail,
  parseVendorStatusEmail,
  saveVendorStatusEmail,
} from './notification-settings';
import type { VerificationRulesClient } from './verification-rules';

function clientWith(options: {
  rows?: unknown;
  loadError?: string;
  rpcError?: string;
}): { client: VerificationRulesClient; rpc: ReturnType<typeof vi.fn> } {
  const rpc = vi.fn(async () => ({
    data: null,
    error: options.rpcError ? { message: options.rpcError } : null,
  }));
  const client: VerificationRulesClient = {
    from: () => ({
      select: async () => ({
        data: options.rows ?? [],
        error: options.loadError ? { message: options.loadError } : null,
      }),
    }),
    rpc,
  };
  return { client, rpc };
}

describe('vendor status email switch', () => {
  it('is off unless the saved value clearly says on', () => {
    expect(parseVendorStatusEmail([])).toBe(false);
    expect(parseVendorStatusEmail(null)).toBe(false);
    expect(parseVendorStatusEmail([{ key: 'notifications.vendor_status_email', value: 'yes' }])).toBe(false);
    expect(parseVendorStatusEmail([{ key: 'notifications.vendor_status_email', value: { enabled: 'true' } }])).toBe(
      false,
    );
    expect(parseVendorStatusEmail([{ key: 'other', value: { enabled: true } }])).toBe(false);
    expect(parseVendorStatusEmail([{ key: 'notifications.vendor_status_email', value: { enabled: true } }])).toBe(
      true,
    );
  });

  it('loads the switch', async () => {
    const { client } = clientWith({
      rows: [{ key: 'notifications.vendor_status_email', value: { enabled: true } }],
    });
    expect(await loadVendorStatusEmail(client)).toEqual({ ok: true, value: true });
  });

  it('says so in plain words when it cannot load', async () => {
    const { client } = clientWith({ loadError: 'boom' });
    expect(await loadVendorStatusEmail(client)).toEqual({
      ok: false,
      error: 'We could not load the email setting.',
    });
  });

  it('saves through the super admin function with the right key', async () => {
    const { client, rpc } = clientWith({});
    expect(await saveVendorStatusEmail(client, true)).toEqual({ ok: true, value: null });
    expect(rpc).toHaveBeenCalledWith('set_notification_setting', {
      p_key: 'notifications.vendor_status_email',
      p_value: { enabled: true },
    });
  });

  it('tells a role that is not allowed that it cannot change this', async () => {
    const { client } = clientWith({ rpcError: 'not_authorised' });
    expect(await saveVendorStatusEmail(client, true)).toEqual({
      ok: false,
      error: 'Your role cannot change this.',
    });
  });
});
