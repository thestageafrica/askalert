import { readFileSync } from 'node:fs';

// A rollback test puts one migration back after undoing it. That also puts back the older versions of
// functions that later migrations changed, so those later ones are run again. All of these can be re-run.
const FILES = {
  217: '20261211000217_relay_contact_masking.sql',
  218: '20261211000218_audited_staff_views.sql',
  219: '20261211000219_report_problem_categories.sql',
  220: '20261211000220_paid_booking_rule.sql',
  221: '20261211000221_phone_after_payment.sql',
  247: '20261211000247_paid_chat_number_not_flagged.sql',
  294: '20261211000294_after_payment_wording_and_whatsapp_phones.sql',
  302: '20261211000302_handles_and_split_numbers.sql',
  306: '20261211000306_handle_rules_need_a_handle.sql',
};

export async function reapplyLater(admin, ...numbers) {
  // 247 changes functions that 221 writes, so putting 221 back always puts 247 back after it.
  const all = numbers.includes(221) && !numbers.includes(247) ? [...numbers, 247] : [...numbers];
  // 302 rewrites what 217 and 221 define.
  if (numbers.includes(217) || numbers.includes(221)) all.push(302);
  // 306 changes the mask 302 writes.
  if (all.includes(302)) all.push(306);
  for (const n of all) await admin.query(readFileSync(new URL(`../../supabase/migrations/${FILES[n]}`, import.meta.url), 'utf8'));
}
