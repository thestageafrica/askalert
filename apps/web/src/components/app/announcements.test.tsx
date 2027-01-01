import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { isHome, mayInterrupt } from '../../lib/app/announcements';
import { OffersSection } from '../notifications/offers-section';
import { BannerStrip, PopupCard } from './announcements';

const card = { id: 'a', title: 'Invite friends', body: 'Share your code.', image: null, alt: '', button: 'See my code', url: '/app/plug/?an=a', offer: true, type: 'promo' as const, home: false, gap: null };

describe('Announcements in the app', () => {
  it('never interrupts paying, chatting or writing a request', () => {
    for (const path of ['/checkout/', '/app/payment/return/', '/app/chats/', '/app/chat/open/', '/vendor/chat/open/', '/app/new/', '/app/ask/', '/vendor/onboarding/', '/app/plan/', '/app/credits/']) expect(mayInterrupt(path), path).toBe(false);
    for (const path of ['/app/', '/vendor/', '/app/saved/', '/app/plug/']) expect(mayInterrupt(path), path).toBe(true);
  });
  it('has a visible close, Not now, and a button that opens the page', () => {
    const html = renderToStaticMarkup(<PopupCard card={card} onOpen={() => undefined} onClose={() => undefined} />);
    expect(html).toContain('aria-label="Close"');
    expect(html).toContain('Not now');
    expect(html).toMatch(/\/app\/plug\/?\?an=a/);
    expect(renderToStaticMarkup(<BannerStrip card={{ ...card, url: null }} onOpen={() => undefined} onClose={() => undefined} />)).not.toContain('<a ');
  });
  it('shows the picture when there is one, our own art when not, and an icon on the seam', () => {
    const plain = renderToStaticMarkup(<PopupCard card={card} onOpen={() => undefined} onClose={() => undefined} />);
    expect(plain).not.toContain('<img');
    expect(plain).toContain('border-4 border-card bg-orange-500 text-navy-900');
    expect(renderToStaticMarkup(<PopupCard card={{ ...card, image: 'blog/a.webp', alt: 'A market' }} onOpen={() => undefined} onClose={() => undefined} />)).toContain('alt="A market"');
  });
  it('knows the two home pages', () => {
    for (const path of ['/app/', '/app', '/vendor/']) expect(isHome(path), path).toBe(true);
    for (const path of ['/app/saved/', '/', '/vendor/leads/']) expect(isHome(path), path).toBe(false);
  });
  it('shows both choices for offers, off', () => {
    const html = renderToStaticMarkup(<OffersSection data={{ email: false, whatsapp: false }} renderSwitch={({ checked, label }) => <i data-on={String(checked)}>{label}</i>} />);
    expect(html).toContain('Offers and news: WhatsApp');
    expect(html).not.toContain('data-on="true"');
  });
});
