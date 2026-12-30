# Admin roles

There are **five** admin roles. The database allows no others (`user_roles.role`). Finance came with migration 333.

| On screen | In the database |
|---|---|
| Super admin | `admin_super` |
| Operations | `admin_operations` |
| Finance | `admin_finance` |
| Support | `admin_support` |
| Read-only | `admin_readonly` |

"Staff" below means any of the five. All five need two-factor. `buyer` and `vendor` are not admin roles.

## Screens

**Finance** sees only Payments (with each payment's page), Payouts, the Fees report, Cost per request, Wallet check, Pricing and plans (read), Usage costs and limits (read), Ivy Club and its own notifications. Any other
address says "Ask a super admin".

On **Ivy Club**, super admin and Finance see money (costs, margin, batch money, order evidence) and record money paid
out. Only a super admin changes prices, rates, settings, products and testers, cancels a batch or refunds a claim.
Operations moves batches, adds shipment steps, confirms pickups and checks businesses, and sees no money. Support and
Read-only see counts and lists only. On a payment it sees staff names but not the buyer's name (shown as "Hidden"), and
no provider settings, bank account checks, audit log link or check with the provider.

For the other four, every screen is open except **Staff**, which only a super admin sees. What differs is what they can see and do on it. This table summarises the permission rules in the code; the screens were not clicked through for it, and the function table below is the exact list.

| Screen | Super admin | Operations | Support | Read-only |
|---|---|---|---|---|
| Dashboard, Funnel, Health, Usage, Cost, VAT and Fees reports | View; health limits, chargebacks, provider fees | View; unit costs | View; reset a buyer's or vendor's usage | View |
| Staff | Invite, resend, revoke, change roles, deactivate, reactivate | Not shown | Not shown | Not shown |
| Requests | All actions | Cancel, close, add or nudge vendors, widen search, message the buyer | Message the buyer | View |
| Vendors | Review, approve, documents, checks | Review, approve, documents, checks | Open documents, review | View, no documents |
| Users | Buyer and vendor status, plans, credits, phone release, usage | Same | View; reset usage | View |
| Catalog, Geography, Public pages | Edit and publish | Edit and publish | View | View |
| Bookings, Inspections, Visit photos | All decisions and settings | Visit cases, no-shows, price cases, photo decisions | View | View |
| Disputes and support, Messages under review | Decide, reply, contact reveal | Disputes, replies, reports, decisions | Replies, reports, decisions, open a conversation | View |
| Chat viewer, Moderation review | Open and mark; view limit; mode and cap | View | Open and mark | View |
| Payments, Payouts | Mark settled or paid, send refunds, chargebacks, payout method and fee settings | Release and retry payouts, decide refunds, bank reviews, settlements | View; flags and claims | View |
| Providers | Save | Save | View | View |
| Plans, Pricing | Publish plans and change prices | Grant and revoke plans and credits (under Users) | View | View |
| Usage costs and limits | Change and undo a value, with a reason | View | View | View |
| Media being checked | Approve, refuse, check again, open the original with a reason | Same | Same | No access |
| Live WhatsApp | Reply, take over, assign, switches | Reply, take over, assign, first-contact settings | Reply, take over, assign | View |
| WA templates, WA rollout | Edit | Edit where offered | Sync templates | View |
| Profile photos | Decide | Decide | Decide | View queue counts |
| Agent, Agent modes, Service switches | Models, prices, caps, autopilot, assist, modes, switches | Kill switch, autopilot takeover | Autopilot takeover | View |
| Settings (tabs: Features, Desk and sounds, WhatsApp, Messages and quiet hours, Money, Bookings and visits, Safety limits, Security) | Every panel, including features on and off, fees, rates, policies, two-factor reset, account freeze | Desk hours, first contact, abuse limits, leads switch | Desk hours | View |
| Audit log | View | View | View | View |

**Fixed with this work:** before migrations 331 and 332, any of the four roles, read-only included, could give any
account any admin role (`admin_set_user_role_status`) and could write invitation rows directly, including a super
admin invitation for a second address of their own. Both are closed. On a system where 330 to 332 are not yet
applied, those gaps are still open: give the admin only to people you would trust as super admins.

## Money actions

"Before" is who could do it before Finance was added. Operations, Support and Read-only kept exactly what they had.

| Action | Server function | Before | Finance now |
|---|---|---|---|
| Mark a payment settled | `admin_mark_payment_settled` | Super admin | yes |
| Record a chargeback | `admin_record_chargeback` | Super admin | yes |
| Record a returned provider fee | `admin_record_provider_fee_returned` | Super admin | yes |
| Release a payout, by hand or by bank transfer | `admin_release_payout` | Super admin, Operations | yes |
| Try a failed payout again, check a transfer | `admin_retry_payout`, `admin_request_payout_status_check` | Super admin, Operations | yes |
| Mark a payout paid by hand | `admin_mark_payout_paid_manually` | Super admin | yes, without changing the fee |
| Change the payout fee while doing so | same function | Super admin | **no** |
| Approve or refuse a refund request | `admin_decide_refund_request` | Super admin, Operations | **no** |
| Start a refund | `refund_booking_payment` | Super admin, Operations | **no** |
| Send an approved refund | `admin_claim_refund_send` | Super admin | yes |
| Check a refund that is sending | `admin_refund_attempt` | Super admin, Operations | yes |
| Refund a plan, or decide one that needs a second person | `admin_refund_plan`, `admin_decide_plan_refund` | Nobody (new, migration 396) | yes |
| Mark a refund sent by hand | `admin_mark_refunded_manually` | Super admin | yes |
| Return an unsent refund to Approved | `admin_release_unsent_refund` | Super admin | **no** |
| Record what a provider settled | `admin_record_provider_settlement`, `admin_record_payout_settlement` | Super admin, Operations | **no** (can see them) |
| Check a vendor's new bank account | `admin_decide_bank_review` | Super admin, Operations | **no** (payouts show it masked) |
| Payout method (the transfer switch), payout fee, business days, status check time | `admin_set_payout_*` | Super admin | **no** |
| Rates, payment prices, fee limits, refund settings | `admin_update_rate_settings`, `admin_set_payment_price`, `admin_set_fee_limit`, `admin_set_refund_settings` | Super admin | **no** |
| Payment provider settings, staged strategies | `admin_save_payment_provider_settings` | Super admin, Operations | **no** |
| Fee tier of an area | `admin_set_fee_tier` | Super admin, Operations | **no** |

## Second approver for large payouts (migration 336, off by default)

| Step | Super admin | Finance | Operations, Support, Read-only |
|---|---|---|---|
| Change the settings | yes | no | no |
| Request a release at or above the threshold | yes | yes | no |
| Approve or reject (never your own request) | yes | yes | no |
| Cancel a request | any | their own | no |
| See the request and its trail | yes | yes | yes |

Below the threshold, or with the rule off, releasing works as in the table above (Operations included).

Paths that can release a payout, all checked by one database guard on the payouts table:
the two release buttons (`admin_release_payout`); the scheduled release (`release_due_payouts`, which skips a payout that
needs two people); Mark paid manually on a payout not yet released (refused); Try again (the payout goes back to ready,
so the next release is checked); a small payout carried inside a larger one (checked with the total); any direct write.
One exception on purpose: when Flutterwave reports a transfer already succeeded, it is recorded, because the money has
moved.

Not built: the same rule for Send refund and Mark refunded manually.

## Server functions

Finance is not in the table below. It may call only the functions marked "yes" above, the money reads behind the
screens listed for it, and its own notifications (scenario 442 checks that everything else refuses it).

Each function checks the caller itself, so a hidden or greyed-out button is never the only guard. Every staff role
counts only in a session that passed two-factor. Listed from the database on 27 December 2026 by calling each one as
each role; where a function looks at its input first, the roles named in the function decide.

| Who may call | Super admin | Operations | Support | Read-only | Functions |
|---|---|---|---|---|---|
| Super admin only | yes | no | no | no | `admin_request_cost_report` (and Finance), `admin_wallet_mismatches` (and Finance), `admin_claim_refund_send`, `admin_confirm_moderation_eval`, `admin_get_agent_modes`, `admin_get_service_switches`, `admin_list_chat_views`, `admin_mark_payment_settled`, `admin_mark_payout_paid_manually`, `admin_mark_refunded_manually`, `admin_mfa_reset_list`, `admin_moderator_overview`, `admin_record_chargeback`, `admin_record_provider_fee_returned`, `admin_release_unsent_refund`, `admin_request_provider_check`, `admin_restore_plan_version`, `admin_set_account_freeze`, `admin_set_agent_caps`, `admin_set_agent_model`, `admin_set_agent_price`, `admin_set_assist_enabled`, `admin_set_autopilot_enabled`, `admin_set_chat_view_limit`, `admin_set_fee_limit`, `admin_set_health_settings`, `admin_set_moderator_cap`, `admin_set_moderator_mode`, `admin_set_payment_price`, `admin_set_payout_business_days`, `admin_set_payout_fee_settings`, `admin_set_payout_method`, `admin_set_payout_status_check_minutes`, `admin_set_refund_settings`, `admin_set_reminder_wa_policy`, `admin_set_service_switch`, `admin_set_viewing_rules`, `admin_unlink_test_number`, `admin_update_booking_policy`, `admin_update_rate_settings`, `ops_requeue_buyer_deliveries`, `ops_requeue_unknown_type_dead_letters`, `set_app_setting`, `set_chat_push_throttle_seconds`, `set_notification_setting`, `set_push_events_enabled`, `set_quiet_hours_switch`, `set_staged_wording`, `set_verification_setting`, `set_wa_vendor_template_approved`, `set_whatsapp_takeover_holding_reply`, `admin_publish_plan`, `admin_save_category_group`, `admin_save_price`, `admin_save_plan`, `admin_save_term_discount`, `admin_save_plan_setting`, `admin_extend_plan`, `admin_end_plan`, `admin_adjust_credit`, `admin_grant_credits`, `admin_revoke_credits`, `admin_void_credits`, `admin_revoke_plan` |
| Super admin, Operations | yes | yes | no | no | `admin_accept_visit_recommendation`, `admin_add_request_vendor`, `admin_cancel_request`, `admin_catalog_import_drafts`, `admin_catalog_publish`, `admin_catalog_resolve_gap`, `admin_catalog_rollback`, `admin_catalog_save_draft`, `admin_close_booking_appeal`, `admin_close_request_unmet`, `admin_decide_change_request`, `admin_decide_inspection_review`, `admin_decide_refund_request`, `admin_decide_visit_photo`, `admin_geo_publish`, `admin_geo_rollback`, `admin_geo_save_draft`, `admin_grant_plan`, `admin_nudge_request_vendors`, `admin_override_skip_inspection`, `admin_override_visit_photo`, `admin_reassign_inspection`, `admin_record_payout_settlement`, `admin_record_provider_settlement`, `admin_refund_attempt`, `admin_refund_queue`, `admin_release_payout`, `admin_release_verified_phone`, `admin_request_payout_status_check`, `admin_rescan_visit_photo`, `admin_resize_request_search`, `admin_resolve_booking_dispute`, `admin_resolve_identity_check`, `admin_resolve_price_case`, `admin_retry_payout`, `admin_review_noshow`, `admin_review_visit_photo`, `admin_run_watchdogs`, `admin_save_payment_provider_settings`, `admin_set_agent_kill_switch`, `admin_set_fee_tier`, `admin_set_inspection_policy`, `admin_set_leads_live`, `admin_set_unit_costs`, `admin_set_user_role_status`, `admin_set_vendor_check`, `admin_set_vendor_subaccount`, `admin_set_visit_photo_rule`, `admin_settle_goodwill`, `refund_booking_payment`, `set_presence_checks`, `set_request_abuse_limits`, `set_whatsapp_first_contact_settings` |
| Super admin, Support | yes | no | yes | no | `admin_moderation_mark`, `admin_moderation_review`, `admin_open_conversation` |
| Super admin, Operations, Support | yes | yes | yes | no | `admin_autopilot_takeover`, `admin_check_payment_flag`, `admin_get_request_buyer`, `admin_list_payment_flags`, `admin_list_vendor_documents`, `admin_message_request_buyer`, `admin_moderation_decide`, `admin_open_chat_report`, `admin_open_review_message`, `admin_open_vendor_document`, `admin_recent_document_view`, `admin_request_chat`, `admin_reset_usage`, `admin_resolve_mistake_report`, `admin_reveal_guarantor_phone`, `admin_reveal_report_contact`, `admin_review_vendor`, `admin_set_chat_report_status`, `admin_set_ticket_status`, `admin_sync_whatsapp_template`, `admin_visit_photo_log`, `admin_whatsapp_assign`, `admin_whatsapp_mark_read`, `admin_whatsapp_note`, `admin_whatsapp_reply`, `admin_whatsapp_resolve`, `admin_whatsapp_send_media`, `admin_whatsapp_set_tags`, `admin_whatsapp_takeover`, `conversation_takeover`, `decide_avatar`, `desk_assert_can_mutate`, `list_avatar_queue`, `support_case_reply` |
| All four | yes | yes | yes | yes | `admin_account_security`, `admin_ai_cost_summary`, `admin_catalog_get_state`, `admin_catalog_health`, `admin_desk_attention_count`, `admin_fees_report`, `admin_geo_get_state`, `admin_get_agent_config`, `admin_get_booking`, `admin_get_desk_settings`, `admin_get_leads_live`, `admin_get_moderator_cap`, `admin_get_payment_prices`, `admin_get_payment_provider_settings`, `admin_get_payout_fee_settings`, `admin_get_payout_method`, `admin_get_request`, `admin_get_sound_settings`, `admin_get_unit_costs`, `admin_get_user_phone`, `admin_get_vendor`, `admin_get_vendor_state`, `admin_global_switch_status`, `admin_health_overview`, `admin_inspection_funnel`, `admin_ledger_integrity_check`, `admin_list_agent_decisions`, `admin_list_audit`, `admin_list_bank_reviews`, `admin_list_booking_appeals`, `admin_list_booking_disputes`, `admin_list_bookings`, `admin_list_buyer_deliveries`, `admin_list_chat_reports`, `admin_list_claims`, `admin_list_mistake_reports`, `admin_list_notifications`, `admin_list_payments`, `admin_list_payouts`, `admin_list_price_cases`, `admin_list_requests`, `admin_list_support_cases`, `admin_list_usage_events`, `admin_list_usage_users`, `admin_list_users`, `admin_list_vendors`, `admin_list_visit_cases`, `admin_loop_funnel`, `admin_loop_health`, `admin_mark_all_notifications_read`, `admin_mark_notification_read`, `admin_moderation_queue`, `admin_ops_summary`, `admin_payment_history`, `admin_payment_links`, `admin_payment_money`, `admin_payment_page`, `admin_payment_payouts`, `admin_payment_refunds`, `admin_payment_summary`, `admin_payout_handling`, `admin_payout_locks`, `admin_payout_reconciliation`, `admin_payout_route_counts`, `admin_payout_staff`, `admin_payout_todo`, `admin_preview_payment`, `admin_provider_settlements`, `admin_record_codes`, `admin_request_duplicates`, `admin_request_lifecycle`, `admin_request_outreach_timeline`, `admin_revenue_report`, `admin_save_sound_settings`, `admin_search_payments`, `admin_template_health_summary`, `admin_vat_report`, `admin_vat_summary`, `admin_vendor_template_switches`, `admin_waiting_threads`, `avatar_queue_counts`, `desk_poll`, `desk_thread_media`, `desk_thread_messages` |

### Edge functions

| Function | Who |
|---|---|
| `admin-staff` (list, invite, resend, revoke, change role, deactivate) | Super admin |
| `admin-staff` (open and accept a link) | Whoever holds an open link; the role goes only to the invited, confirmed email |
| `account-security` two-factor reset for someone else | Super admin |
| `claude-test-connection` | Super admin |
| `refund-payment` sending a refund | Super admin |
| `refund-payment` checking or recording one | Super admin, Operations |
| `reconcile-payment` asking the provider, with a reason | Super admin |
| `publish-avatar` | Super admin, Operations, Support |
| `payments-config-status` | All five |

`admin_write_audit` can be called by any of the four: it adds an audit row in the caller's name and changes nothing else.
