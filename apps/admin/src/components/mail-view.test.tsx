import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { mailReachLine, type MailHome } from '../lib/mail';
import { MailComposer, MailPreview } from './mail-composer';
import { SentMailView } from './mail-view';

(globalThis as { React?: typeof React }).React = React;
const home: MailHome = { on: true, can_write: true, can_offer: true, super: false, sent_today: 1, queued: 0, settings: { daily_cap: 40, staff_hour: 30, many_people: 20, address: 'Lagos' }, templates: [], rows: [] };
const ada = { id: '11111111-1111-4111-8111-111111111111', name: 'Ada O.', code: 'AK-AWM-XVC', email: 'a•••@example.com' };

describe('Mail', () => {
  it('shows the chips, the category and the buttons', () => {
    const html = renderToStaticMarkup(<MailComposer home={home} startPeople={[ada]} onDone={() => undefined} />);
    expect(html).toContain('Ada O. · AK-AWM-XVC');
    expect(html).toContain('Account message');
    expect(html).not.toContain('a•••@example.com');
    expect(renderToStaticMarkup(<MailComposer home={{ ...home, can_offer: false }} startPeople={[ada]} onDone={() => undefined} />)).not.toContain('Offers and news');
  });
  it('fills the fields and shows hostile text as text', () => {
    const html = renderToStaticMarkup(<MailPreview wide={false} address="" sample={{ first_name: 'Ada', user_id: ada.code }} draft={{ category: 'account', subject: 'Hi {first_name}', body: '**{user_id}** <script>alert(1)</script> [x](javascript:alert(1))' }} />);
    expect(html).toContain('Hi Ada');
    expect(html).toContain('<strong>AK-AWM-XVC</strong>');
    expect(html).not.toMatch(/<script|href="javascript/);
  });
  it('says who is left out and what waits for tomorrow', () => {
    expect(mailReachLine({ chosen: 3, gets: 1, left_today: 40 })).toBe('1 person gets this email. 2 people left out: no email address, or no to offers and news.');
    expect(mailReachLine({ chosen: 90, gets: 90, left_today: 39 })).toContain('39 more emails go today');
  });
  it('shows each person with a masked address and why it failed', () => {
    const html = renderToStaticMarkup(<SentMailView canStop={false} onBack={() => undefined} onStopped={() => undefined} mail={{ id: 'm', subject: 'Hello', body: 'Hi', category: 'account', status: 'sent', starts_at: '2027-01-01T08:00:00Z', at: '2027-01-01T08:00:00Z', by: 'Support', people: [{ user_id: ada.id, name: ada.name, code: ada.code, email: ada.email, status: 'bounced', reason: 'bounced', at: null }] }} />);
    expect(html).toContain('the address does not take mail');
    expect(html).toContain('a•••@example.com');
  });
});
