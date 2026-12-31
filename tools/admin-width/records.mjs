/** Made-up records for tools/admin-width/check.mjs, with the kind of long text that pushed a page off the screen. No real person or number. */
export const USER = '11111111-1111-4111-8111-111111111111';
const ID = 'a3f9c1de-77b0-4c1e-9d15-0c6e2b1f8a44';
const NOW = new Date().toISOString();
const LONG_KEY = 'whatsapp_outbox_dead_letters_requeued_after_provider_timeout';

/** Every page of the Admin app that opens without a chosen record, and the ones that need one. */
export const PAGES = [
  '/', '/agent/', '/agent-modes/', '/appeals/', '/areas/', '/audit/', '/avatars/', '/bookings/', `/bookings/detail/?id=${ID}`, '/catalog/', '/catalog-health/', '/categories/', '/channel-post/', '/chat-viewer/', '/club/', '/cost/',
  '/cost/settings/', '/disputes/', '/funnel/', '/health/', '/inspections/', '/media-checks/', '/messages-review/', '/moderation-review/', '/notifications/', '/payments/', `/payments/detail/?id=${ID}`, '/payouts/', '/plans/',
  '/plug/', '/pricing/', '/prize-draw/', '/provider-settings/', '/public-pages/', '/public-pages/contact/', '/public-pages/header/', '/public-pages/privacy/', '/public-pages/terms/', '/ratings/', '/reports/fees/',
  '/reports/request-cost/', '/reports/vat/', '/reports/wallets/', '/requests/', `/requests/detail/?id=${ID}`, '/rollout/', '/service-switches/', '/settings/', '/simulator/', '/staff/', '/staged-payout/', '/supply/', '/templates/',
  '/usage/', '/usage-costs/', '/users/', `/users/detail/?id=${ID}`, '/vendors/', `/vendors/detail/?id=${ID}`, '/visit-photos/', '/whatsapp/',
];

const record = { ok: true, checked_at: NOW, [LONG_KEY]: 0, request_ids: [ID, ID, ID], last_error: `provider_timeout:${'https://api.example.test/v1/'.repeat(6)}`, nested: { stuck_bookings: { count: 2, oldest: NOW } } };

export const ANSWERS = {
  admin_list_my_roles: [{ role: 'admin_super', status: 'active' }],
  admin_loop_health: {
    checked_at: NOW, dead_letters_24h: 3, outbox_failed_24h: 12, outbox_sending: 0, webhook_age_seconds: 86400, payments_pending: 4, bookings_unpaid: 2, last_watchdog: record,
    providers: { 'whatsapp_cloud_api_outbound_messages': 'not_configured_in_this_environment', flutterwave: 'live' }, runbooks: [{ title: `docs/${LONG_KEY.toUpperCase()}.md`, href: 'https://example.test/' }],
  },
  admin_loop_funnel: { requests: 12, matched: 9, quoted: 7, accepted: 3, paid: 2, completed: 1, reviewed: 1, match_rate: 0.75, quote_rate: 0.58, by_channel: { [LONG_KEY]: 12 }, unmet_heat: [{ category: LONG_KEY, area: 'lagos:lekki', count: 3 }], cost: {} },
  admin_media_queue: [
    { id: ID, kind: 'image', status: 'review', reason: 'text', from: 'buyer', place: 'request', source: 'in_app', seconds: null, at: NOW, thumb: null },
    { id: USER, kind: 'voice', status: 'review', reason: 'no_transcript', from: 'vendor', place: 'chat', source: 'whatsapp', seconds: 41, at: NOW, thumb: null },
  ],
  admin_channel_settings: {
    enabled: false, channel_link: 'https://whatsapp.com/channel/0029VbA1b2C3d4E5f6G7h8I', community_link: 'https://chat.whatsapp.com/KlMnOpQrStUvWxYz012345', invite_text: 'Want news and tips from AskAlert? Follow our WhatsApp Channel: askalert.com/channel?src=welcome',
    can_edit: true, history: [{ id: 1, setting: 'channel_link', old: '', new: 'https://whatsapp.com/channel/0029VbA1b2C3d4E5f6G7h8I', reason: 'The Channel was created today', at: NOW, by: 'Staff' }], clicks: [],
  },
};
