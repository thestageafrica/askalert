import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CAPTCHA_FAILED_MESSAGE, createCaptchaGate } from './captcha-gate';
import { TurnstileWidget, useTurnstile } from './turnstile';

function Form({ siteKey }: { siteKey?: string }) {
  return <form>{useTurnstile(siteKey).widget}</form>;
}

describe('Turnstile widget', () => {
  it('is skipped when there is no site key', () => {
    expect(renderToStaticMarkup(<Form />)).toBe('<form></form>');
  });

  it('has a place to render when there is a key, and says so when it fails', () => {
    expect(renderToStaticMarkup(<Form siteKey="test-key" />)).toContain('data-testid="turnstile"');
    const gate = createCaptchaGate({ enabled: true });
    gate.fail();
    expect(renderToStaticMarkup(<TurnstileWidget siteKey="test-key" gate={gate} />)).toContain(CAPTCHA_FAILED_MESSAGE);
  });
});
