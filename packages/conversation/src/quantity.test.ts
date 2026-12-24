import { afterEach, describe, expect, it } from 'vitest';
import { listBuiltInCatalogSeeds, setActiveCatalog } from '@askalert/catalog';
import { formatDraftSummaryLines } from './create-request';
import { buildVendorLeadCard } from './lead-card';
import { advanceCapture, summarizeDraft } from './machine';
import { createCaptureSession, type CaptureDraft, type CaptureSession } from './types';

afterEach(() => setActiveCatalog(null));

const session = (serviceSlug: string): CaptureSession => {
  const base = createCaptureSession();
  return {
    ...base,
    step: 'services',
    draft: { ...base.draft, categorySlug: 'home-care', typeSlug: 'apartment', items: [{ serviceSlug, quantity: null }] },
  };
};
const done = (s: CaptureSession) => advanceCapture(s, { kind: 'tap', id: 'services:done' });
const draft: CaptureDraft = { ...session('ac-servicing').draft, items: [{ serviceSlug: 'ac-servicing', quantity: 3 }] };

describe('quantity wording in the WhatsApp flow', () => {
  it('asks with the unit word', () => {
    expect(done(session('ac-servicing')).outbound[0]?.body).toBe(
      'How many units for AC servicing? Most people choose 1 to 10.',
    );
  });

  it('skips the question for a service that is not counted', () => {
    const next = done(session('plumbing'));
    expect(next.session.step).toBe('date');
    expect(next.session.draft.items[0]?.quantity).toBe(1);
  });

  it('accepts a number outside the usual range', () => {
    const asked = done(session('ac-servicing')).session;
    expect(advanceCapture(asked, { kind: 'text', text: '20' }).session.draft.items[0]?.quantity).toBe(20);
  });

  it('keeps to a maximum only when the catalog sets one, and says so', () => {
    const home = listBuiltInCatalogSeeds().find((c) => c.category_slug === 'home-care')!;
    setActiveCatalog({
      version: 9,
      seeds: [{ ...home, services: home.services.map((s) => ({ ...s, quantity_max: 50 })) }],
    });
    const asked = done(session('ac-servicing')).session;
    const tooMany = advanceCapture(asked, { kind: 'text', text: '60' });
    expect(tooMany.outbound[0]?.body).toBe('Most jobs are up to 10. Send a number up to 50.');
    expect(tooMany.session.step).toBe('details');
  });

  it('shows the unit word on the confirm card, the summary and the lead card', () => {
    const line = '3 units of AC servicing';
    expect(summarizeDraft(draft)).toContain(line);
    expect(formatDraftSummaryLines(draft)).toContain(line);
    expect(buildVendorLeadCard({ draft }).body).toContain(line);
  });
});
