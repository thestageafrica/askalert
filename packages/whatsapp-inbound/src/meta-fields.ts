/**
 * The webhook field names that carry a WhatsApp user ID, in one place. They come from Meta's page "Business-scoped user IDs"
 * and must be confirmed against the webhook reference and a real payload before username accounts are relied on.
 */
export const META_FIELDS = {
  /** contacts[].user_id */
  contactUserId: 'user_id',
  /** contacts[].wa_id: the number, left out when the person has a username and has not shared it. */
  contactPhone: 'wa_id',
  /** messages[].from_user_id */
  messageUserId: 'from_user_id',
  /** messages[].from: the number, left out in the same case. */
  messagePhone: 'from',
} as const;
