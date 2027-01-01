/** An email that staff wrote in Admin, Mail: the brand layout around the small set of safe formatting. */
import type { BrandedEmail } from './email.ts';
import { renderAuthEmailHtml, renderAuthEmailText } from './layout.ts';
import { mailLeftovers, mergeFields, plainFields, plainRich, renderRich, type MergeValues } from './rich-text.ts';

export type StaffMail = { subject: string; body: string; category: 'account' | 'offer'; fields: MergeValues; address?: string };
export type StaffMailOptions = { logoUrl: string; siteUrl: string; supportEmail: string; imageUrl: (path: string) => string; unsubscribeUrl?: string };

const oneLine = (value: string): string => value.replace(/\s+/g, ' ').trim();

export function renderStaffMail(mail: StaffMail, options: StaffMailOptions): BrandedEmail {
  const values = mail.fields;
  const body = plainFields(mail.body);
  // The last look before it leaves: a field that was never filled in must not reach a person.
  if (mailLeftovers(mail.subject.replace(/^\[Test\] /, ''), mail.body).length > 0) throw new Error('placeholder_left');
  // An offer without a way to stop it must never go out.
  if (mail.category === 'offer' && !options.unsubscribeUrl) throw new Error('unsubscribe_missing');
  const subject = oneLine(mergeFields(plainFields(mail.subject), values, false)).slice(0, 150);
  const text = mergeFields(plainRich(body, options.siteUrl), values, false);
  const layout = {
    logoUrl: options.logoUrl, siteUrl: options.siteUrl, preheader: oneLine(text).slice(0, 140), headline: subject, intro: text, label: mail.category === 'offer' ? 'Offers and news' : 'Your account',
    richHtml: mergeFields(renderRich(body, { mode: 'email', siteUrl: options.siteUrl, imageUrl: options.imageUrl }), values, true),
    footerNote: mail.category === 'offer' ? 'You get this because you accept offers and news from AskAlert.' : 'You get this because you have an AskAlert account. Reply to this email to reach our support team.',
    unsubscribeUrl: mail.category === 'offer' ? options.unsubscribeUrl : undefined, supportEmail: options.supportEmail, address: mail.address,
  };
  return { brand: 'askalert-branded-v1', subject, html: renderAuthEmailHtml(layout), text: renderAuthEmailText(layout) };
}
