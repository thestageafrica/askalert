import { describe, expect, it } from 'vitest';
import {
  combinedTitleCount,
  groupNotificationsByDay,
  insertNotification,
  maskNotificationText,
  notificationHref,
  unreadForAdmin,
  type NotificationRow,
} from './notification-logic';

function row(overrides: Partial<NotificationRow> = {}): NotificationRow {
  return {
    id: 'n1',
    dedupeKey: 'human_requested:t1',
    audience: 'all',
    audienceRole: null,
    audienceAdminId: null,
    createdAt: '2026-12-07T10:00:00.000Z',
    ...overrides,
  };
}

describe('notify dedupe and read state', () => {
  it('inserts once for the same dedupe key', () => {
    const first = insertNotification([], row());
    const second = insertNotification(first.rows, row({ id: 'n2' }));
    expect(first.inserted).toBe(true);
    expect(second.inserted).toBe(false);
    expect(second.rows).toHaveLength(1);
  });

  it('keeps a separate unread flag per admin', () => {
    const notifications = [
      row(),
      row({ id: 'n2', dedupeKey: 'assigned:t1', audience: 'admin', audienceAdminId: 'admin-a' }),
    ];
    const shared = unreadForAdmin({
      notifications,
      reads: [{ notificationId: 'n1', adminId: 'admin-a', readAt: '2026-12-07T11:00:00.000Z' }],
      adminId: 'admin-b',
      roles: ['admin_support'],
    });
    const reader = unreadForAdmin({
      notifications,
      reads: [{ notificationId: 'n1', adminId: 'admin-a', readAt: '2026-12-07T11:00:00.000Z' }],
      adminId: 'admin-a',
      roles: ['admin_support'],
    });
    expect(shared).toBe(1);
    expect(reader).toBe(1);
  });

  it('hides another admin’s direct notification', () => {
    const count = unreadForAdmin({
      notifications: [row({ audience: 'admin', audienceAdminId: 'admin-a' })],
      reads: [],
      adminId: 'admin-b',
      roles: ['admin_operations'],
    });
    expect(count).toBe(0);
  });
});

describe('deep links and title count', () => {
  it('builds a thread deep link with a trailing slash', () => {
    expect(notificationHref('/whatsapp?thread=abc')).toBe('/whatsapp/?thread=abc');
    expect(notificationHref(null)).toBe('/notifications/');
    expect(notificationHref('/admin/visit-photos/')).toBe('/visit-photos/');
  });

  it('shows one count when the bell and the desk both see the same wait', () => {
    expect(combinedTitleCount(1, 1)).toBe(1);
    expect(combinedTitleCount(0, 2)).toBe(2);
  });
});

describe('masking', () => {
  it('keeps the last 4 digits of a phone and drops the rest', () => {
    const masked = maskNotificationText('Call +234 802 604 7303 or 08031234567');
    expect(masked).toContain('····7303');
    expect(masked).toContain('····4567');
    expect(masked).not.toMatch(/\d{8,}/);
    expect(masked).not.toContain('8026047303');
  });

  it('leaves a short code alone', () => {
    expect(maskNotificationText('Request 1234 is ready')).toBe('Request 1234 is ready');
  });
});

describe('grouping', () => {
  it('splits today and earlier in Lagos', () => {
    const now = new Date('2026-12-07T12:00:00.000Z');
    const grouped = groupNotificationsByDay(
      [
        { createdAt: '2026-12-07T08:00:00.000Z' },
        { createdAt: '2026-12-06T20:00:00.000Z' },
      ],
      now,
      'Africa/Lagos',
    );
    expect(grouped.today).toHaveLength(1);
    expect(grouped.earlier).toHaveLength(1);
  });
});
