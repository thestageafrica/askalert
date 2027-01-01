import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { cleanGroupLink, isGroupLink } from '../lib/club';

vi.stubGlobal('React', React);
vi.mock('../lib/admin-store', () => ({ useAdminStore: () => ({ role: 'operations' }) }));
const { clubParts } = await import('./club-admin-view');
const { ImageManager } = await import('./club-images');
const { NoticeWords, exportInterestCsv } = await import('./club-export-interest');
const { productErrors } = await import('./club-products');
const { shipmentErrors } = await import('./club-shipment-form');

const image = (id: string, cover = false, status = 'clean') => ({ id, path: `product/${id}.jpg`, thumb: `product/${id}_small.jpg`, alt: cover ? 'Front' : '', cover, status, reason: null });
const product = { name: 'Fan', description: '', category: 'Home', unit_label: 'unit', carton: '1', min: '1', max: '5', supplier: '', published: false, side: 'import' as const, about: '', country: '', origin: '', hub: '', hours: '', unfilled: '', damaged: '', specs: [], checks: [], faq: [], variants: [] as { size: string; colour: string; max: string }[] };
const shipment = { product: 'p', target: '100', gate: '2.5', closes: '', window: '72', priority: '12', confirmed: false, count: false, from: '', to: '', goods: '10.50', shipping: '1', duty: '0', handling: '0', local: '500', fee: '1000', rate: '1600', source: 'CBN', buffer: '5', hub: '', hours: '', unfilled: '', damaged: '', faq: [], expected: {} };

describe('people who asked about Export', () => {
  it('writes a file with the contact, and keeps a formula from running', () => {
    const csv = exportInterestCsv([{ user_id: 'u', role: 'producer', categories: ['Cocoa', 'Cashew'], volume_band: 'unsure', state: 'Ogun', business_name: '=HYPERLINK("x")', consented_at: '2026-12-28T10:00:00Z', vendor_id: 'v', name: 'Ada Farms', phone: '+2348000000000', email: 'a@b.test', told_at: null, plan_active: true }]);
    const [head, line] = csv.split('\r\n');
    expect(head).toContain('"Agreed to be contacted"');
    for (const text of ['"Ada Farms"', '"Producer"', '"Cocoa, Cashew"', '"Not sure"', '"Yes"', '"2026-12-28"', '"a@b.test"', `"'=HYPERLINK`]) expect(line).toContain(text);
  });
  it('says how many are waiting in plain words', () => {
    const words = (waiting: number, told: number, who: 'vendor' | 'buyer' = 'vendor') => renderToStaticMarkup(createElement(NoticeWords, { who, state: { on: false, waiting, told, sent: 0, failed: 0 } }));
    expect(words(1, 0)).toContain('1 vendor agreed to be contacted and has not been told.');
    expect(words(2, 0, 'buyer')).toContain('2 buyers tapped “Tell me when Export opens” and have not been told.');
    expect(words(0, 4)).toContain('Nobody is waiting to be told. 4 told already.');
  });
});

describe('club admin screens', () => {
  it('gives each role its own parts', () => {
    expect(clubParts('finance', 'import')).toEqual(['shipments', 'orders', 'settings']);
    expect(clubParts('finance', 'export')).toEqual([]);
    expect(clubParts('support', 'import')).not.toContain('settings');
    expect(clubParts('super_admin', 'export')).toEqual(['products', 'interest', 'members', 'groups', 'settings']);
  });
  it('the uploader lists pictures in order with cover, words, moves, replace and delete', () => {
    const html = renderToStaticMarkup(createElement(ImageManager, { kind: 'product', owner: 'p', images: [image('a', true), image('b', false, 'review')], onChange: async () => undefined }));
    expect(html).toMatch(/Move picture 1 up"[^>]*><span/);
    expect(html.match(/type="radio"/g)).toHaveLength(2);
    expect(html.match(/checked=""/g)).toHaveLength(1);
    for (const text of ['Replace', 'Delete', 'Needs a description', 'Needs a decision', 'Approve']) expect(html).toContain(text);
    expect(html).toContain('accept="image/jpeg,image/png,image/webp"');
  });
  it('takes a group link without its tracking part, and nothing else', () => {
    expect(cleanGroupLink(' https://chat.whatsapp.com/AbCdEf123456?mode=ac_t ')).toBe('https://chat.whatsapp.com/AbCdEf123456');
    expect([isGroupLink('https://chat.whatsapp.com/AbCdEf123456'), isGroupLink('https://chat.whatsapp.com.evil.test/AbCdEf123456'), isGroupLink('http://chat.whatsapp.com/AbCdEf123456')]).toEqual([true, false, false]);
  });
  it('says what is wrong with a product', () => {
    expect(productErrors(product)).toEqual([]);
    expect(productErrors({ ...product, name: 'x', min: '9', variants: [{ size: 'M', colour: '', max: '' }, { size: 'm', colour: '', max: '0' }] })).toHaveLength(4);
  });
  it('says what is wrong with a shipment, and checks costs only when they are sent', () => {
    expect(shipmentErrors(shipment, true)).toEqual([]);
    expect(shipmentErrors({ ...shipment, goods: 'ten', rate: '' }, true)).toHaveLength(2);
    expect(shipmentErrors({ ...shipment, goods: '', rate: '' }, false)).toEqual([]);
    expect(shipmentErrors({ ...shipment, from: '2027-02-01', to: '2027-01-01', priority: '99' }, false)).toHaveLength(2);
  });
});
