/**
 * WhatsApp's business-scoped user ID (BSUID): what a webhook carries when a person with a username does not share a number.
 * Format, from Meta's page "Business-scoped user IDs": a two-letter country code, a dot, then up to 128 letters and digits
 * (a parent ID has "ENT." after the first dot). To be confirmed against Meta's reference before sending is switched on.
 */
const USER_ID = /^[A-Z]{2}\.(?:ENT\.)?[A-Za-z0-9]{1,128}$/;
const USER_ID_IN_TEXT = /\b[A-Z]{2}\.(?:ENT\.)?(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{10,128}\b/g;

/**
 * The key a WhatsApp account without a known number has where a number would stand. +999 is not a country code, so it can
 * never be a phone, and it is made from the hash, so it says nothing about the person.
 */
const KEY_PREFIX = '+999';

export const isWhatsAppUserId = (value: string): boolean => USER_ID.test(value);
export const isUsernameAccountKey = (phone: string): boolean => phone.startsWith(KEY_PREFIX);
export const usernameAccountKey = (userIdHash: string): string =>
  KEY_PREFIX + (BigInt(`0x${userIdHash.slice(0, 15)}`) % 1_000_000_000_000n).toString().padStart(12, '0');
export const replaceWhatsAppUserIds = (text: string, mask: string): string => text.replace(USER_ID_IN_TEXT, mask);
