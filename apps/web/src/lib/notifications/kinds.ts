/** What a notice is about, from the server's event name. Only for its picture and the filter; the words come from the server. */
export type NoticeKind = 'money' | 'booking' | 'quote' | 'rating' | 'photo' | 'support' | 'plan' | 'other';

const RULES: ReadonlyArray<[RegExp, NoticeKind]> = [
  [/^(payment|payout|purchase|vendor_bank|vendor\.payout|buyer\.staged)/, 'money'],
  [/^(plan|wa_allowance|admin\.(grant|revoke|reset))/, 'plan'],
  [/^(support|chat_report|chat_restricted|chat_warning|booking_dispute)/, 'support'],
  [/^(review|rating)/, 'rating'],
  [/^(work_photo|avatar)/, 'photo'],
  [/^(quote|quotes|buyer_ready|lead|vendor_replied)/, 'quote'],
  [/^(booking|visit|viewing|vendor_arrived|inspection|job_price)/, 'booking'],
];
export const noticeKind = (event: string): NoticeKind => RULES.find(([re]) => re.test(event))?.[1] ?? 'other';
