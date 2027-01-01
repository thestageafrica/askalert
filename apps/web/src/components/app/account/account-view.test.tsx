import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanHub } from '../../../lib/app/plan-hub';
import { offersCap } from '../../../lib/app/announcements';
import type { WhatsAppWindow } from '../../../lib/app/whatsapp-window';
import { AccountView } from '../account-view';
import { pushLine, quietHoursLine, whatsAppLine } from './notifications-tab';
import { PlanSummary } from './plan-tab';
import { DeleteSheet } from './settings-tab';

const now = vi.hoisted(() => ({ query: '', factors: [] as { status: string }[], vendorCta: { kind: 'enter', href: '/vendor/', label: 'Switch to vendor' } }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(now.query), usePathname: () => '/app/account/', useRouter: () => ({ push: () => undefined }) }));
vi.mock('../../../lib/auth/auth-provider', () => ({
  useAuth: () => ({
    ready: true, supabaseConfigured: true, roles: [{ role: 'vendor' }], user: { id: 'u1', email: 'a@b.co', factors: now.factors },
    profile: { displayName: 'Ada Test', phoneE164: '+2348012345678', phoneVerifiedAt: '2026-01-01T00:00:00Z' },
    refreshAccount: async () => undefined, requestDeletion: async () => ({ error: null }), signOut: async () => undefined,
  }),
}));
vi.mock('../../../lib/auth/mode-provider', () => ({ useMode: () => ({ mode: 'buyer', vendorCta: now.vendorCta, switchTo: () => undefined }) }));
vi.mock('../../../lib/supabase-browser', () => ({ webSupabaseEnabled: () => true, webBrowserClient: () => null }));
vi.mock('../../../lib/auth/supabase-auth', () => ({ authClient: () => null }));
vi.mock('@askalert/ui', async (real) => ({ ...(await real<object>()), useToast: () => ({ toast: () => undefined }), useTheme: () => ({ theme: 'system', setTheme: () => undefined }) }));

const show = (query = '', audience: 'buyer' | 'vendor' = 'buyer') => {
  now.query = query;
  return renderToStaticMarkup(<AccountView audience={audience} profileName={audience === 'vendor' ? 'Ada Tiling' : null} unreadCount={71} />);
};
const times = (html: string, text: string) => html.split(text).length - 1;

describe('account page', () => {
  beforeEach(() => {
    now.factors = [];
    now.vendorCta = { kind: 'enter', href: '/vendor/', label: 'Switch to vendor' };
  });

  it('has four tabs, and ?tab= opens one', () => {
    const html = show();
    expect(['Profile', 'Notifications', 'Plan', 'Settings'].every((t) => html.includes(`>${t}<`))).toBe(true);
    expect(html).toMatch(/id="account-tab-profile" aria-selected="true"/);
    expect(show('tab=settings')).toMatch(/id="account-tab-settings" aria-selected="true"/);
    expect(show('tab=nothing')).toMatch(/id="account-tab-profile" aria-selected="true"/);
  });

  it('says "2-step off" only while it is off', () => {
    expect(show()).toContain('2-step off');
    now.factors = [{ status: 'verified' }];
    expect(show()).not.toContain('2-step off');
    expect(show('tab=settings')).not.toContain('Turn on 2-step sign-in');
  });

  it('shows the name once and never the whole number', () => {
    const html = show();
    expect(times(html, 'Ada Test')).toBe(1);
    expect(html).not.toContain('8012345678');
    expect(html).toContain('Sign out everywhere');
  });

  it('offers the vendor side to buyers only', () => {
    expect(show()).toContain('Switch to vendor');
    now.vendorCta = { kind: 'start', href: '/app/become-a-vendor/', label: 'Become a vendor' };
    expect(show()).toContain('Become a vendor');
    const vendor = show('', 'vendor');
    expect(vendor).not.toMatch(/Switch to vendor|Become a vendor/);
    expect(vendor).toContain('Ada Tiling');
  });

  it('does not say lead alerts are on before the server has answered', () => {
    const html = show('', 'vendor');
    expect(html).toContain('Checking…');
    expect(html).toMatch(/aria-checked="false" aria-label="Lead alerts on WhatsApp" disabled/);
  });

  it('opens the settings and the list of the side the person is on', () => {
    expect(show('tab=notifications')).toMatch(/href="\/app\/notifications\/settings\/?"/);
    const vendor = show('tab=notifications', 'vendor');
    expect(vendor).toMatch(/href="\/vendor\/notifications\/settings\/?"/);
    expect(vendor).toMatch(/href="\/vendor\/notifications\/?"/);
    expect(vendor).toContain('Notification centre (71)');
    expect(vendor).not.toMatch(/Quote updates|Chat messages<|Tips and offers/);
    expect(show('tab=settings', 'vendor')).toMatch(/href="\/vendor\/account\/security\/?#two-factor"/);
  });

  it('asks before a deletion request', () => {
    const settings = show('tab=settings');
    expect(settings).toContain('Delete my account');
    expect(settings).not.toContain('Yes, request deletion');
    expect(settings).not.toContain('Pidgin');
    const sheet = renderToStaticMarkup(<DeleteSheet open busy={false} error={null} onClose={() => undefined} onConfirm={() => undefined} />);
    for (const words of ['Kept:', 'Removed:', 'Yes, request deletion', 'Keep my account']) expect(sheet).toContain(words);
  });
});

describe('the words on the notifications tab', () => {
  it('says what push really does on this phone', () => {
    expect(pushLine('enabled', 'subscribed', true)).toMatchObject({ word: 'Working', tone: 'good' });
    expect(pushLine('enabled', 'none' as never, true)).toMatchObject({ word: 'Off', action: 'Turn on' });
    expect(pushLine('blocked', 'subscribed', true)).toMatchObject({ word: 'Blocked', action: 'Fix' });
    expect(pushLine('ios_needs_homescreen', 'checking', true).word).toBe('Add to Home Screen first');
    expect(pushLine('enabled', 'subscribed', false).word).toBe('Off');
  });

  it('says the chat window is open only when the server said so', () => {
    const at = 1_000_000_000;
    const w = { enabled: true, card: 'full', state: 'open', closesAt: at + 3_600_000, lastMessageAt: at, endingHours: 3, pullUp: false, muted: false } as unknown as WhatsAppWindow;
    expect(whatsAppLine(true, true, w, at).word).toBe('Chat open');
    expect(whatsAppLine(true, true, { ...w, closesAt: at - 1 }, at).word).toBe('Chat closed');
    expect(whatsAppLine(true, true, { ...w, enabled: false }, at).word).toBe('On');
    expect(whatsAppLine(false, true, w, at).word).toBe('Not set up');
  });

  it('types no hour and no cap of its own', () => {
    expect(quietHoursLine(21, 7)).toContain('9pm to 7am');
    expect(quietHoursLine(null, null)).not.toMatch(/\d/);
    expect(offersCap(null)).toBe('');
    expect(offersCap(1)).toBe('At most one a day.');
    expect(offersCap(3)).toBe('At most one every 3 days.');
  });
});

describe('the plan card', () => {
  const hub = (mode: 'buyer' | 'vendor', limits: Record<string, number>, usage = {}) =>
    ({ mode, usage, limits, bonus_lead_alerts: 0, ended: null, current: { name: 'Vendor Pro', free: false, in_grace: false, ends_at: null } }) as unknown as PlanHub;
  it('counts what is left in the words of the mode', () => {
    const vendor = renderToStaticMarkup(<PlanSummary hub={hub('vendor', { leadAlertsPerMonth: 40, chatMessages: 200 }, { leadAlerts: 8, chatMessages: 80 })} />);
    expect(vendor).toMatch(/Leads left.*32.*Chat messages left.*120/);
    const buyer = renderToStaticMarkup(<PlanSummary hub={hub('buyer', { requestsPerMonth: 5, relayedMessages: 50 })} />);
    expect(buyer).toMatch(/Requests left.*5.*Chat messages left.*50/);
    expect(buyer).not.toContain('Leads');
  });
  it('says "No plan yet" when a plan gives nothing', () => {
    expect(renderToStaticMarkup(<PlanSummary hub={hub('buyer', {})} />)).toContain('No plan yet');
  });
});
