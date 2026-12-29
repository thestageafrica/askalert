import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('React', React);
const rpc = vi.fn();
vi.mock('../../lib/auth/supabase-auth', () => ({ authClient: () => ({ rpc }) }));
const { BlockSheet, TalkBar } = await import('./chat-people');
const { BlockedList } = await import('./blocked-list-view');
const { ChatScreen } = await import('./chat-screen');
const { REPORT_CATEGORIES } = await import('../../lib/app/chat-report');
const { ReportProblemSheet } = await import('../app/report-problem-sheet');
const { fetchTalk, listBlocked, peopleRefusal, setBlocked, talkLine } = await import('../../lib/chat/chat-people');

const none = () => undefined;
beforeEach(() => rpc.mockReset());

describe('block menu', () => {
  it('says what a block does before it is made, with a Cancel', () => {
    const html = renderToStaticMarkup(<BlockSheet open busy={false} error={null} onCancel={none} onBlock={none} />);
    for (const words of ['role="dialog"', 'Block this person?', 'in the app or on WhatsApp', 'Your bookings, payments and refunds with them continue.', 'Cancel', '>Block<']) expect(html).toContain(words);
    expect(renderToStaticMarkup(<BlockSheet open={false} busy={false} error={null} onCancel={none} onBlock={none} />)).toBe('');
  });

  it('the blocked person reads only the neutral line, and has nothing to press', () => {
    const html = renderToStaticMarkup(<TalkBar talk={{ state: 'unavailable', until: null }} busy={false} onUnblock={none} />);
    expect(html).toContain('This person is not available to chat.');
    expect(html).not.toMatch(/block|button/i);
    expect(peopleRefusal('chat_unavailable')).toBe('This person is not available to chat.');
  });

  it('the blocker can unblock, and a paused person sees until when', () => {
    expect(renderToStaticMarkup(<TalkBar talk={{ state: 'blocked_by_me', until: null }} busy={false} onUnblock={none} />)).toMatch(/You blocked this person.*<button[^>]*>.*Unblock/s);
    expect(talkLine({ state: 'paused', until: '2026-12-31T10:00:00Z' })).toMatch(/until 31 December\. Your bookings and payments continue/);
    expect(talkLine({ state: 'open', until: null })).toBeNull();
  });

  it('the line takes the place of the message box', () => {
    const screen = (closed: React.ReactNode) => renderToStaticMarkup(
      <ChatScreen title="Ada" photoUrl={null} assistant={false} chip="Chat" state={null} backHref="/app/chats/" menu={[]} privacy="" status="loading" onReload={none} notice={null} rail={null} closed={closed}
        list={{ mode: 'buyer', messages: [], peerName: 'Ada', peerPhotoUrl: null, requestHref: null, more: false, loadingOlder: false, onLoadOlder: none, outgoing: [], onRetry: none, onDiscard: none }}
        composer={{ onSend: none, cost: null, refreshCost: none, allowance: null, quickReplies: [], photosAllowed: false, contactsPrivate: true, ready: true }} />);
    expect(screen(null)).toContain('<textarea');
    expect(screen(<p>closed line</p>)).not.toContain('<textarea');
  });

  it('asks the database, and says the daily limit in words', async () => {
    rpc.mockResolvedValueOnce({ data: { state: 'blocked_by_me', until: null }, error: null });
    expect(await setBlocked('c1', true)).toEqual({ ok: true, talk: { state: 'blocked_by_me', until: null } });
    expect(rpc).toHaveBeenLastCalledWith('chat_block_set', { p_conversation_id: 'c1', p_on: true });
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'block_limit' } });
    expect(await setBlocked('c1', true)).toMatchObject({ ok: false, error: expect.stringContaining('several people today') });
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
    expect((await fetchTalk('c1')).state).toBe('open');
  });
});

describe('Blocked list', () => {
  const row = { id: 'b1', conversation_id: 'c1', mode: 'buyer' as const, blocked_at: '2026-12-20T10:00:00Z', name: 'Ada Cleaning', about: 'House cleaning' };
  const list = (rows: React.ComponentProps<typeof BlockedList>['rows']) => renderToStaticMarkup(<BlockedList rows={rows} busyId={null} onUnblock={none} onRetry={none} />);
  it('shows each person with their own Unblock button', () => {
    const html = list([row, { ...row, id: 'b2', mode: 'vendor', name: null }]);
    expect(html).toContain('aria-label="Unblock Ada Cleaning"');
    expect(html).toContain('aria-label="Unblock A buyer"');
    expect(html).toContain('About: House cleaning');
  });
  it('loading, failed and empty each say so', () => {
    expect(list(undefined)).toContain('aria-label="Loading blocked people"');
    expect(list(null)).toMatch(/role="alert".*did not load.*Try again/s);
    expect(list([])).toContain('You have not blocked anyone.');
  });
  it('reads the list, and a failure is not an empty list', async () => {
    rpc.mockResolvedValueOnce({ data: [row], error: null });
    expect(await listBlocked()).toEqual([row]);
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
    expect(await listBlocked()).toBeNull();
  });
});

describe('report form', () => {
  it('has every reason and an optional note, and says the other person is not told', () => {
    const html = renderToStaticMarkup(<ReportProblemSheet conversationId="c1" relay target={{ messageId: null }} onClose={none} onSent={none} />);
    for (const item of REPORT_CATEGORIES) expect(html).toContain(item.label);
    expect(html).toContain('(optional, no names, numbers or addresses)');
    expect(html).toContain('The other person is not told.');
    expect(html).toContain('maxLength="280"');
  });
});
