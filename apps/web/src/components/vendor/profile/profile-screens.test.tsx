import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { listGeoSeedNodes, listLocationsForState } from '@askalert/geo';

vi.mock('../../../lib/supabase-browser', () => ({ webSupabaseEnabled: () => true, webBrowserClient: () => null }));
import { ServiceAreasStep } from '../service-areas-step';
import { AboutSheet, AreasSheet } from './profile-sheets';
import { VerificationCard } from './vendor-profile-view';

const [a, b] = listLocationsForState('lagos', listGeoSeedNodes(), { includeStatewide: false });
const caps = { maxCoverageLocations: 5, allowStatewide: false, maxStates: 1 };
const noop = async () => true;

describe('the vendor profile editors', () => {
  it('the areas sheet opens with every saved area', () => {
    const html = renderToStaticMarkup(<AreasSheet saved={[a!.slug, b!.slug]} caps={caps} problem={null} onSave={noop} onClose={() => undefined} />);
    expect(html).toContain(`Remove ${a!.name}`);
    expect(html).toContain(`Remove ${b!.name}`);
    expect(html).toContain('Save 2 areas');
    expect(html).toContain('You have 2 of 5');
  });

  it('the sign-up step shows every saved area too', () => {
    const html = renderToStaticMarkup(<ServiceAreasStep areaSlugs={[a!.slug, b!.slug]} maxServiceAreas={5} onChange={() => undefined} />);
    expect(html).toContain('Location 2');
    expect(html).toContain('2 of 5 locations');
  });

  it('the about sheet starts from the saved text', () => {
    expect(renderToStaticMarkup(<AboutSheet text="Ten years of tiling" onSave={noop} onClose={() => undefined} />)).toContain('Ten years of tiling');
  });

  it('offers no file button once the documents are approved', () => {
    const checks = [{ label: 'ID document', state: 'Approved', tone: 'good' as const }];
    const approved = renderToStaticMarkup(<VerificationCard draft={{ status: 'approved' }} checks={checks} />);
    expect(approved).toContain('How to change a document');
    expect(approved).not.toContain('step=documents');
    expect(renderToStaticMarkup(<VerificationCard draft={{ status: 'needs_info' }} checks={checks} />)).toContain('step=documents');
  });
});
