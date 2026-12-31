import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

vi.stubGlobal('React', React);
const { ImageViewer, pinchZoom } = await import('./image-viewer');
const images = ['a', 'b'].map((id) => ({ id, alt: `Photo ${id}`, status: 'Being checked', load: () => Promise.resolve(null) }));

it('says where the photo stands and gives staff their buttons under it', () => {
  const html = renderToStaticMarkup(<ImageViewer images={images} startId="b" onClose={() => undefined} actions={(image) => <button type="button">Approve {image.id}</button>} />);
  expect(html).toContain('Photo 2 of 2');
  expect(html).toContain('Being checked');
  expect(html).toContain('Close photo');
  expect(html).toContain('Approve b');
});
it('two fingers zoom between one and four times', () => {
  expect([pinchZoom(1, 100, 200), pinchZoom(2, 100, 50), pinchZoom(3, 100, 900), pinchZoom(1, 0, 50)]).toEqual([2, 1, 4, 1]);
});
