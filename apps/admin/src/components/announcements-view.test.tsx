import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EMPTY, linkOk, popupLine, popupType, reachLine, type AnnouncementList } from '../lib/announcements';
import { audienceLine, fromLagos, toLagos } from '../lib/audience';
import { AnnouncementComposer } from './announcement-composer';
import { AnnouncementPreview } from './announcement-preview';
import { AnnouncementsView } from './announcements-view';

(globalThis as { React?: typeof React }).React = React;

const list: AnnouncementList = {
  on: true, promo_on: false, can_write: true, can_set: false, counts: { live: 1 }, settings: null,
  rows: [{ ...EMPTY, id: 'a1', title: 'Invite friends', body: 'Share', kinds: ['bell'], audience: { who: 'buyers', active_days: 30 }, status: 'live', sent_all: false, reach_app: 1030, reach_whatsapp: 214, in_app: 800, on_whatsapp: 0, seen: 5, clicked: 2, dismissed: 1, mine: true }],
};

describe('Announcements', () => {
  it('says who it reaches, and nobody on WhatsApp while offers there are off', () => {
    const draft = { kinds: ['bell' as const, 'whatsapp' as const], category: 'offer' as const };
    expect(reachLine({ app: 1030, whatsapp: 214, promo_on: true }, draft)).toBe('Reaches 1,030 people in the app. WhatsApp: 214 of them have the 24-hour window open and accept offers and news.');
    expect(reachLine({ app: 1, whatsapp: 1, promo_on: false }, draft)).toContain('switched off');
    expect(audienceLine({ who: 'buyers', active_days: 30 })).toBe('Buyers, active 30 days');
  });
  it('refuses links that are not a page of the app or a real https address', () => {
    for (const bad of ['http://a.com', 'javascript:alert(1)', 'https://x@evil.com', 'https://10.0.0.1', '/app/plug/']) expect(linkOk(bad), bad).toBe(false);
    for (const good of ['', 'plug', 'blog:my-post', 'https://example.com/a?b=1']) expect(linkOk(good), good).toBe(true);
  });
  it('keeps times in Lagos time', () => {
    expect(fromLagos('2027-01-03T09:00')).toBe('2027-01-03T08:00:00.000Z');
    expect(toLagos('2027-01-03T08:00:00.000Z')).toBe('2027-01-03T09:00');
  });
  it('lets a role that only looks see results and no buttons', () => {
    expect(renderToStaticMarkup(<AnnouncementsView data={list} />)).toContain('Pause');
    const html = renderToStaticMarkup(<AnnouncementsView data={{ ...list, can_write: false }} />);
    expect(html).toContain('800');
    expect(html).not.toContain('Pause</button>');
    expect(html).not.toContain('New announcement');
  });
  it('says what the popup will do, in one line', () => {
    const d = { ...EMPTY, link: 'blog:a', button: 'Read it' };
    expect(popupLine(d)).toBe('Shows up to 3 times, at least 1 day apart, until they tap “Read it”.');
    expect(popupLine({ ...d, pop_times: 0, pop_gap_minutes: 360 })).toBe('Shows again and again, at least 6 hours apart, until they close it or they tap “Read it”.');
    expect(popupLine({ ...d, pop_times: 2, pop_gap_minutes: 15, pop_stop: false })).toBe('Shows up to 2 times, at least 15 minutes apart.');
    expect(popupLine({ ...d, pop_times: null, pop_gap_minutes: null })).toContain('earlier rule');
    expect([popupType(d), popupType({ ...d, link: '' }), popupType({ ...d, link: '', category: 'service' }), popupType({ ...d, pop_type: 'event' })]).toEqual(['post', 'promo', 'update', 'event']);
  });
  it('shows the behaviour of the popup only for a popup', () => {
    const make = (kinds: ('popup' | 'bell')[]) => renderToStaticMarkup(<AnnouncementComposer id={null} start={{ ...EMPTY, kinds }} options={{ categories: [], areas: [], plans: [] }} onDone={() => undefined} />);
    expect(make(['popup'])).toContain('Show at most');
    expect(make(['bell'])).not.toContain('Show at most');
  });
  it('shows the composer and every kind of preview', () => {
    const start = { ...EMPTY, title: 'Invite friends, earn credit', body: 'Share your code.', link: 'plug', button: 'See my code' };
    expect(renderToStaticMarkup(<AnnouncementComposer id={null} start={start} options={{ categories: [], areas: [], plans: [] }} onDone={() => undefined} />)).toContain('Opens in the app: Plug Track');
    expect(renderToStaticMarkup(<AnnouncementPreview draft={start} kind="popup" />)).toContain('Not now');
    expect(renderToStaticMarkup(<AnnouncementPreview draft={start} kind="whatsapp" />)).toContain('Reply STOP');
  });
});
