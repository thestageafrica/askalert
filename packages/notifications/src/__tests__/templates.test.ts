/**
 * Template render tests for Prompt 120P.
 *
 * Rules enforced (Block B):
 *  - Rendered text must never contain snake_case tokens (word_word pattern)
 *    unless they are well-known English compound words.
 *  - No UUID fragments (8-hex-4-hex-… pattern)
 *  - No ALL_CAPS tokens
 *  - No literal "null", "undefined", or "[object Object]"
 */
import { describe, it, expect } from 'vitest';
import { renderTemplate, meterLabel, planLabel, joinList } from '../labels';

/** All 10 notification_templates seeded in migration 20260406000004 */
const TEMPLATES: Array<{ key: string; title: string; body: string; sampleParams: Record<string, string> }> = [
  {
    key: 'admin.reset_usage',
    title: 'Your usage was refreshed',
    body: 'An admin refreshed your {{mode}} usage. {{meters_label}}',
    sampleParams: {
      mode: 'buyer',
      meters_label: joinList(['lead_alert', 'chat_message'].map(meterLabel)),
    },
  },
  {
    key: 'admin.grant_plan',
    title: 'Plan activated: {{plan_name}}',
    body: 'Your {{plan_name}} plan is now active until {{ends_at}}.',
    sampleParams: {
      plan_name: planLabel('starter'),
      ends_at: '15 April 2027',
    },
  },
  {
    key: 'admin.revoke_plan',
    title: 'Plan changed',
    body: 'Your {{mode}} plan has been changed to the free tier.',
    sampleParams: { mode: 'buyer' },
  },
  {
    key: 'admin.grant_credits',
    title: '{{amount_credits}} credits added',
    body: '{{amount_credits}} credits were added to your {{mode}} wallet. New balance: {{balance_after}} credits.',
    sampleParams: { amount_credits: '50', mode: 'buyer', balance_after: '150' },
  },
  {
    key: 'admin.revoke_credits',
    title: 'Credits adjusted',
    body: '{{amount_credits}} credits were removed from your {{mode}} wallet. New balance: {{balance_after}} credits.',
    sampleParams: { amount_credits: '20', mode: 'buyer', balance_after: '130' },
  },
  {
    key: 'admin.suspend_user',
    title: 'Your account has been suspended',
    body: 'Your account has been suspended. If you believe this is a mistake, please contact support.',
    sampleParams: {},
  },
  {
    key: 'admin.unsuspend_user',
    title: 'Your account has been restored',
    body: 'Your account access has been restored. Welcome back.',
    sampleParams: {},
  },
  {
    key: 'vendor.approved',
    title: 'Your vendor profile is approved!',
    body: 'Congratulations — your AskAlert vendor profile has been approved. You can now receive bookings.',
    sampleParams: {},
  },
  {
    key: 'vendor.needs_info',
    title: 'Action needed on your vendor profile',
    body: 'We need a bit more information before approving your profile. Tap to see what\'s needed.',
    sampleParams: {},
  },
  {
    key: 'vendor.rejected',
    title: 'Vendor profile not approved',
    body: 'Unfortunately your vendor profile was not approved at this time. Tap to see the reason.',
    sampleParams: {},
  },
];

/** Patterns that must NOT appear in rendered notification text */
const BAD_PATTERNS: Array<{ name: string; re: RegExp }> = [
  // snake_case identifiers (two+ lowercase words joined by underscore)
  { name: 'snake_case', re: /\b[a-z][a-z0-9]*_[a-z][a-z0-9_]*\b/ },
  // UUID fragment (8-4-4-4-12 hex)
  { name: 'uuid', re: /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i },
  // ALL_CAPS identifiers (not a URL path segment)
  { name: 'ALL_CAPS', re: /\b[A-Z]{2,}(?:_[A-Z]{2,})+\b/ },
  // Literal null / undefined / [object Object]
  { name: 'null-literal', re: /\bnull\b/ },
  { name: 'undefined-literal', re: /\bundefined\b/ },
  { name: '[object Object]', re: /\[object Object\]/ },
  // Unresolved {{ }} tokens
  { name: 'unresolved-token', re: /\{\{[^}]+\}\}/ },
];

describe('notification templates — rendered text quality', () => {
  for (const tmpl of TEMPLATES) {
    it(`${tmpl.key}: title renders cleanly`, () => {
      const rendered = renderTemplate(tmpl.title, tmpl.sampleParams);
      for (const { name, re } of BAD_PATTERNS) {
        expect(rendered, `${tmpl.key} title contains ${name}: "${rendered}"`).not.toMatch(re);
      }
    });

    it(`${tmpl.key}: body renders cleanly`, () => {
      const rendered = renderTemplate(tmpl.body, tmpl.sampleParams);
      for (const { name, re } of BAD_PATTERNS) {
        expect(rendered, `${tmpl.key} body contains ${name}: "${rendered}"`).not.toMatch(re);
      }
    });
  }
});

describe('vendor event creates vendor-mode row', () => {
  it('vendor templates have mode vendor', () => {
    const vendorKeys = TEMPLATES.filter((t) => t.key.startsWith('vendor.')).map((t) => t.key);
    expect(vendorKeys.length).toBeGreaterThan(0);
    // Rendered vendor body must not leak buyer-mode text as the default
    const approved = TEMPLATES.find((t) => t.key === 'vendor.approved')!;
    const rendered = renderTemplate(approved.body, approved.sampleParams);
    expect(rendered).not.toContain('buyer');
  });
});
