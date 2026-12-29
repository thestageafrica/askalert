import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls: { url: string; headers: Record<string, string> }[] = [];
let session: { access_token: string } | null = null;
let uploadStatus = 200;
const rpc = vi.fn(async (fn: string) => ({ data: fn === 'club_image_start' ? { image_id: 'i1', path: 'product/i1.jpg' } : { ok: true }, error: null }));

vi.mock('@askalert/db', async (original) => ({
  ...(await original<typeof import('@askalert/db')>()),
  tryCreateAuthBrowserClient: () => ({ rpc, auth: { getSession: async () => ({ data: { session } }) } }),
}));

class FakeRequest {
  status = 0;
  upload: { onprogress?: unknown } = {};
  onload: () => void = () => undefined;
  private call = { url: '', headers: {} as Record<string, string> };
  open(_method: string, url: string) { this.call.url = url; }
  setRequestHeader(name: string, value: string) { this.call.headers[name] = value; }
  send() { calls.push(this.call); this.status = uploadStatus; this.onload(); }
}

const { uploadClubImage } = await import('./club-media');
const picture = () => new File(['x'], 'a.jpg', { type: 'image/jpeg' });

describe('Ivy Club picture upload', () => {
  beforeEach(() => {
    calls.length = 0;
    rpc.mockClear();
    session = { access_token: 'token' };
    uploadStatus = 200;
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.test');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
    vi.stubGlobal('XMLHttpRequest', FakeRequest);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('sends the picture to storage for a signed-in admin, then hands it over for the check', async () => {
    expect(await uploadClubImage('product', 'p1', picture(), () => undefined)).toBeNull();
    expect(calls).toEqual([{ url: 'https://project.test/storage/v1/object/club-media/product/i1.jpg', headers: { authorization: 'Bearer token', apikey: 'anon', 'content-type': 'image/jpeg' } }]);
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(['club_image_start', 'club_image_submit']);
  });
  it('asks for a sign-in only without a session, and does not submit a picture that did not arrive', async () => {
    session = null;
    expect(await uploadClubImage('product', 'p1', picture(), () => undefined)).toBe('Sign in required.');
    session = { access_token: 'token' };
    uploadStatus = 400;
    expect(await uploadClubImage('product', 'p1', picture(), () => undefined)).toContain('did not arrive');
    expect(rpc.mock.calls.some((c) => c[0] === 'club_image_submit')).toBe(false);
  });
});
