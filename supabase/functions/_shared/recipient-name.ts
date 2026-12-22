/**
 * The name a WhatsApp greeting may use for the person receiving it. One rule, used by every sender:
 *  - a vendor is greeted by the vendor's public business name (usableBusinessName: cut to 40 characters; empty, a long number,
 *    "@", a link or braces means no name), never by the name on their buyer-mode profile or their vendor display name;
 *  - a buyer is greeted by the first name on their own profile.
 * Null means "no name": the template then says "Hi there".
 */
import { usableBusinessName } from './push-copy.ts';

export type RecipientNameInput = { role: 'buyer' | 'vendor'; first_name?: string | null; business_name?: string | null };

export function greetingNameFor(r: RecipientNameInput): string | null {
  if (r.role === 'vendor') return usableBusinessName(r.business_name);
  const first = typeof r.first_name === 'string' ? r.first_name.trim() : '';
  return first ? first : null;
}
