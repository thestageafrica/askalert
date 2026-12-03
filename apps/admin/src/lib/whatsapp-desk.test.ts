import { describe, expect, it } from 'vitest';
import {
  fillCannedVariables,
  filterDeskThreads,
  formatCountdown,
  formatWaiting,
  freeformWindowRemainingMs,
  isRetrySafe,
  mapFailReason,
  mergeMessagesById,
  type DeskMessage,
  type DeskThread,
} from './whatsapp-desk';

function sampleThread(overrides: Partial<DeskThread> = {}): DeskThread {
  return {
    id: 't1',
    requestId: 'REQ-42',
    humanControlled: false,
    needsReply: false,
    deskStatus: 'bot_active',
    deskSeq: 1,
    lastInboundAt: null,
    updatedAt: '2026-12-01T10:00:00.000Z',
    phoneLast4: '1234',
    profileName: 'Ada',
    captureStep: null,
    assignedTo: null,
    tags: [],
    lastMessagePreview: 'Need a plumber',
    lastMessageAt: '2026-12-01T09:00:00.000Z',
    lastMessageDirection: 'in',
    unreadCount: 0,
    waitingMs: 0,
    lastReadSeq: 0,
    ...overrides,
  };
}

describe('freeform window', () => {
  it('is open within 24h minus 5m margin', () => {
    const now = Date.parse('2026-12-01T12:00:00.000Z');
    const inbound = new Date(now - 3 * 60 * 60 * 1000).toISOString();
    expect(freeformWindowRemainingMs(inbound, now)).toBeGreaterThan(0);
  });

  it('is closed when last inbound is 25h ago', () => {
    const now = Date.parse('2026-12-01T12:00:00.000Z');
    const inbound = new Date(now - 25 * 60 * 60 * 1000).toISOString();
    expect(freeformWindowRemainingMs(inbound, now)).toBe(0);
    expect(formatCountdown(0)).toBe('Closed');
  });
});

describe('failure mapping', () => {
  it('maps 131047 to template guidance', () => {
    expect(mapFailReason('131047')).toMatch(/24-hour window/i);
  });

  it('blocks retry after ambiguous timeout', () => {
    expect(isRetrySafe('ambiguous_timeout', true)).toBe(false);
  });
});

describe('poll merge', () => {
  it('dedupes by id and keeps order by seq', () => {
    const a: DeskMessage = {
      id: '1',
      threadId: 't',
      seq: 1,
      senderRole: 'buyer',
      authorAdminId: null,
      direction: 'in',
      kind: 'text',
      body: 'hi',
      status: 'received',
      failReason: null,
      errorCode: null,
      retryable: false,
      channelMessageId: null,
      createdAt: '2026-12-01T10:00:00.000Z',
    };
    const b: DeskMessage = { ...a, id: '2', seq: 2, body: 'there' };
    const updated: DeskMessage = { ...a, status: 'read', body: 'hi!' };
    const merged = mergeMessagesById([a, b], [updated]);
    expect(merged).toHaveLength(2);
    expect(merged[0]?.body).toBe('hi!');
    expect(merged[1]?.id).toBe('2');
  });

  it('merges isInternal when updating by id', () => {
    const base: DeskMessage = {
      id: 'n1',
      threadId: 't',
      seq: 5,
      senderRole: 'admin',
      authorAdminId: 'admin-1',
      direction: 'out',
      kind: 'note',
      body: 'check vendor',
      status: 'sent',
      failReason: null,
      errorCode: null,
      retryable: false,
      channelMessageId: null,
      createdAt: '2026-12-01T10:00:00.000Z',
      isInternal: true,
    };
    const incoming: DeskMessage = { ...base, body: 'check vendor again' };
    const merged = mergeMessagesById([base], [incoming]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.isInternal).toBe(true);
    expect(merged[0]?.body).toBe('check vendor again');
  });
});

describe('filterDeskThreads', () => {
  const adminId = 'admin-a';
  const threads = [
    sampleThread({ id: '1', deskStatus: 'bot_active' }),
    sampleThread({
      id: '2',
      deskStatus: 'needs_human',
      assignedTo: adminId,
      needsReply: true,
      humanControlled: true,
    }),
    sampleThread({ id: '3', deskStatus: 'resolved', assignedTo: adminId }),
    sampleThread({ id: '4', deskStatus: 'human_active', assignedTo: null }),
  ];

  it('filters mine', () => {
    const out = filterDeskThreads(threads, 'mine', { adminId });
    expect(out.map((t) => t.id)).toEqual(['2', '3']);
  });

  it('filters unassigned excluding resolved', () => {
    const out = filterDeskThreads(threads, 'unassigned', { adminId });
    expect(out.map((t) => t.id)).toEqual(['1', '4']);
  });

  it('filters needs_human', () => {
    const out = filterDeskThreads(threads, 'needs_human', { adminId });
    expect(out.map((t) => t.id)).toEqual(['2']);
  });

  it('filters vendor by tag or partyRole', () => {
    const withVendor = [
      ...threads,
      sampleThread({ id: '5', tags: ['vendor'] }),
      sampleThread({ id: '6', partyRole: 'vendor', tags: [] }),
    ];
    const out = filterDeskThreads(withVendor, 'vendor', { adminId });
    expect(out.map((t) => t.id).sort()).toEqual(['5', '6']);
  });

  it('searches name, request id, phone and preview', () => {
    const out = filterDeskThreads(threads, 'all', { query: 'plumber' });
    expect(out).toHaveLength(4);
    const byRef = filterDeskThreads(threads, 'all', { query: 'req-42' });
    expect(byRef).toHaveLength(4);
    const byPhone = filterDeskThreads(threads, 'all', { query: '1234' });
    expect(byPhone).toHaveLength(4);
    const byName = filterDeskThreads(threads, 'all', { query: 'ada' });
    expect(byName).toHaveLength(4);
    const none = filterDeskThreads(threads, 'all', { query: 'zzzz' });
    expect(none).toHaveLength(0);
  });
});

describe('fillCannedVariables', () => {
  it('replaces name and request_ref placeholders', () => {
    const body = 'Hi {{name}}, your ref is {{request_ref}}.';
    expect(
      fillCannedVariables(body, { name: 'Ada', request_ref: 'REQ-42' }),
    ).toBe('Hi Ada, your ref is REQ-42.');
  });

  it('clears missing variables', () => {
    expect(fillCannedVariables('Hello {{name}}', {})).toBe('Hello ');
  });
});

describe('formatWaiting', () => {
  it('formats minutes only', () => {
    expect(formatWaiting(12 * 60 * 1000)).toBe('12m');
  });

  it('formats hours and minutes', () => {
    expect(formatWaiting((2 * 60 + 5) * 60 * 1000)).toBe('2h 5m');
  });

  it('shows 0m for zero or negative', () => {
    expect(formatWaiting(0)).toBe('0m');
    expect(formatWaiting(-100)).toBe('0m');
  });
});