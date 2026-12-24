import { describe, expect, it } from 'vitest';
import { chatViewerHref, isViewReason, speakerLabel, viewerErrorText } from './chat-viewer';

describe('staff chat viewer', () => {
  it('names each speaker with the Relay alias', () => {
    const view = { buyer_label: 'Buyer · Ada', vendor_label: 'Femi' };
    expect(speakerLabel('buyer', view)).toBe('Buyer · Ada');
    expect(speakerLabel('vendor', view)).toBe('Femi');
    expect(speakerLabel('system', view)).toBe('AskAlert');
  });

  it('builds a link with ids only', () => {
    expect(chatViewerHref('c1', 'report', 'r1')).toBe('/chat-viewer/?conversation=c1&reason=report&case=r1');
    expect(chatViewerHref('c1', 'dispute')).toBe('/chat-viewer/?conversation=c1&reason=dispute');
  });

  it('accepts only listed reasons and explains refusals', () => {
    expect(isViewReason('report')).toBe(true);
    expect(isViewReason('curiosity')).toBe(false);
    expect(viewerErrorText('rate_limited')).toContain('one hour');
    expect(viewerErrorText('boom')).toBe('Could not do that. Please try again.');
  });
});
