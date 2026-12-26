import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProtectSlider } from './protect-slider';

describe('landing payments section', () => {
  it('says AskAlert takes the payment and pays the vendor, and never says the payment is split', () => {
    const html = renderToStaticMarkup(<ProtectSlider />);
    expect(html).toContain('You pay AskAlert through Flutterwave');
    expect(html).not.toMatch(/split|escrow|\bheld?\b|protected funds|safekeeping|paystack/i);
  });
});
