import { describe, expect, it } from 'vitest';
import { canonicalGuardScript, canonicalRedirect } from '../canonical-host';
import { browserDeviceId, deviceLabel, deviceResultText, type DeviceIdEnv } from './devices';
import { resultFromSend } from '../../../../../supabase/functions/send-test-push/result';

const UA = {
  android: 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.6478.122 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36 Edg/126.0',
  firefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0',
};

describe('device label', () => {
  it('names the browser and system class only, with no version or model', () => {
    expect(deviceLabel(UA.android)).toBe('Chrome on Android');
    expect(deviceLabel(UA.iphone)).toBe('Safari on iPhone');
    expect(deviceLabel(UA.edge)).toBe('Edge on Windows');
    expect(deviceLabel(UA.firefox)).toBe('Firefox on Linux');
    for (const ua of Object.values(UA)) expect(deviceLabel(ua)).not.toMatch(/\d/);
  });
});

function env(host: string, jar: Record<string, string>, store: Record<string, string>): DeviceIdEnv & { cookie: string[] } {
  const cookie: string[] = [];
  let n = 0;
  return {
    cookie,
    host,
    readStore: () => store.id ?? null,
    writeStore: (v) => void (store.id = v),
    readCookie: () => (jar.id ? `other=1; askalert_device=${jar.id}` : ''),
    writeCookie: (v) => {
      cookie.push(v);
      jar.id = v.split(';')[0]!.split('=')[1]!;
    },
    random: () => `00000000-0000-4000-8000-${String((n += 1)).padStart(12, '0')}`,
  };
}

describe('browser device id', () => {
  it('is random, kept, and shared between www and the bare domain through a cookie', () => {
    const jar: Record<string, string> = {};
    const www = env('www.askalert.com', jar, {});
    const id = browserDeviceId(www);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(browserDeviceId(www)).toBe(id);
    expect(www.cookie[0]).toContain('Domain=askalert.com');
    expect(www.cookie[0]).toContain('Secure');
    expect(browserDeviceId(env('askalert.com', jar, {}))).toBe(id);
  });

  it('sets no shared domain on another host', () => {
    const local = env('localhost', {}, {});
    browserDeviceId(local);
    expect(local.cookie[0]).not.toContain('Domain=');
  });
});

describe('canonical host', () => {
  const site = 'https://www.askalert.com';
  it('sends the bare domain to www, keeping path, query and hash', () => {
    expect(canonicalRedirect('https://askalert.com/auth/callback/?a=1#t=2', site)).toBe('https://www.askalert.com/auth/callback/?a=1#t=2');
    expect(canonicalRedirect('http://askalert.com/', site)).toBe('https://www.askalert.com/');
  });
  it('leaves the canonical host, previews and local development alone', () => {
    for (const href of ['https://www.askalert.com/app/', 'https://abc.askalert.pages.dev/', 'http://localhost:3000/', 'https://askalert.com.evil.test/']) {
      expect(canonicalRedirect(href, site)).toBeNull();
    }
  });
  it('the inline script drops the old push subscription before it redirects', async () => {
    const calls: string[] = [];
    const registration = {
      pushManager: { getSubscription: async () => ({ unsubscribe: async () => void calls.push('unsubscribe') }) },
      unregister: async () => void calls.push('unregister'),
    };
    const location = { href: 'https://askalert.com/app/', hostname: 'askalert.com', replace: (url: string) => void calls.push(`to ${url}`) };
    new Function('window', 'location', 'navigator', 'URL', 'setTimeout', canonicalGuardScript(site))(
      {}, location, { serviceWorker: { getRegistrations: async () => [registration] } }, URL, () => 0,
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(calls).toEqual(['unsubscribe', 'unregister', 'to https://www.askalert.com/app/']);
  });
});

describe('test push: each device', () => {
  it('carries each result through, with no endpoint, and words it', () => {
    const result = resultFromSend(200, {
      sent: 1, failed: 0, removed: 1, subscriptionCount: 2,
      devices: [{ id: 'a', outcome: 'sent' }, { id: 'b', outcome: 'removed' }, { id: 'c', outcome: 'x', endpoint: 'https://p' }],
    });
    expect(result.devices).toEqual([{ id: 'a', outcome: 'sent' }, { id: 'b', outcome: 'removed' }]);
    expect(deviceResultText('sent')).toBe('Test sent');
    expect(deviceResultText('failed')).toBe('Test failed');
    expect(deviceResultText('removed')).toBe('Removed: no longer registered');
  });
});
