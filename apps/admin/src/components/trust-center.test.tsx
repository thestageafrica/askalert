import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { allowedActions, allowedSeverities, evidenceLine, span, type Center, type Flag } from '../lib/trust';
import { TrustQueue } from './trust-center';
import { TrustFlag } from './trust-flag';

(globalThis as { React?: typeof React }).React = React;

const row = { id: 'f1', rule: 'device_accounts', title: 'Many accounts on one phone or computer', severity: 'medium' as const, score: 40, evidence: { people: 3, days: 30 }, people: 3, action: 'hold_rewards', acted: false, status: 'open', at: '2026-12-31T09:00:00Z' };
const center: Center = { on: true, enforce: false, auto_suspend: false, can_act: true, can_edit: false, counts: { critical: 0, high: 1, medium: 2, low: 0 }, rules: [], rows: [row] };
const flag: Flag = {
  ...row, explains: 'This many people used one device in the time.', strong: 0, first_at: row.at, reason: '', decided_at: null, by: null, can_act: true, raw_ip: false, safe_kind: 'device',
  people: [{ user_id: '11111111-1111-4111-8111-111111111111', joined: row.at, state: 'active', held: false }],
  timeline: [{ id: 1, kind: 'sign_in', user_id: null, at: row.at, times: 1, ip: '102.89.x.x', net: null, device: 'abc123', browser: 'Chrome', os: 'Android', country: 'NG', network: '' }],
};

describe('Trust center', () => {
  it('says it is only watching and what would have happened', () => {
    const html = renderToStaticMarkup(<TrustQueue data={center} onOpen={() => undefined} />);
    expect(html).toContain('Watching only');
    expect(html).toContain('Would have: plug and prize draw rewards wait');
    expect(html).toContain('3 accounts · in 30 days');
  });
  it('masks the address and offers no buttons to a role that only looks', () => {
    const html = renderToStaticMarkup(<TrustFlag id="f1" enforce={false} data={{ ...flag, can_act: false }} onClose={() => undefined} />);
    expect(html).toContain('102.89.x.x');
    expect(html).toContain('Only a super admin sees full addresses.');
    expect(html).not.toContain('Mark safe');
    expect(renderToStaticMarkup(<TrustFlag id="f1" enforce={false} data={flag} onClose={() => undefined} />)).toContain('Mark safe');
  });
  it('lets a network rule only show, and keeps Critical and suspend for one rule', () => {
    expect(allowedActions({ key: 'signup_burst_network', feature: '' })).toEqual(['flag']);
    expect(allowedActions({ key: 'device_accounts', feature: '' })).not.toContain('suspend');
    expect(allowedSeverities({ key: 'device_accounts' })).not.toContain('critical');
    expect(allowedActions({ key: 'ban_evasion', feature: '' })).toContain('suspend');
  });
  it('words', () => {
    expect([span(60), span(43200), span(90)]).toEqual(['1 hour', '30 days', '90 minutes']);
    expect(evidenceLine({ evidence: { tries: 41, minutes: 60 }, people: 0 })).toBe('41 failed tries · in 1 hour');
  });
});
