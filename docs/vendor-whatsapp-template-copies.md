# Vendor copies of WhatsApp templates (ready to paste into Meta)

Category UTILITY, language `en` for all four. A dynamic button has one variable, at the end of the URL, and Meta needs an example value for it
(use `d4a6f0c2-1b2e-4c7a-9e11-0a5b6c7d8e9f`). Do not submit these until the owner has read them. In the app, set the copy approved with
`set_wa_vendor_template_approved('<name>', true)` only after Meta shows it approved and `whatsapp_templates.status` is `approved`.

| Name | Body (variables in order) | Button |
|---|---|---|
| `askalert_inspection_reminder_vendor` | Hi {{1}}, a reminder: you have an inspection for {{2}} on {{3}} at {{4}}.  (name, service, visit_date, visit_time) | URL, text "Open booking", `https://www.askalert.com/vendor/bookings/detail/?id={{1}}` |
| `askalert_inspection_choice_vendor` | Hi {{1}}, about the {{2}} booking: the inspection step can be skipped if you both agree. Open the booking to answer.  (name, service) | URL, "Open booking", `https://www.askalert.com/vendor/bookings/detail/?id={{1}}` |
| `askalert_job_price_ready_vendor` | Hi {{1}}, the customer replied about your job price for {{2}}. Open the booking to review it.  (name, service) | URL, "Open booking", `https://www.askalert.com/vendor/bookings/detail/?id={{1}}` |
| `askalert_plug_reward_earned_vendor` | Hi {{1}}, a referral reward has been credited to your AskAlert account. Open AskAlert to view your balance.  (name) | URL, "View balance", `https://www.askalert.com/vendor/account/` (static) |

Body examples: name `Fakecool Services`, service `AC servicing`, visit_date `10 Dec`, visit_time `10:00 AM`.

The code uses the first three when the copy is marked approved (the booking id is the button value). Nothing sends `plug_reward_earned` today,
so the fourth has a registry row and a flag but no sender.
