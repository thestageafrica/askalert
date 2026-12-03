import { describe, expect, it } from 'vitest';
import { normaliseTranscript, type TranscriptCatalogContext } from './normalise-transcript';

const context: TranscriptCatalogContext = {
  categories: ['home-care', 'events'],
  types: ['apartment', 'wedding'],
  services: ['plumbing', 'catering'],
  locations: ['lekki-phase-1', 'victoria-island'],
};

describe('normaliseTranscript', () => {
  it('fixes a Pidgin voice note and a mis-heard place name using catalog ids only', async () => {
    const result = await normaliseTranscript(
      'Abeg I need plumba for Lekky Phase one',
      context,
      {
        async completeJson() {
          return {
            text: 'I need a plumber in Lekki Phase 1',
            categorySlug: 'home-care',
            typeSlug: 'apartment',
            serviceSlug: 'plumbing',
            locationSlug: 'lekki-phase-1',
            quantity: 1,
            startDate: null,
          };
        },
      },
    );
    expect(result.text).toBe('I need a plumber in Lekki Phase 1');
    expect(result.serviceSlug).toBe('plumbing');
    expect(result.locationSlug).toBe('lekki-phase-1');
    expect(result.confirm).toBe(true);
  });

  it('drops a place id that is not in the geography list', async () => {
    const result = await normaliseTranscript('plumber for Lekky Phase 99', context, {
      async completeJson() {
        return {
          text: 'I need a plumber',
          serviceSlug: 'plumbing',
          locationSlug: 'lekki-phase-99',
          categorySlug: 'not-a-category',
        };
      },
    });
    expect(result.serviceSlug).toBe('plumbing');
    expect(result.locationSlug).toBeNull();
    expect(result.categorySlug).toBeNull();
  });

  it('keeps the original text when no model is configured', async () => {
    const result = await normaliseTranscript('Abeg I need plumba', context, null);
    expect(result.text).toBe('Abeg I need plumba');
    expect(result.serviceSlug).toBeNull();
    expect(result.locationSlug).toBeNull();
  });
});
