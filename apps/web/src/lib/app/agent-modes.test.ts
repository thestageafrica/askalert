import { listPlans } from '@askalert/core';
import { describe, expect, it } from 'vitest';
import { planFeatureLines } from '../plan-marketing';
import { AGENT_MODES_OFF, effectiveInvolvement, modeAvailable, withoutOffModes } from './agent-modes';
import { emptyBuyerRequestDraft } from './buyer-request';
import { involvementOptions } from './involvement';

const ON = { assist: true, autopilot: true };
const offered = (modes: typeof ON) =>
  involvementOptions.filter((option) => modeAvailable(option.id, modes)).map((option) => option.id);

describe('agent modes', () => {
  it('offers neither Assist nor Autopilot while off, and starts on Match', () => {
    expect(offered(AGENT_MODES_OFF)).toEqual(['match', 'relay']);
    expect(emptyBuyerRequestDraft().involvement).toBe('match');
    expect(effectiveInvolvement('assist', AGENT_MODES_OFF)).toBe('match');
    expect(effectiveInvolvement('autopilot', AGENT_MODES_OFF)).toBe('match');
  });

  it('offers them once switched on', () => {
    expect(offered(ON)).toEqual(['match', 'relay', 'assist', 'autopilot']);
    expect(effectiveInvolvement('assist', ON)).toBe('assist');
  });

  it('drops wording about a mode that is off from plan text', () => {
    const free = 'About 2 requests a month, 30 relayed messages, 10 Assist suggestions. No WhatsApp chat. No Autopilot.';
    const starter = '6 requests, 60 Assist suggestions, WhatsApp on. Autopilot uses credits per session.';
    expect(withoutOffModes(free, AGENT_MODES_OFF)).toBe('About 2 requests a month, 30 relayed messages. No WhatsApp chat.');
    expect(withoutOffModes(starter, AGENT_MODES_OFF)).toBe('6 requests, WhatsApp on.');
    expect(withoutOffModes(free, ON)).toBe(free);
  });

  it('lists AI suggestions on a plan only while Assist is on', () => {
    const plan = listPlans().find((item) => item.limits.aiSuggestions != null)!;
    expect(planFeatureLines(plan).join(' ')).not.toMatch(/AI suggestions/);
    expect(planFeatureLines(plan, { assist: true }).join(' ')).toMatch(/AI suggestions/);
  });
});
