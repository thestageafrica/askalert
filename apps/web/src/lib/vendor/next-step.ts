import type { JobTone } from '../app/buyer-jobs';
import type { VendorBooking } from './types';

/** What the vendor does next on a booking. `yours` is false while somebody else has to act. */
export type VendorStep = { label: string; yours: boolean; tone: JobTone };

const visit = (label: string): VendorStep => ({ label, yours: true, tone: 'info' });
const act = (label: string): VendorStep => ({ label, yours: true, tone: 'wait' });
const wait = (label: string): VendorStep => ({ label, yours: false, tone: 'quiet' });

const BUYER = wait('Waiting for the buyer');
const PAYMENT = wait('Waiting for the payment');

/** Every next step the server can name (get_booking_plan), in plain words. */
const STEPS: Record<string, VendorStep> = {
  vendor_arrive: visit('Check in'),
  vendor_confirm_visit: visit('Confirm the visit'),
  mark_viewing_done: visit('Mark the viewing done'),
  vendor_in_service: visit('Do the job'),
  mark_job_done: visit('Mark done'),
  set_visit_time: act('Set the time'),
  respond_visit_change: act('Answer the new time'),
  respond_skip_request: act('Answer the skip request'),
  send_fixed_price: act('Send the job price'),
  send_job_price: act('Send the job price'),
  price_overdue_vendor: act('Send the job price'),
  revise_job_quote: act('Change the job price'),
  respond_to_job_counter: act('Answer the price offer'),
  respond_change_request: act('Answer the change request'),
  waiting_for_skip_response: BUYER,
  waiting_for_fixed_price_response: BUYER,
  waiting_for_visit_change: BUYER,
  waiting_for_viewing_result: BUYER,
  waiting_for_buyer_job_price_response: BUYER,
  waiting_for_buyer_confirmation: BUYER,
  extra_work_pending: BUYER,
  confirm_or_dispute: BUYER,
  waiting_for_inspection_fee: PAYMENT,
  waiting_for_payment: PAYMENT,
  waiting_for_balance_payment: PAYMENT,
  payout_status: wait('See your payout'),
  booking_cancelled: wait('Cancelled'),
  booking_expired: wait('Expired'),
};

/** Null when the server names no step. A step this version does not know reads "Open", never its stored name. */
export function vendorStep(booking: Pick<VendorBooking, 'nextActionKey' | 'visitChangeBy'>): VendorStep | null {
  if (booking.visitChangeBy === 'buyer') return act('Answer the new time');
  const key = booking.nextActionKey;
  if (!key) return null;
  return STEPS[key] ?? { label: 'Open', yours: !/^(waiting_|booking_)/.test(key), tone: 'quiet' };
}
