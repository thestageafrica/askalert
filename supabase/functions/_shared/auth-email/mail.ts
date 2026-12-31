/** An email that staff wrote in Admin, Mail: the brand layout around the small set of safe formatting. */
import type { BrandedEmail } from './email.ts';
import { renderAuthEmailHtml, renderAuthEmailText } from './layout.ts';
import { mergeFields, plainRich, renderRich } from './rich-text.ts';

export type StaffMail = { subject: string; body: string; category: 'account' | 'offer'; firstName: string; code: string; address?: string };
export type StaffMailOptions = { logoUrl: string; siteUrl: string; supportEmail: string; imageUrl: (path: string) => string; unsubscribeUrl?: string };

const oneLine = (value: string): string => value.replace(/\s+/g, ' ').trim();

export function renderStaffMail(mail: StaffMail, options: StaffMailOptions): BrandedEmail {
  const values = { first_name: mail.firstName, user_id: mail.code };
  // An offer without a way to stop it must never go out.
  if (mail.category === 'offer' && !options.unsubscribeUrl) throw new Error('unsubscribe_missing');
  const subject = oneLine(mergeFields(mail.subject, values, false)).slice(0, 150);
  const text = mergeFields(plainRich(mail.body, options.siteUrl), values, false);
  const layout = {
    logoUrl: options.logoUrl, siteUrl: options.siteUrl, preheader: oneLine(text).slice(0, 140), headline: subject, intro: text, label: mail.category === 'offer' ? 'Offers and news' : 'Your account',
    richHtml: mergeFields(renderRich(mail.body, { mode: 'email', siteUrl: options.siteUrl, imageUrl: options.imageUrl }), values, true),
    footerNote: mail.category === 'offer' ? 'You get this because you accept offers and news from AskAlert.' : 'You get this because you have an AskAlert account. Reply to this email to reach our support team.',
    unsubscribeUrl: mail.category === 'offer' ? options.unsubscribeUrl : undefined, supportEmail: options.supportEmail, address: mail.address,
  };
  return { brand: 'askalert-branded-v1', subject, html: renderAuthEmailHtml(layout), text: renderAuthEmailText(layout) };
}
