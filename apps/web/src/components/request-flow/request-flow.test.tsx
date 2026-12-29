import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 30_000 });
beforeAll(() => vi.stubGlobal('React', React));

const none = () => undefined;

describe('photos and notes step', () => {
  const show = async (voice: boolean) => {
    const { ExtrasStepView } = await import('./extras-step');
    return renderToStaticMarkup(<ExtrasStepView words="" photos={[]} options={{ photos: 3, voice, voice_seconds: 60 }} onWords={none} onPhotos={none} />);
  };
  it('offers voice only when the plan has it, and says who hears it', async () => {
    expect(await show(false)).not.toContain('Say it instead');
    const html = await show(true);
    expect(html).toContain('Say it instead');
    expect(html).toContain('The recording is deleted.');
  });
  it('says the step can be skipped and that photos are checked', async () => {
    const html = await show(false);
    expect(html).toContain('You can skip this.');
    expect(html).toContain('We check each photo before vendors see it.');
    expect(html).toContain('for="request-words"');
  });
});

describe('answers', () => {
  it('a choice tells a screen reader whether it is picked', async () => {
    const { Choice, QuickPick } = await import('./choice');
    expect(renderToStaticMarkup(<Choice on onPick={none}>Deep clean</Choice>)).toContain('aria-pressed="true"');
    expect(renderToStaticMarkup(<QuickPick on={false} onPick={none}>Today</QuickPick>)).toContain('aria-pressed="false"');
  });
});

describe('after sending', () => {
  it('promises nothing about how many vendors or how fast, and owns up to missing photos', async () => {
    const { RequestSent } = await import('./request-sent');
    const html = renderToStaticMarkup(<RequestSent missed={2} />);
    expect(html).toContain('2 photos did not arrive.');
    expect(html).not.toMatch(/\d+ vendors|minutes|guarantee/i);
    expect(renderToStaticMarkup(<RequestSent missed={0} />)).not.toContain('did not arrive');
  });
  it('names a photo state without the word for one kept back', async () => {
    const { photoState } = await import('./request-photos');
    expect(['clean', 'scanning', 'review', 'not_scanned', 'rejected'].map(photoState)).toEqual(['Vendors can see it', 'Being checked', 'Being checked', 'Being checked', 'Not accepted']);
  });
  it('a vendor sees the price they sent and what happens next, never a budget', async () => {
    const { QuoteSent } = await import('../vendor/quote-sent');
    const html = renderToStaticMarkup(<QuoteSent kind="price" amount="₦45,000" onClose={none} />);
    expect(html).toContain('₦45,000');
    expect(html).not.toMatch(/budget|ceiling|commission/i);
  });
});
