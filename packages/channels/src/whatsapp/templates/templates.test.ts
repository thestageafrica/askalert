import { describe, expect, it } from 'vitest';
import { buildTemplateComponents } from './build-components';
import { lintTemplateContent } from './lint';
import { isInQuietHours } from './quiet-hours';
import { routeWhatsAppNotification } from './route';
import { sanitizeTemplateVariable, sanitizeVariableMap } from './sanitize';
import { parseMetaTemplateSync, shouldDisableAfterTemplateErrors } from './sync';
import type { WhatsAppTemplateRecord } from './types';

const approved: WhatsAppTemplateRecord = {
  name: 'askalert_request_received',
  languageCode: 'en',
  category: 'UTILITY',
  body: 'Hi {{name}}, we have received your request {{request_ref}} for {{service}} in {{location}}.',
  variableNames: ['name', 'request_ref', 'service', 'location'],
  buttons: [{ type: 'url', text: 'View request', url: 'https://www.askalert.com/app' }],
  exampleValues: {},
  audience: 'buyer',
  status: 'approved',
};

describe('template lint', () => {
  it('rejects non-utility and promo wording', () => {
    expect(lintTemplateContent({ category: 'MARKETING', body: 'Hello' }).ok).toBe(false);
    expect(
      lintTemplateContent({ category: 'UTILITY', body: 'Limited time discount offer' }).ok,
    ).toBe(false);
    expect(lintTemplateContent({ category: 'UTILITY', body: 'Request received' }).ok).toBe(true);
  });
});

describe('sanitize', () => {
  it('strips newlines and blocks long values', () => {
    const cleaned = sanitizeTemplateVariable('Ada\nOkafor');
    expect(cleaned.ok && cleaned.value).toBe('Ada Okafor');
    expect(sanitizeTemplateVariable('x'.repeat(80)).ok).toBe(false);
  });

  it('fails closed on parameter count mismatch', () => {
    const result = sanitizeVariableMap(['name', 'request_ref'], { name: 'Ada' });
    expect(result.ok).toBe(false);
  });
});

describe('build components', () => {
  it('builds positional body parameters', () => {
    const built = buildTemplateComponents(approved, {
      name: 'Ada',
      request_ref: 'WA-1',
      service: 'catering',
      location: 'Lekki Phase 1',
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.components[0]?.parameters).toHaveLength(4);
  });

  it('blocks non-approved templates', () => {
    const built = buildTemplateComponents({ ...approved, status: 'submitted' }, {
      name: 'Ada',
      request_ref: 'WA-1',
      service: 'catering',
      location: 'Lekki',
    });
    expect(built.ok).toBe(false);
  });
});

describe('routing', () => {
  it('uses free-form inside window', () => {
    const decision = routeWhatsAppNotification({
      event: 'request_received',
      lastInboundAt: new Date().toISOString(),
      now: new Date(),
    });
    expect(decision.action).toBe('free_form');
  });

  it('requires template outside window', () => {
    const now = new Date('2026-11-30T11:00:00.000Z');
    const old = new Date('2026-11-29T08:00:00.000Z').toISOString();
    const decision = routeWhatsAppNotification({
      event: 'request_received',
      lastInboundAt: old,
      critical: true, // skip quiet-hours queue path
      now,
    });
    expect(decision.action).toBe('template');
    if (decision.action === 'template') {
      expect(decision.templateName).toBe('askalert_request_received');
    }
  });

  it('business-initiated uses template even in window', () => {
    const decision = routeWhatsAppNotification({
      event: 'lead_alert',
      businessInitiated: true,
      lastInboundAt: new Date().toISOString(),
      critical: true,
      now: new Date(),
    });
    expect(decision.action).toBe('template');
  });
});

describe('quiet hours', () => {
  it('detects overnight quiet window', () => {
    // Lagos = UTC+1: 21:30 Lagos → 20:30 UTC; 12:00 Lagos → 11:00 UTC
    const evening = new Date('2026-11-30T20:30:00.000Z');
    expect(isInQuietHours(evening)).toBe(true);
    const noon = new Date('2026-11-30T11:00:00.000Z');
    expect(isInQuietHours(noon)).toBe(false);
  });
});

describe('meta sync', () => {
  it('maps APPROVED and REJECTED', () => {
    const patches = parseMetaTemplateSync([
      { name: 'askalert_request_received', language: 'en', status: 'APPROVED', id: '1' },
      { name: 'askalert_vendor_lead', language: 'en_US', status: 'REJECTED', rejected_reason: 'promo' },
    ]);
    expect(patches[0]?.status).toBe('approved');
    expect(patches[1]?.status).toBe('rejected');
  });

  it('disables after repeated template errors', () => {
    expect(shouldDisableAfterTemplateErrors(3)).toBe(true);
    expect(shouldDisableAfterTemplateErrors(2)).toBe(false);
  });
});
