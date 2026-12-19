import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NEUTRAL_COPY, stagedCopy } from '@askalert/core';
import { fetchStagedWording, resetStagedWordingForTests } from './staged-wording';

const client = (result: { data: unknown; error: unknown } | Error) => ({
  rpc: vi.fn(async () => {
    if (result instanceof Error) throw result;
    return result;
  }),
});

beforeEach(() => resetStagedWordingForTests());

describe('the web staged wording helper', () => {
  it('the first paint is the neutral wording; the staged dictionary needs a true answer', async () => {
    // What the first render and the static build use before any answer: the neutral dictionary.
    expect(stagedCopy(false).payBadge).toBe(NEUTRAL_COPY.payBadge);
    expect(stagedCopy(true).payBadge).not.toBe(NEUTRAL_COPY.payBadge);
    expect(await fetchStagedWording(client({ data: true, error: null }))).toBe(true);
  });

  it('shows neutral on false', async () => {
    expect(await fetchStagedWording(client({ data: false, error: null }))).toBe(false);
  });

  it('shows neutral on a fetch failure: an error, a thrown error, no client, or an odd answer', async () => {
    expect(await fetchStagedWording(client({ data: null, error: { code: '42501' } }))).toBe(false);
    resetStagedWordingForTests();
    expect(await fetchStagedWording(client(new Error('network')))).toBe(false);
    resetStagedWordingForTests();
    expect(await fetchStagedWording(null)).toBe(false);
    resetStagedWordingForTests();
    expect(await fetchStagedWording(client({ data: 'true', error: null }))).toBe(false);
    resetStagedWordingForTests();
    expect(await fetchStagedWording(client({ data: { enabled: true }, error: null }))).toBe(false);
  });

  it('asks once per session and keeps the answer in memory', async () => {
    const c = client({ data: true, error: null });
    const [a, b] = await Promise.all([fetchStagedWording(c), fetchStagedWording(c)]);
    expect(await fetchStagedWording(c)).toBe(true);
    expect([a, b]).toEqual([true, true]);
    expect(c.rpc).toHaveBeenCalledTimes(1);
    expect(c.rpc).toHaveBeenCalledWith('public_staged_wording_enabled');
  });

  it('writes nothing to browser storage', async () => {
    const set = vi.fn();
    vi.stubGlobal('localStorage', { setItem: set, getItem: vi.fn() });
    vi.stubGlobal('sessionStorage', { setItem: set, getItem: vi.fn() });
    await fetchStagedWording(client({ data: true, error: null }));
    expect(set).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
