import { readFileSync } from 'node:fs';

// A rollback test puts one migration back after undoing it. That also puts back the older versions of
// functions that later migrations changed, so those later ones are run again. All of these can be re-run.
const FILES = {
  217: '20261211000217_relay_contact_masking.sql',
  218: '20261211000218_audited_staff_views.sql',
  219: '20261211000219_report_problem_categories.sql',
  220: '20261211000220_paid_booking_rule.sql',
  221: '20261211000221_phone_after_payment.sql',
};

export async function reapplyLater(admin, ...numbers) {
  for (const n of numbers) await admin.query(readFileSync(new URL(`../../supabase/migrations/${FILES[n]}`, import.meta.url), 'utf8'));
}
