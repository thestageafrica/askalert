import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProtectSlider } from './protect-slider';

describe('landing payments section', () => {
  it('says AskAlert takes the payment and pays the vendor, and never says the payment is split', () => {
    const html = renderToStaticMarkup(<ProtectSlider />);
    expect(html).toContain('You pay AskAlert through Flutterwave');
    expect(html).not.toMatch(/split|escrow|\bheld?\b|protected funds|safekeeping|paystack/i);
  });

  it('shows no commission and no amount to work it out from', () => {
    expect(renderToStaticMarkup(<ProtectSlider />)).not.toMatch(/commission|vendor share|₦|%/i);
  });
});
