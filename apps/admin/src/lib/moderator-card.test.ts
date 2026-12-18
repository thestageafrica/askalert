import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  enforceConfirmed,
  moderatorOverviewSchema,
  nairaToKobo,
  outageText,
  summariseShadow,
  type ModeratorOverview,
} from './moderator-card';

const overview = (over: Partial<ModeratorOverview> = {}): unknown => ({
  mode: 'shadow',
  effective_mode: 'shadow',
  since: null,
  outage_reason: null,
  cap: { day_kobo: 1_000_000, alert_pct: 80, spent_today_kobo: 250_000 },
  shadow: [
    { state: 'shadow_done', model_action: 'allow', sender_role: 'buyer', count: 40 },
    { state: 'shadow_done', model_action: 'block', sender_role: 'vendor', count: 3 },
    { state: 'shadow_done', model_action: 'review', sender_role: 'vendor', count: 2 },
    { state: 'shadow_failed', model_action: 'none', sender_role: 'buyer', count: 5 },
    { state: 'shadow_pending', model_action: 'none', sender_role: 'buyer', count: 1 },
  ],
  ...over,
});

describe('the Moderator card data', () => {
  it('reads the overview and summarises shadow results as counts', () => {
    const parsed = moderatorOverviewSchema.parse(overview());
    expect(summariseShadow(parsed.shadow)).toEqual({ total: 51, checked: 45, wouldStop: 3, wouldReview: 2, failed: 5, waiting: 1 });
  });

  it('has no place for message text: a row with a body is cut down to its counts', () => {
    const withText = overview({ shadow: [{ state: 'shadow_done', model_action: 'allow', sender_role: 'buyer', count: 1, body: 'secret text' } as never] });
    const parsed = moderatorOverviewSchema.parse(withText);
    expect(JSON.stringify(parsed)).not.toContain('secret text');
  });

  it('refuses an unknown mode', () => {
    expect(moderatorOverviewSchema.safeParse(overview({ mode: 'always' as never })).success).toBe(false);
  });

  it('says why the chat is on rules only, and nothing when it is not', () => {
    expect(outageText({ effective_mode: 'shadow', since: null, outage_reason: null })).toBeNull();
    expect(outageText({ effective_mode: 'rules_only', since: 'x', outage_reason: 'cap' })).toMatch(/daily cap/);
    expect(outageText({ effective_mode: 'rules_only', since: 'x', outage_reason: null })).toMatch(/failing/);
  });
});

describe('typed confirmation and the cap box', () => {
  it('enforce needs the exact word, with spaces around it allowed', () => {
    expect(enforceConfirmed('ENFORCE')).toBe(true);
    expect(enforceConfirmed('  ENFORCE ')).toBe(true);
    expect(enforceConfirmed('enforce')).toBe(false);
    expect(enforceConfirmed('')).toBe(false);
    expect(enforceConfirmed('ENFORCED')).toBe(false);
  });

  it('turns whole naira into integer kobo and refuses anything else', () => {
    expect(nairaToKobo('10,000')).toBe(1_000_000);
    expect(nairaToKobo('₦ 2500')).toBe(250_000);
    expect(nairaToKobo('0')).toBe(0);
    for (const bad of ['', '12.5', '-5', 'abc', '1e6', '9999999999']) expect(nairaToKobo(bad), bad).toBeNull();
    expect(Number.isInteger(nairaToKobo('123'))).toBe(true);
  });
});

describe('the card is for admin_super only and changes settings only through the existing functions', () => {
  const root = join(__dirname, '..');
  const card = readFileSync(join(root, 'components', 'moderator-card.tsx'), 'utf8');
  const page = readFileSync(join(root, 'app', 'messages-review', 'page.tsx'), 'utf8');

  it('the page shows it only to admin_super', () => {
    expect(page).toMatch(/role === 'super_admin'/);
    expect(page).toContain('<ModeratorCard');
  });

  it('reads one overview and writes through admin_set_moderator_mode and admin_set_moderator_cap', () => {
    expect(card).toContain("'admin_moderator_overview'");
    expect(card).toContain("'admin_set_moderator_mode'");
    expect(card).toContain("'admin_set_moderator_cap'");
    expect(card).not.toMatch(/\.from\(\s*['"]moderation_reviews/);
  });

  it('asks for the typed word before enforce, and keeps nothing in browser storage', () => {
    expect(card).toContain('enforceConfirmed(');
    expect(card).not.toMatch(/localStorage|sessionStorage/);
  });
});
