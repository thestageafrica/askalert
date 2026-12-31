import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { inviteMessage, inviteUrl, waShare } from './my-code';
import { QR_MAX, qrMatrix, qrPath } from './qr';

describe('the invite QR and message', () => {
  it('draws the picture that was read back with the scanner app’s QR reader', () => {
    const rows = qrMatrix(inviteUrl('K7M3QAB9')).map((row) => row.map(Number).join(''));
    expect(createHash('sha256').update(rows.join()).digest('hex')).toBe('d6acbd56879460376254129391c987dcb3c3cd68cc8962a2e38c6fea255abcc5');
  });

  it('leaves the light border readers need, and refuses text that does not fit', () => {
    expect(qrPath('a').size).toBe(37);
    expect(() => qrMatrix('x'.repeat(QR_MAX + 1))).toThrow('qr_too_long');
    expect(inviteUrl('K7M3QAB9').length).toBeLessThanOrEqual(QR_MAX);
  });

  it('the message names AskAlert, has the link and promises no money', () => {
    const text = inviteMessage('Join me on AskAlert with code {code} or {link}', 'K7M3QAB9');
    expect(text).toContain('AskAlert');
    expect(text).toContain('https://www.askalert.com/p/K7M3QAB9');
    expect(text).not.toMatch(/₦|naira|money|cash|earn|reward|credit/i);
    expect(decodeURIComponent(waShare(text))).toBe(`https://wa.me/?text=${text}`);
  });
});
