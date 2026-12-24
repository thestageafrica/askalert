import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_GLOBAL_SWITCHES,
  GLOBAL_SWITCHES_TTL_MS,
  loadGlobalSwitches,
  parseGlobalSwitches,
  resetGlobalSwitchesCache,
} from '../../../supabase/functions/_shared/global-switches';

const answer = (over: Record<string, unknown> = {}) => ({ push_events_enabled: true, staged_wording: false, quiet_hours_whatsapp: true, quiet_hours_push: true, quiet_hours_email: true, ...over });

beforeEach(() => resetGlobalSwitchesCache());

describe('the Edge global switches loader', () => {
  it('defaults are staged wording off, every quiet hours switch on and event push on', () => {
    expect(DEFAULT_GLOBAL_SWITCHES).toEqual({ stagedWording: false, quiet: { whatsapp: true, push: true, email: true }, pushEvents: true });
    expect(parseGlobalSwitches(answer())).toEqual(DEFAULT_GLOBAL_SWITCHES);
  });

  it('only exactly true turns the staged wording on, only exactly false turns a quiet switch off', () => {
    expect(parseGlobalSwitches(answer({ staged_wording: 'true' }))?.stagedWording).toBe(false);
    expect(parseGlobalSwitches(answer({ staged_wording: true }))?.stagedWording).toBe(true);
    expect(parseGlobalSwitches(answer({ quiet_hours_push: 'false' }))?.quiet.push).toBe(true);
    expect(parseGlobalSwitches(answer({ quiet_hours_push: false }))?.quiet).toEqual({ whatsapp: true, push: false, email: true });
    expect(parseGlobalSwitches(answer({ push_events_enabled: 'false' }))?.pushEvents).toBe(true);
    expect(parseGlobalSwitches(answer({ push_events_enabled: false }))?.pushEvents).toBe(false);
    expect(parseGlobalSwitches(null)).toBeNull();
  });

  it('keeps the answer for 60 seconds, then asks again', async () => {
    let calls = 0;
    let current = answer({ quiet_hours_email: true });
    const call = async () => {
      calls += 1;
      return current;
    };
    expect((await loadGlobalSwitches(call, 1_000)).quiet.email).toBe(true);
    current = answer({ quiet_hours_email: false });
    expect((await loadGlobalSwitches(call, 1_000 + GLOBAL_SWITCHES_TTL_MS - 1)).quiet.email).toBe(true);
    expect(calls).toBe(1);
    expect((await loadGlobalSwitches(call, 1_000 + GLOBAL_SWITCHES_TTL_MS)).quiet.email).toBe(false);
    expect(calls).toBe(2);
  });

  it('a failed read gives the defaults, then the last answer, and is not cached', async () => {
    let calls = 0;
    const failing = async () => {
      calls += 1;
      return null;
    };
    expect(await loadGlobalSwitches(failing, 0)).toEqual(DEFAULT_GLOBAL_SWITCHES);
    expect(await loadGlobalSwitches(failing, 1)).toEqual(DEFAULT_GLOBAL_SWITCHES);
    expect(calls).toBe(2);
    await loadGlobalSwitches(async () => answer({ staged_wording: true }), 10);
    expect((await loadGlobalSwitches(failing, 10 + GLOBAL_SWITCHES_TTL_MS + 5)).stagedWording).toBe(true);
  });
});
