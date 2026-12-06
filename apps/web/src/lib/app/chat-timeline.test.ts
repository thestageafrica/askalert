import { describe, expect, it } from 'vitest';
import { buildChatTimeline, formatChatDayLabel } from './chat-timeline';

describe('chat timeline', () => {
  it('labels today for same calendar day', () => {
    const now = new Date();
    const label = formatChatDayLabel(now.toISOString());
    expect(label).toBe('Today');
  });

  it('groups consecutive agent messages', () => {
    const base = new Date('2026-12-06T12:00:00Z').toISOString();
    const soon = new Date('2026-12-06T12:02:00Z').toISOString();
    const items = buildChatTimeline([
      {
        id: '1',
        from: 'agent',
        text: 'Hi',
        at: '13:00',
        createdAtIso: base,
      },
      {
        id: '2',
        from: 'agent',
        text: 'Second',
        at: '13:02',
        createdAtIso: soon,
      },
    ]);
    const messages = items.filter((item) => item.kind === 'message');
    expect(messages).toHaveLength(2);
    expect(messages[0]?.kind === 'message' && messages[0].group).toBe('start');
    expect(messages[1]?.kind === 'message' && messages[1].group).toBe('end');
  });
});