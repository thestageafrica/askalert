import type { AdminRole } from './roles';

/**
 * Who the server lets do each admin action. Scenario 360 calls every one as every role, so this cannot drift.
 * A screen must not offer a button the server will refuse: wrap it in <Gate rpc="...">.
 */
const SUPER: readonly AdminRole[] = ['super_admin'];
const OPS: readonly AdminRole[] = ['super_admin', 'operations'];
const STAFF: readonly AdminRole[] = ['super_admin', 'operations', 'support'];
const SUPPORT: readonly AdminRole[] = ['super_admin', 'support'];
const SUPER_FINANCE: readonly AdminRole[] = ['super_admin', 'finance'];
const OPS_FINANCE: readonly AdminRole[] = ['super_admin', 'operations', 'finance'];

export const ACTIONS = {
  admin_accept_visit_recommendation: OPS,
  admin_add_request_vendor: OPS,
  admin_cancel_request: OPS,
  admin_check_payment_flag: STAFF,
  admin_close_booking_appeal: OPS,
  admin_close_request_unmet: OPS,
  admin_confirm_moderation_eval: SUPER,
  admin_decide_bank_review: OPS,
  admin_decide_inspection_review: OPS,
  admin_decide_refund_request: OPS,
  admin_decide_visit_photo: OPS,
  admin_grant_credits: OPS,
  admin_grant_plan: OPS,
  admin_mark_payment_settled: SUPER_FINANCE,
  admin_mark_payout_paid_manually: SUPER_FINANCE,
  admin_mark_refunded_manually: SUPER_FINANCE,
  admin_message_request_buyer: STAFF,
  admin_moderation_decide: STAFF,
  admin_moderation_mark: SUPPORT,
  admin_nudge_request_vendors: OPS,
  admin_open_chat_report: STAFF,
  admin_open_conversation: SUPPORT,
  admin_open_review_message: STAFF,
  admin_open_vendor_document: STAFF,
  admin_override_visit_photo: OPS,
  admin_reassign_inspection: OPS,
  admin_record_chargeback: SUPER_FINANCE,
  admin_record_payout_settlement: OPS,
  admin_record_provider_fee_returned: SUPER_FINANCE,
  admin_record_provider_settlement: OPS,
  admin_release_payout: OPS_FINANCE,
  admin_release_unsent_refund: SUPER,
  admin_release_verified_phone: OPS,
  admin_request_payout_status_check: OPS_FINANCE,
  admin_rescan_visit_photo: OPS,
  admin_reset_usage: STAFF,
  admin_resize_request_search: OPS,
  admin_resolve_booking_dispute: OPS,
  admin_resolve_claim: STAFF,
  admin_resolve_identity_check: OPS,
  admin_resolve_mistake_report: STAFF,
  admin_resolve_price_case: OPS,
  admin_resolve_visit_case: OPS,
  admin_retry_payout: OPS_FINANCE,
  admin_reveal_guarantor_phone: STAFF,
  admin_reveal_report_contact: STAFF,
  admin_review_noshow: OPS,
  admin_review_vendor: STAFF,
  admin_review_visit_photo: OPS,
  admin_revoke_credits: OPS,
  admin_revoke_plan: OPS,
  admin_run_watchdogs: OPS,
  admin_save_desk_settings: STAFF,
  admin_save_payment_provider_settings: OPS,
  admin_set_agent_caps: SUPER,
  admin_set_agent_kill_switch: OPS,
  admin_set_agent_model: SUPER,
  admin_set_agent_price: SUPER,
  admin_set_assist_enabled: SUPER,
  admin_set_autopilot_enabled: SUPER,
  admin_set_chat_report_status: STAFF,
  admin_set_chat_view_limit: SUPER,
  admin_set_fee_limit: SUPER,
  admin_set_fee_tier: OPS,
  admin_set_health_settings: SUPER,
  admin_set_leads_live: OPS,
  admin_set_moderator_cap: SUPER,
  admin_set_moderator_mode: SUPER,
  admin_set_payment_price: SUPER,
  admin_set_payout_business_days: SUPER,
  admin_set_payout_fee_settings: SUPER,
  admin_set_payout_method: SUPER,
  admin_set_payout_status_check_minutes: SUPER,
  admin_set_refund_settings: SUPER,
  admin_set_reminder_wa_policy: SUPER,
  admin_set_service_switch: SUPER,
  admin_set_feature_switch: SUPER,
  admin_save_credit_pack: SUPER,
  admin_set_ticket_status: STAFF,
  admin_set_unit_costs: OPS,
  admin_set_vendor_check: OPS,
  admin_set_viewing_rules: SUPER,
  admin_set_visit_photo_rule: OPS,
  admin_set_visit_photo_settings: SUPER,
  admin_settle_goodwill: OPS,
  admin_update_booking_policy: SUPER,
  admin_update_rate_settings: SUPER,
  admin_void_credits: OPS,
  admin_whatsapp_assign: STAFF,
  admin_whatsapp_note: STAFF,
  admin_whatsapp_reply: STAFF,
  admin_whatsapp_resolve: STAFF,
  admin_whatsapp_send_media: STAFF,
  admin_whatsapp_set_tags: STAFF,
  admin_whatsapp_takeover: STAFF,
  decide_avatar: STAFF,
  set_app_setting: SUPER,
  set_chat_push_throttle_seconds: SUPER,
  set_notification_setting: SUPER,
  set_presence_checks: OPS,
  set_push_events_enabled: SUPER,
  set_quiet_hours_switch: SUPER,
  set_request_abuse_limits: OPS,
  set_staged_wording: SUPER,
  set_verification_setting: SUPER,
  set_wa_vendor_template_approved: SUPER,
  set_whatsapp_first_contact_settings: OPS,
  support_case_reply: STAFF,
  // Edge functions with a rule of their own.
  'refund-payment:check': OPS_FINANCE,
  'publish-avatar': STAFF,
} satisfies Record<string, readonly AdminRole[]>;

export type AdminAction = keyof typeof ACTIONS;

export const can = (role: AdminRole, action: AdminAction): boolean => ACTIONS[action].includes(role);

/** The line beside a button this person cannot use. */
export function askWho(action: AdminAction, role?: AdminRole): string {
  const roles = ACTIONS[action];
  if (role === 'finance' || roles.length === 1 || !roles.some((r) => r === 'operations' || r === 'support')) return 'Ask a super admin';
  return roles.includes('operations') ? 'Ask an operations admin' : 'Ask a support admin';
}
