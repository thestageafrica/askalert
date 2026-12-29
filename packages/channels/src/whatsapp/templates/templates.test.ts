import { describe, expect, it } from 'vitest';
import { buildTemplateComponents } from './build-components';
import { parseGraphPhoneHealth, summarizeTemplateHealth } from './health';
import { lintTemplateContent } from './lint';
import { isInQuietHours } from './quiet-hours';
import { resolveTemplateWithFallback, routeWhatsAppNotification } from './route';
import { sanitizeTemplateVariable, sanitizeVariableMap } from './sanitize';
import { sanitizeTemplateVariable } from './sanitize';
import { collectMetaTemplates, parseLiveTemplates, parseMetaTemplateSync, shouldDisableAfterTemplateErrors, unregisteredTemplateNames, type MetaTemplatePage } from './sync';
import { planTemplateTestSend } from './test-send';
import { EVENT_TO_TEMPLATE, type WhatsAppTemplateRecord } from './types';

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

describe('test send of a vendor copy (dynamic button)', () => {
  const copy: WhatsAppTemplateRecord = {
    name: 'askalert_inspection_reminder_vendor',
    languageCode: 'en',
    category: 'UTILITY',
    body: 'Hi {{name}}, a reminder: you have an inspection for {{service}} on {{visit_date}} at {{visit_time}}.',
    variableNames: ['name', 'service', 'visit_date', 'visit_time'],
    buttons: [{ type: 'url', text: 'Open booking', url: 'https://www.askalert.com/vendor/bookings/detail/?id={{1}}' }],
    exampleValues: {},
    audience: 'vendor',
    notificationEvent: 'inspection_reminder_vendor',
    status: 'approved',
  };
  const vars = { name: 'Fake', service: 'Fake service', visit_date: 'Mon', visit_time: '10:00' };
  const id = '4b0e2c1a-7d3f-4e5a-9b6c-1a2b3c4d5e6f';

  it('needs a booking-id-shaped value and sends it as the button parameter', () => {
    const none = planTemplateTestSend({ template: copy, variables: vars, windowOverride: 'outside_24h' });
    expect(none.ok).toBe(false);
    const free = planTemplateTestSend({ template: copy, variables: vars, windowOverride: 'outside_24h', buttonValue: 'x/../../app' });
    expect(free.ok).toBe(false);
    const ok = planTemplateTestSend({ template: copy, variables: vars, windowOverride: 'outside_24h', buttonValue: id });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.mode).toBe('template');
      expect(ok.components?.find((c) => c.type === 'button')).toEqual({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: id }] });
    }
  });

  it('a template without a dynamic button needs no value', () => {
    const plain = planTemplateTestSend({ template: { ...copy, buttons: [] }, variables: vars, windowOverride: 'outside_24h' });
    expect(plain.ok).toBe(true);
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

  const G = 'https://graph.facebook.com/v21.0/123/message_templates';
  const stub = (pages: Record<string, MetaTemplatePage>, seen: string[] = []) => async (url: string) => {
    seen.push(url);
    const page = pages[url];
    if (!page) throw new Error('unexpected url');
    return page;
  };

  it('reads every page, not only the first (a stubbed list of three pages)', async () => {
    const seen: string[] = [];
    const pages: Record<string, MetaTemplatePage> = {
      [`${G}?limit=2`]: { data: [{ name: 'a_one', language: 'en', status: 'APPROVED' }, { name: 'a_two', language: 'en', status: 'APPROVED' }], paging: { next: `${G}?limit=2&after=x` } },
      [`${G}?limit=2&after=x`]: { data: [{ name: 'a_three', language: 'en_US', status: 'PAUSED' }, { name: 'not_registered', language: 'en', status: 'APPROVED' }], paging: { next: `${G}?limit=2&after=y` } },
      [`${G}?limit=2&after=y`]: { data: [{ name: 'a_four', language: 'en', status: 'IN_APPEAL' }] },
    };
    const got = await collectMetaTemplates(stub(pages, seen), `${G}?limit=2`);
    expect(got.pages).toBe(3);
    expect(got.complete).toBe(true);
    expect(got.nodes.map((n) => n.name)).toEqual(['a_one', 'a_two', 'a_three', 'not_registered', 'a_four']);
    // The old single request saw only the first two.
    expect(parseMetaTemplateSync(pages[`${G}?limit=2`]!.data ?? [])).toHaveLength(2);
    const patches = parseMetaTemplateSync(got.nodes);
    expect(patches.find((p) => p.name === 'a_three')?.status).toBe('paused');
    expect(patches.find((p) => p.name === 'a_four')?.status).toBe('submitted');
    const registry = ['a_one', 'a_two', 'a_three', 'a_four'].map((name) => ({ name, languageCode: 'en' }));
    expect(unregisteredTemplateNames(patches, registry)).toEqual(['not_registered']);
  });

  it('never follows a next address that is not on the Graph host, and stops at the page limit', async () => {
    const seen: string[] = [];
    const pages: Record<string, MetaTemplatePage> = {
      [G]: { data: [{ name: 'a_one', status: 'APPROVED' }], paging: { next: 'https://evil.example/steal' } },
    };
    const got = await collectMetaTemplates(stub(pages, seen), G);
    expect(seen).toEqual([G]);
    expect(got.complete).toBe(true);
    const loop = async () => ({ data: [], paging: { next: `${G}?again=1` } });
    const capped = await collectMetaTemplates(loop, G);
    expect(capped.pages).toBe(20);
    expect(capped.complete).toBe(false);
  });

  it('a template in another language, or with a status the registry does not know, is listed or skipped, not mistaken for a registered one', () => {
    const patches = parseMetaTemplateSync([
      { name: 'a_one', language: 'fr', status: 'APPROVED' },
      { name: 'a_two', language: 'en_GB', status: 'DISABLED' },
      { name: 'a_three', language: 'en', status: 'SOMETHING_NEW' },
    ]);
    expect(patches.map((p) => p.name)).toEqual(['a_one', 'a_two']);
    expect(unregisteredTemplateNames(patches, [{ name: 'a_one', languageCode: 'en' }, { name: 'a_two', languageCode: 'en' }])).toEqual(['a_one']);
  });

  it('lets a link to our own page be longer than 60 characters, and nothing else', () => {
    const id = '3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17';
    expect(sanitizeTemplateVariable(`https://www.askalert.com/app/chat/open/?id=${id}`).ok).toBe(true);
    expect(sanitizeTemplateVariable(`https://www.askalert.com.evil.example/app/chat/open/?id=${id}`).ok).toBe(false);
    expect(sanitizeTemplateVariable('x'.repeat(61)).ok).toBe(false);
  });

  it('keeps the live text, category, buttons and variable style', () => {
    const [a, b, c] = parseLiveTemplates([
      { name: 'a_one', language: 'en', status: 'APPROVED', category: 'MARKETING', id: '7', rejected_reason: 'NONE', parameter_format: 'POSITIONAL',
        components: [{ type: 'BODY', text: 'Request {{1}} is saved.' }, { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Open', url: 'https://www.askalert.com/x/?id={{1}}' }, { type: 'QUICK_REPLY', text: 'No' }] }] },
      { name: 'a_two', language: 'en_US', status: 'SOMETHING_NEW', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hi {{name}}.' }] },
      { name: 'a_three', status: 'APPROVED' },
    ]);
    expect(a).toEqual({ name: 'a_one', language: 'en', category: 'MARKETING', status: 'approved', body: 'Request {{1}} is saved.', variable_style: 'numbered', meta_template_id: '7', rejection_reason: null,
      buttons: [{ type: 'url', text: 'Open', url: 'https://www.askalert.com/x/?id={{1}}' }, { type: 'quick_reply', text: 'No' }] });
    expect([b?.status, b?.variable_style, b?.language]).toEqual(['paused', 'named', 'en_US']);
    expect([c?.variable_style, c?.body, c?.buttons]).toEqual(['none', null, []]);
  });

  it('disables after repeated template errors', () => {
    expect(shouldDisableAfterTemplateErrors(3)).toBe(true);
    expect(shouldDisableAfterTemplateErrors(2)).toBe(false);
  });
});

describe('Prompt 79: marketing opt-in, fallbacks, event map, and Graph health parsing', () => {
  it('requires Reply STOP on MARKETING templates while allowing promotional copy', () => {
    expect(lintTemplateContent({ category: 'MARKETING', body: 'New reward earned' }).ok).toBe(false);
    expect(
      lintTemplateContent({
        category: 'MARKETING',
        body: 'New reward earned! Reply STOP to opt out.',
      }).ok,
    ).toBe(true);
  });

  it('hard-blocks MARKETING templates without opt-in and enforces weekly cap', () => {
    const now = new Date('2026-11-30T11:00:00.000Z');
    const blocked = routeWhatsAppNotification({
      event: 'review_request',
      category: 'MARKETING',
      marketingOptIn: false,
      lastInboundAt: now.toISOString(),
      critical: true,
      now,
    });
    expect(blocked).toEqual({ action: 'skip', reason: 'marketing_opt_in_required' });

    const capped = routeWhatsAppNotification({
      event: 'review_request',
      category: 'MARKETING',
      marketingOptIn: true,
      marketingSendsLast7d: 2,
      marketingWeeklyCap: 2,
      lastInboundAt: now.toISOString(),
      critical: true,
      now,
    });
    expect(capped).toEqual({ action: 'skip', reason: 'marketing_cap_reached' });

    const allowed = routeWhatsAppNotification({
      event: 'review_request',
      category: 'MARKETING',
      marketingOptIn: true,
      marketingSendsLast7d: 1,
      marketingWeeklyCap: 2,
      lastInboundAt: now.toISOString(),
      critical: true,
      now,
    });
    expect(allowed.action).toBe('template');
  });

  it('maps all Pack 1, Pack 2 and Prompt 134 notification events', () => {
    expect(Object.keys(EVENT_TO_TEMPLATE)).toHaveLength(29);
    expect(EVENT_TO_TEMPLATE.inspection_reminder_vendor).toBe('askalert_inspection_reminder_vendor');
    expect(EVENT_TO_TEMPLATE.review_request).toBe('askalert_review_request');
    // Registered once, never sent, removed by migration 435.
    expect(Object.values(EVENT_TO_TEMPLATE).join(' ')).not.toMatch(/quote_accepted|lead_reminder|lead_digest|payout_sent|account_verified|vendor_approved|needs_info|document_expiring|plug_reward/);
  });

  it('falls back to push or email and alerts admin when template is disabled or missing', () => {
    const disabled = resolveTemplateWithFallback({
      templateName: 'askalert_request_received',
      registry: [{ ...approved, status: 'disabled' }],
      hasPushSubscription: true,
    });
    expect(disabled).toEqual({
      action: 'fallback',
      templateName: 'askalert_request_received',
      reason: 'template_disabled',
      fallbackChannel: 'push',
      alertAdmin: true,
    });

    const missing = resolveTemplateWithFallback({
      templateName: 'askalert_unknown',
      registry: [approved],
      hasPushSubscription: false,
    });
    expect(missing).toEqual({
      action: 'fallback',
      templateName: 'askalert_unknown',
      reason: 'template_missing',
      fallbackChannel: 'email',
      alertAdmin: true,
    });
  });

  it('parses Graph phone health and summarizes template registry metrics', () => {
    const health = parseGraphPhoneHealth({
      quality_rating: 'GREEN',
      messaging_limit_tier: 'TIER_10K',
      verified_name: 'AskAlert',
      display_phone_number: '+234 802 604 7303',
    });
    expect(health).toEqual({
      qualityRating: 'GREEN',
      messagingLimitTier: 'TIER_10K',
      verifiedName: 'AskAlert',
      displayPhoneNumber: '+234 802 604 7303',
    });

    const summary = summarizeTemplateHealth([
      { name: 'askalert_request_received', status: 'approved', sendCount: 12, failureCount: 1 },
      { name: 'askalert_vendor_approved', status: 'draft', sendCount: 0, failureCount: 0 },
      { name: 'askalert_bad', status: 'rejected', sendCount: 0, failureCount: 0 },
    ]);
    expect(summary).toEqual({
      total: 3,
      approved: 1,
      rejected: 1,
      pendingOrDraft: 1,
      disabledOrPaused: 0,
      unusedTemplates: ['askalert_bad', 'askalert_vendor_approved'],
      totalSends: 12,
      totalFailures: 1,
    });
  });

  it('plans test-send inside and outside the 24-hour window with rendered text and cost', () => {
    const vars = {
      name: 'Ada',
      request_ref: 'WA-99YVPZ',
      service: 'catering',
      location: 'Lekki Phase 1',
    };
    const now = new Date('2026-12-04T12:00:00Z');

    const inside = planTemplateTestSend({
      template: { ...approved, notificationEvent: 'request_received' },
      variables: vars,
      windowOverride: 'inside_24h',
      now,
    });
    expect(inside.ok).toBe(true);
    if (inside.ok) {
      expect(inside.mode).toBe('free_form');
      expect(inside.renderedText).toContain('Ada');
      expect(inside.renderedText).toContain('WA-99YVPZ');
      expect(inside.currency).toBe('NGN');
      expect(Number.isInteger(inside.estimatedCostMinor)).toBe(true);
      expect(inside.cta).toEqual({
        displayText: 'View request',
        url: 'https://www.askalert.com/app',
      });
    }

    const insideNoButton = planTemplateTestSend({
      template: { ...approved, buttons: [], notificationEvent: 'request_received' },
      variables: vars,
      windowOverride: 'inside_24h',
      now,
    });
    expect(insideNoButton.ok).toBe(true);
    if (insideNoButton.ok) expect(insideNoButton.cta).toBeUndefined();

    const insideQuickReplyOnly = planTemplateTestSend({
      template: {
        ...approved,
        buttons: [{ type: 'quick_reply', text: 'Quote' }],
        notificationEvent: 'request_received',
      },
      variables: vars,
      windowOverride: 'inside_24h',
      now,
    });
    expect(insideQuickReplyOnly.ok).toBe(true);
    if (insideQuickReplyOnly.ok) expect(insideQuickReplyOnly.cta).toBeUndefined();

    const outside = planTemplateTestSend({
      template: { ...approved, notificationEvent: 'request_received' },
      variables: vars,
      windowOverride: 'outside_24h',
      now,
    });
    expect(outside.ok).toBe(true);
    if (outside.ok) {
      expect(outside.mode).toBe('template');
      expect(outside.components?.[0]?.parameters).toHaveLength(4);
      expect(outside.currency).toBe('NGN');
      expect(Number.isInteger(outside.estimatedCostMinor)).toBe(true);
    }

    const blockedMarketing = planTemplateTestSend({
      template: {
        ...approved,
        name: 'askalert_promo_example',
        category: 'MARKETING',
        notificationEvent: 'review_request',
        body: 'Hi {{name}}, reward credited. Reply STOP to opt out.',
        variableNames: ['name'],
      },
      variables: { name: 'Ada' },
      windowOverride: 'outside_24h',
      marketingOptIn: false,
      now,
    });
    expect(blockedMarketing.ok).toBe(false);
    if (!blockedMarketing.ok) {
      expect(blockedMarketing.error).toBe('marketing_opt_in_required');
    }
  });
});
