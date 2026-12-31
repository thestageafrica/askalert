/** Made-up records for tools/admin-width/check.mjs, with the kind of long text that pushed a page off the screen. No real person or number. */
export const USER = '11111111-1111-4111-8111-111111111111';
const ID = 'a3f9c1de-77b0-4c1e-9d15-0c6e2b1f8a44';
const NOW = new Date().toISOString();
const LONG_KEY = 'whatsapp_outbox_dead_letters_requeued_after_provider_timeout';

/** Every page of the Admin app that opens without a chosen record, and the ones that need one. */
export const PAGES = [
  '/', '/agent/', '/agent-modes/', '/announcements/', '/announcements/?link=plug&title=Invite%20friends', '/appeals/', '/areas/', '/audit/', '/avatars/', '/bookings/', `/bookings/detail/?id=${ID}`, '/catalog/', '/catalog-health/', '/categories/', '/channel-post/', '/chat-viewer/', '/club/', '/cost/',
  '/cost/settings/', '/disputes/', '/funnel/', '/health/', '/inspections/', '/mail/', `/mail/?to=${ID}`, `/mail/?id=${ID}`, '/media-checks/', '/messages-review/', '/moderation-review/', '/notifications/', '/payments/', `/payments/detail/?id=${ID}`, '/payouts/', '/plans/',
  '/plug/', '/posts/', `/posts/?id=${ID}`, '/pricing/', '/prize-draw/', '/provider-settings/', '/public-pages/', '/public-pages/contact/', '/public-pages/header/', '/public-pages/privacy/', '/public-pages/terms/', '/ratings/', '/reports/fees/',
  '/reports/request-cost/', '/reports/vat/', '/reports/wallets/', '/requests/', `/requests/detail/?id=${ID}`, '/rollout/', '/service-switches/', '/settings/', '/simulator/', '/staff/', '/staged-payout/', '/supply/', '/templates/', '/trust/', `/trust/?flag=${ID}`,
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
  admin_announcements: {
    on: true, promo_on: false, can_write: true, can_set: true, counts: { draft: 1, live: 1, ended: 12 }, settings: { popup_days: 3, approval_over: 5000, batch: 200, domains: ['askalert.com', 'whatsapp.com'] },
    rows: ['live', 'draft'].map((status, i) => ({ id: i ? USER : ID, title: 'Invite friends, earn credit when a friend uses AskAlert', body: 'Share your code.', kinds: ['bell', 'banner', 'popup', 'whatsapp'], category: 'offer', image_path: null, image_alt: '', audience: { who: 'buyers', area: 'lagos:victoria-island', category: LONG_KEY, active_days: 30 },
      link: 'plug', button: 'See my code', starts_at: NOW, ends_at: NOW, status, sent_all: false, reach_app: 1030, reach_whatsapp: 214, in_app: 800, on_whatsapp: 120, seen: 640, clicked: 88, dismissed: 400, mine: true })),
  },
  admin_posts: {
    on: true, plug_on: false, super: true, writers_publish: false, counts: { draft: 2, review: 1, scheduled: 0, published: 4, archived: 1 },
    rows: ['published', 'review'].map((status, i) => ({ id: i ? USER : ID, slug: 'how-to-choose-a-plumber', title: 'How to choose a plumber and what to ask before the work starts', category: 'tips', byline: 'Ada O.', status, featured: true, pinned: true, updated_at: NOW, at: NOW })),
  },
  admin_post_open: {
    id: ID, slug: 'how-to-choose-a-plumber', title: 'How to choose a plumber', excerpt: 'Five things to ask before the work starts.', body: '## Ask first\n\n- one\n- two\n\n[[See plumbers]](/app/)', category: 'tips', tags: ['home', LONG_KEY], cover: '', cover_alt: '', share_image: '', byline: 'Ada O.', seo_title: '', seo_description: '',
    featured: false, pinned: false, status: 'draft', publish_at: null, published_at: null, version: 3, can_edit: true, problem: 'cover_needed', revisions: [{ id: ID, title: 'How to choose a plumber', at: NOW, by: 'Support' }],
  },
  admin_mail_home: {
    on: true, can_write: true, can_offer: true, super: true, sent_today: 12, queued: 3, settings: { daily_cap: 40, staff_hour: 30, address: 'Lekki, Lagos' }, templates: [{ id: ID, name: 'Account review', subject: 'About your account review', body: 'Hi {first_name}, we have looked at your account.', category: 'account' }],
    rows: [{ id: ID, subject: 'About your account review and the papers that you sent us last week', category: 'account', who: 'people', status: 'sent', starts_at: NOW, at: NOW, by: 'Support', counts: { sent: 1, bounced: 1, skipped: 2 } }],
  },
  admin_mail_open: { id: ID, subject: 'About your account review', body: 'Hi {first_name},\n\n- one\n- two\n\n[[Open your account]](/app/account/)', category: 'account', status: 'sending', starts_at: NOW, at: NOW, by: 'Support', people: [{ user_id: USER, name: 'Ada O.', code: 'AK-AWM-XVC', email: 'a•••@example.test', status: 'bounced', reason: 'bounced', at: NOW }] },
  admin_mail_history: { on: true, can_write: true, rows: [{ id: ID, subject: 'About your account review', category: 'account', status: 'sent', reason: '', at: NOW, by: 'Support' }] },
  admin_audience_options: { categories: [{ slug: 'x', name: LONG_KEY }], areas: [{ slug: 'lagos:lekki', name: 'Lekki' }], plans: [{ slug: 'p', name: 'Plus (buyer)' }] },
  admin_pick_people: { people: [{ id: ID, name: 'Ada O.', code: 'AK-AWM-XVC', email: 'a•••@example.test' }, { id: USER, name: 'Chidi', code: 'VN-000001', email: 'c•••@example.test' }], missing: [] },
  admin_announcement_reach: { app: 1030, whatsapp: 214, promo_on: true },
  admin_trust_center: {
    on: true, enforce: false, auto_suspend: false, can_act: true, can_edit: true, counts: { critical: 1, high: 2, medium: 5, low: 9 }, rules: [{ key: 'ban_evasion', name: 'A new account on the device of a closed one' }, { key: 'device_accounts', name: 'Many accounts on one phone or computer' }],
    rows: [
      { id: ID, rule: 'ban_evasion', title: 'A new account on the device of a closed one', severity: 'critical', score: 100, evidence: { signals: ['same_bank_account', 'same_device'] }, people: 1, action: 'suspend', acted: false, status: 'open', at: NOW },
      { id: USER, rule: 'failed_sign_ins', title: 'Many failed sign-ins', severity: 'high', score: 60, evidence: { tries: 212, minutes: 60 }, people: 0, action: 'block_ip', acted: false, status: 'open', at: NOW },
      { id: 'c3', rule: 'device_accounts', title: 'Many accounts on one phone or computer', severity: 'medium', score: 40, evidence: { people: 4, days: 30 }, people: 4, action: 'hold_rewards', acted: false, status: 'open', at: NOW },
      { id: 'd4', rule: 'invite_network', title: 'The person who invited and the friend look alike', severity: 'low', score: 20, evidence: { minutes: 1440 }, people: 2, action: 'flag', acted: false, status: 'open', at: NOW },
    ],
  },
  admin_trust_flag: {
    id: ID, rule: 'device_accounts', title: 'Many accounts on one phone or computer', explains: 'This many people used one device in the time.', severity: 'medium', score: 40, strong: 0, evidence: { people: 3, days: 30 }, action: 'hold_rewards', acted: false, status: 'open',
    first_at: NOW, at: NOW, reason: '', decided_at: null, by: null, can_act: true, raw_ip: true, safe_kind: 'device', people: [{ user_id: USER, joined: NOW, state: 'active', held: false }, { user_id: ID, joined: NOW, state: 'banned', held: true }],
    timeline: [{ id: 1, kind: 'sign_up', user_id: USER, at: NOW, times: 1, ip: '2001:db8:85a3:8d3:1319:8a2e:370:7348', net: '2001:db8:85a3::/48', device: 'a3f9c1', browser: 'Samsung Internet', os: 'Android', country: 'NG', network: '' }],
  },
  admin_trust_settings: {
    on: true, enforce: false, auto_suspend: false, can_edit: true, raw_days: 30, keep_months: 12, last_run: NOW, events_today: 214,
    rules: [{ key: 'signup_burst_network', name: 'Many new accounts from one network', explains: 'This many people joined from one network in the time. Phone networks are shared, so this is only shown.', severity: 'low', score: 25, threshold: 15, minutes: 60, action: 'flag', feature: '', enabled: true }],
    safe: [{ id: ID, kind: 'network', name: '2001:db8:85a3::/48', reason: 'The office network of a vendor, checked by a call', until: NOW, by: 'Support' }],
  },
  admin_trust_person: { on: true, held: true, linked: [{ user_id: ID, device: true, bank: true, state: 'banned' }], flags: [{ id: ID, title: 'Many accounts on one phone or computer', severity: 'high', at: NOW }] },
  admin_account_mode: { mode: 'preview', would_block: [{ what: 'create_request', times: 4, people: 2 }] },
  admin_account_view: {
    mode: 'on', state: 'suspended', until: NOW, since: NOW, reason: 'unusual_activity', payouts_open: false, can_act: true, can_ban: true, staff: false, would_block: 0, appeal: { id: ID, at: NOW },
    restrictions: [{ id: ID, feature: 'create_request', until: NOW, reason: 'abuse', by: 'Support' }, { id: USER, feature: 'plug', until: NOW, reason: 'linked_account', by: 'Super admin' }],
    history: [{ id: ID, action: 'suspend', features: [], reason: 'unusual_activity', note: 'Many quick requests, then no answer', link: 'https://admin.example.test/requests/detail/?id=' + ID, until: NOW, at: NOW, by: 'Support' }],
    open_bookings: [{ id: ID, status: 'PAID', side: 'buyer', at: NOW }], waiting_payouts: { count: 1, amount_minor: 4500000 }, open_refunds: 1,
  },
  admin_appeals: {
    open: 1, can_decide: true, can_overturn_ban: false,
    rows: [{ id: ID, user_id: USER, body: 'I share this phone with my sister. We both sell cakes from the same kitchen, please look again.', photos: ['a/1.webp', 'a/2.webp'], status: 'open', sent_at: NOW, decided_at: null, answer: '', by: null, action: 'suspend', features: [], reason: 'unusual_activity', note: '', until: NOW, actioned_at: NOW, earlier: 1 }],
  },
  admin_media_queue: [
    { id: ID, kind: 'image', status: 'review', reason: 'text', from: 'buyer', place: 'request', source: 'in_app', seconds: null, at: NOW, thumb: null },
    { id: USER, kind: 'voice', status: 'review', reason: 'no_transcript', from: 'vendor', place: 'chat', source: 'whatsapp', seconds: 41, at: NOW, thumb: null },
  ],
  admin_channel_settings: {
    enabled: false, channel_link: 'https://whatsapp.com/channel/0029VbA1b2C3d4E5f6G7h8I', community_link: 'https://chat.whatsapp.com/KlMnOpQrStUvWxYz012345', invite_text: 'Want news and tips from AskAlert? Follow our WhatsApp Channel: askalert.com/channel?src=welcome',
    can_edit: true, history: [{ id: 1, setting: 'channel_link', old: '', new: 'https://whatsapp.com/channel/0029VbA1b2C3d4E5f6G7h8I', reason: 'The Channel was created today', at: NOW, by: 'Staff' }], clicks: [],
  },
};
