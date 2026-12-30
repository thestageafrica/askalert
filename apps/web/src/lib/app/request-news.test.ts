import { describe, expect, it, vi } from 'vitest';
import { readRequestNews, requestNews } from './request-news';

vi.mock('../supabase-browser', () => ({ webSupabaseEnabled: () => true, webBrowserClient: () => null }));
const id = '11111111-1111-4111-8111-111111111111';

describe('request news', () => {
  it('gives the ids the server names, and null when it cannot be read', async () => {
    expect(await requestNews({ rpc: async () => ({ data: [id], error: null }) })).toEqual([id]);
    expect(await requestNews({ rpc: async () => ({ data: null, error: {} }) })).toBeNull();
  });
  it('reads the news of a real request only', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: null }));
    expect(await readRequestNews(id, { rpc })).toBe(true);
    expect(await readRequestNews('req_shortlet_01', { rpc })).toBe(false);
    expect(rpc.mock.calls).toEqual([['my_request_opened', { p_request_id: id }]]);
  });
});
