import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ChatRow } from '../../lib/chat/chat-list';

vi.stubGlobal('React', React);
const { ChatList, ChatListRow } = await import('./chat-list');
const { Composer, CostLine } = await import('./composer');
const { ImageViewer, stepTo } = await import('./image-viewer');
const { MessageList, OutgoingBubble } = await import('./message-list');

const none = () => undefined;
const row: ChatRow = { id: 'c1', assistant: false, name: 'Ada Cleaning', photoUrl: null, chip: 'House · AC servicing', state: 'awaiting_payment', lastText: 'Photo', lastKind: 'image', lastAt: null, unread: 3, pinned: false, archived: false };
const cost = { units: 3, extra_cost_minor: 0, affordable: true, text: { units: 1, extra_cost_minor: 0, affordable: true } };
const used = { ...cost, affordable: false, text: { units: 1, extra_cost_minor: 500, affordable: false } };

/** Every button and link says what it does, and every field has a name. */
function named(html: string) {
  for (const [, attrs = '', inner = ''] of html.matchAll(/<(?:button|a)\b([^>]*)>(.*?)<\/(?:button|a)>/gs)) {
    const words = inner.replace(/<([a-z]+)[^>]*aria-hidden[^>]*>.*?<\/\1>/gs, '').replace(/<[^>]+>/g, '').trim();
    expect(/aria-label="[^"]+"/.test(attrs) || words.length > 0, attrs).toBe(true);
  }
  for (const [, attrs = ''] of html.matchAll(/<(?:input|textarea)\b([^>]*)>/g)) expect(/aria-label=|type="file"/.test(attrs), attrs).toBe(true);
  for (const [, attrs = ''] of html.matchAll(/<img\b([^>]*)>/g)) expect(attrs).toMatch(/alt="[^"]*"/);
}

describe('chat list', () => {
  const list = (props: Partial<React.ComponentProps<typeof ChatList>>) => renderToStaticMarkup(
    <ChatList rows={[row]} loading={false} failed={false} onRetry={none} hrefFor={(id) => `/app/chat/open/?id=${id}`} onMark={none} empty={{ title: 'No chats yet', line: 'Make a request.', action: { href: '/app/request/', label: 'Make a request' } }} {...props} />);
  it('shows the name, service, state in words, a photo and the unread count', () => {
    const html = list({});
    for (const words of ['Ada Cleaning', 'House · AC servicing', 'Awaiting payment', 'Photo', '3<span class="sr-only"> unread</span>']) expect(html).toContain(words);
    expect(html).toContain('aria-pressed="true"');
    named(html);
  });
  it('loading, failed and empty each say so and offer the next step', () => {
    expect(list({ rows: [], loading: true })).toContain('aria-label="Loading your chats"');
    expect(list({ rows: [], failed: true })).toMatch(/role="alert".*did not load.*Try again/s);
    expect(list({ rows: [] })).toContain('href="/app/request/"');
  });
  it('without a way to save marks there is no menu', () => {
    expect(renderToStaticMarkup(<ul><ChatListRow row={row} href="/x/" active={false} /></ul>)).not.toContain('Options for');
  });
});

describe('message box', () => {
  const box = (props: Partial<React.ComponentProps<typeof Composer>> = {}) => renderToStaticMarkup(
    <Composer mode="buyer" onSend={none} cost={cost} refreshCost={none} allowance="46 of 60 chat messages left" quickReplies={['Thanks']} photosAllowed contactsPrivate ready {...props} />);
  it('names every control and shows what is left', () => {
    const html = box();
    expect(html).toContain('46 of 60 chat messages left');
    expect(html).toContain('aria-label="Attach a photo"');
    named(html);
  });
  it('says what a photo uses, and where to fix it when there is nothing left', () => {
    const line = (c: typeof cost, photos: number, mode: 'buyer' | 'vendor' = 'buyer') => renderToStaticMarkup(<CostLine mode={mode} cost={c} photos={photos} allowance={null} />);
    expect(line(cost, 1)).toContain('This uses 3 of your messages.');
    expect(line(cost, 0)).toBe('');
    expect(line(used, 0)).toMatch(/credit does not cover another.*href="\/app\/plan\/?".*href="\/app\/credits\/?"/s);
    expect(line(used, 1, 'vendor')).toMatch(/do not have enough left.*href="\/vendor\/plan\/?".*href="\/vendor\/credits\/?"/s);
  });
});

describe('messages', () => {
  const message = { id: 'm1', from: 'vendor' as const, text: 'Good morning', at: '09:00', createdAtIso: '2026-12-01T08:00:00Z', filtered: false, photos: [], deliveredAt: '09:00' };
  const list = (props: Partial<React.ComponentProps<typeof MessageList>> = {}) => renderToStaticMarkup(
    <MessageList mode="buyer" messages={[message, { ...message, id: 'm2', from: 'buyer', text: 'Hello' }]} peerName="Ada Cleaning" peerPhotoUrl={null} requestHref={null} more={false} loadingOlder={false}
      onLoadOlder={none} outgoing={[]} onRetry={none} onDiscard={none} {...props} />);
  it('is a labelled log with sent and received messages', () => {
    const html = list();
    expect(html).toContain('role="log"');
    expect(html).toContain('Messages with Ada Cleaning');
    for (const words of ['Good morning', 'Hello', 'Delivered']) expect(html).toContain(words);
    named(html);
  });
  it('offers older messages only when there are some', () => {
    expect(list()).not.toContain('Load older messages');
    expect(list({ more: true })).toContain('Load older messages');
  });
  it('a message that did not go says why, with retry and the way to upgrade', () => {
    const item = { id: 'o', text: 'Hi', photo: null, state: 'failed' as const, problem: 'You have used your chat messages.', upgrade: true };
    const html = renderToStaticMarkup(<OutgoingBubble item={item} mode="vendor" onRetry={none} onDiscard={none} />);
    expect(html).toMatch(/Not sent\. You have used your chat messages\..*href="\/vendor\/plan\/?".*Try again.*Delete/s);
    expect(renderToStaticMarkup(<OutgoingBubble item={{ ...item, state: 'sending' }} mode="vendor" onRetry={none} onDiscard={none} />)).toContain('Sending');
  });
});

describe('photo viewer', () => {
  const images = ['a', 'b', 'c'].map((id) => ({ id, alt: `Photo ${id}`, load: async () => null }));
  it('is a named dialog that can close, zoom and move', () => {
    const html = renderToStaticMarkup(<ImageViewer images={images} startId="b" onClose={none} />);
    expect(html).toContain('role="dialog" aria-modal="true" aria-label="Photo b"');
    expect(html).toContain('Photo 2 of 3');
    for (const label of ['Close photo', 'Zoom in', 'Zoom out', 'Previous photo', 'Next photo']) expect(html).toContain(`aria-label="${label}"`);
    named(html);
  });
  it('stops at both ends', () => expect([stepTo(0, -1, 3), stepTo(1, 1, 3), stepTo(2, 1, 3)]).toEqual([0, 2, 2]));
});
