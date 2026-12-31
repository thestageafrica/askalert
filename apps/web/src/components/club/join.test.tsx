import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/auth/auth-provider', () => ({ useAuth: () => ({ user: null, profile: null }) }));

import { clubSchema, groupSchema } from '../../lib/app/club';
import { ClubIntro } from '../app/club-shared';
import { GROUP_CONSENT, GroupStep, JoinCodeStep, LeaveText } from './join';

const club = (over: object = {}) => clubSchema.parse({ side: 'import', headline: 'Import together', intro: 'One price.', join_fee_minor: 0, joined: false, level: null, by_code: true, interest: [], ...over });
const html = (node: React.ReactElement) => renderToStaticMarkup(node);

describe('joining and leaving the club', () => {
  it('shows the message to send, and carries the code only in the WhatsApp link', () => {
    const out = html(<JoinCodeStep code="IC-7K3M9QAB" secondsLeft={600} onAgain={() => undefined} />);
    expect(out).toContain('JOIN IVY CLUB IC-7K3M9QAB');
    const links = [...out.matchAll(/href="([^"]*)"/g)].map((m) => m[1] ?? '');
    expect(links).toHaveLength(1);
    expect(links[0]).toMatch(/^https:\/\/wa\.me\/\d+\?text=JOIN/);
    expect(html(<JoinCodeStep code="IC-7K3M9QAB" secondsLeft={0} onAgain={() => undefined} />)).toMatch(/expired.*Get a new code/);
  });
  it('gives the group button to a member, or says it is coming, or nothing when the switch is off', () => {
    const link = 'https://chat.whatsapp.com/AbCdEf123456';
    expect(html(<GroupStep group={{ status: 'ready', link }} />)).toMatch(/href="https:\/\/chat\.whatsapp\.com\/AbCdEf123456"[^>]*rel="noopener noreferrer"/);
    expect(html(<GroupStep group={{ status: 'waiting', link: null }} />)).toContain('arrive soon');
    expect(html(<GroupStep group={{ status: 'off', link: null }} />)).toBe('');
    expect(groupSchema.safeParse({ status: 'ready', link: 'https://evil.test/x' }).success).toBe(false);
  });
  it('falls back to the plain join, and offers leaving only to members', () => {
    expect(html(<ClubIntro club={club()} onChange={() => undefined} />)).toContain('with a message on WhatsApp');
    const plain = html(<ClubIntro club={club({ by_code: false })} onChange={() => undefined} />);
    expect(plain).not.toContain('WhatsApp');
    expect(plain).not.toContain('Leave the club');
    expect(html(<ClubIntro club={club({ joined: true })} onChange={() => undefined} />)).toMatch(/You have joined.*Leave the club/);
  });
  it('says what leaving does, and keeps the agreed consent words', () => {
    expect(html(<LeaveText side="import" />)).toMatch(/wishlist.*already paid.*new code.*leave the WhatsApp group yourself/);
    expect(GROUP_CONSENT.text).toBe('I understand that joining the club’s WhatsApp group shows my WhatsApp number to the other members of that group, and that the group is not run by AskAlert’s bot.');
  });
});
