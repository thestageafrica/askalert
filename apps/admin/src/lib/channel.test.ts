import { describe, expect, it } from 'vitest';
import { channelPost, channelProblem, checkPost, cleanLink, clickTable, lastWeek, numbersSchema } from './channel';

describe('the weekly Channel post', () => {
  const groups = ['Cleaning', 'Catering', 'AC repair', 'Shortlets', 'Moving', 'Tailoring', 'Printing'].map((name, i) => ({ name, count: 20 - i }));

  it('is the last whole week, Monday to Sunday, in Lagos', () => {
    expect(lastWeek(Date.parse('2026-12-31T10:00:00Z'))).toEqual({ from: '2026-12-21', to: '2026-12-27' });
    // Sunday 23:30 in London is already Monday in Lagos.
    expect(lastWeek(Date.parse('2026-12-27T23:30:00Z'))).toEqual({ from: '2026-12-21', to: '2026-12-27' });
    expect(lastWeek(Date.parse('2026-12-27T10:00:00Z'))).toEqual({ from: '2026-12-14', to: '2026-12-20' });
  });

  it('has the tag, five kinds and the rest together, in under 60 words, and passes its own check', () => {
    const text = channelPost({ enough: true, groups, other: 6 });
    expect(text.startsWith('[Everyone]')).toBe(true);
    expect(text).toContain('Other services: 35');
    expect(text).not.toContain('Printing');
    expect(text.split(/\s+/).length).toBeLessThan(60);
    expect(checkPost(text)).toEqual([]);
  });

  it('refuses an answer with a count under five', () => {
    expect(numbersSchema.safeParse({ enough: true, groups: [{ name: 'A', count: 4 }], other: null }).success).toBe(false);
    expect(numbersSchema.safeParse({ enough: true, groups: [], other: 3 }).success).toBe(false);
  });
});

describe('the post check', () => {
  it.each([
    ['Call 0803 123 4567 now', /phone/], ['Write to me at a.b@gmail.com', /email/], ['See https://bit.ly/x', /askalert\.com/], ['Join chat.whatsapp.com/abc', /askalert\.com/],
    ['Ivy Club is open', /Ivy/], ['Enter the prize draw', /Prize/], ['Big savings today', /savings/], ['Prices in dollars', /dollars/], ['Only $50', /dollars/], ['Try paying in parts', /parts/],
  ])('warns about: %s', (text, want) => expect(checkPost(text).join(' ')).toMatch(want));

  it.each(['[Buyers] Compare two quotes before you choose. Ask at askalert.com/channel?src=website', '[Vendors] Add 3 clear photos. Reply within 30 minutes.', 'We now cover 12 services in Lekki, from 9 to 5.'])(
    'says nothing about: %s', (text) => expect(checkPost(text)).toEqual([]));
});

it('adds the clicks up by place and by day, and explains a refused link', () => {
  const t = clickTable([{ day: '2026-12-30', source: 'flyer', clicks: 2 }, { day: '2026-12-31', source: 'flyer', clicks: 3 }, { day: '2026-12-31', source: 'home', clicks: 1 }]);
  expect(t.bySource.find((r) => r.source === 'Flyer or QR code')?.clicks).toBe(5);
  expect(t.days).toEqual([{ day: '2026-12-31', clicks: 4 }, { day: '2026-12-30', clicks: 2 }]);
  expect(channelProblem('channel_link_invalid')).toContain('whatsapp.com/channel');
});

describe('saving a link', () => {
  it('keeps the link and drops what WhatsApp or a copy puts around it', () => {
    expect(cleanLink('  https://chat.whatsapp.com/AbC123?mode=ems_copy_t \n')).toBe('https://chat.whatsapp.com/AbC123');
    expect(cleanLink('\u200Bhttps://whatsapp.com/channel/0029Va#x')).toBe('https://whatsapp.com/channel/0029Va');
  });
  it('says the true reason, and an unknown one with its code', () => {
    expect(channelProblem('UPDATE requires a WHERE clause', '21000')).toContain('537');
    expect(channelProblem('TypeError: Failed to fetch')).toContain('could not be reached');
    expect(channelProblem('something new', 'XX000')).toBe('The server refused the change. Reason: something new (XX000).');
  });
});
