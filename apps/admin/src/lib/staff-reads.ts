/** Plain wording for the audit log's 'staff_read' rows (migration 299). The row holds no content. */
const KINDS: Record<string, string> = {
  user_contacts: 'the list of users and their contact details',
  user_phone: 'a user’s phone details',
  vendor_record: 'a vendor’s record',
  vendor_list: 'the vendor list',
  request_record: 'a request',
  visit_case_contacts: 'visit cases and their contact details',
  bank_reviews: 'bank account reviews',
  price_cases: 'price cases',
  usage_users: 'the usage list of users',
  payment_search: 'the payment search',
  payment_record: 'a payment',
  visit_photo_log: 'the visit photo log',
  profile_photo_queue: 'the profile photo queue',
  whatsapp_desk: 'the WhatsApp desk list',
  whatsapp_thread: 'a WhatsApp conversation',
  whatsapp_media: 'files from a WhatsApp conversation',
  request_chat: 'the chat on a request',
  buyer_messages: 'messages sent to a buyer',
  payment_flag_messages: 'chat messages flagged about payment',
  claim_texts: 'claims',
  support_cases: 'support cases',
  booking_disputes: 'booking disputes',
  booking_appeals: 'booking appeals',
  chat_mistake_reports: 'chat mistake reports',
  booking_address_card: 'a booking’s address card',
};

export function staffReadText(
  row: { action: string; tableName: string; actor: string },
  nameOf: (userId: string) => string | undefined,
): string {
  if (row.action !== 'staff_read') return '';
  return `${nameOf(row.actor) ?? 'A staff member'} opened ${KINDS[row.tableName] ?? row.tableName.replaceAll('_', ' ')}.`;
}
