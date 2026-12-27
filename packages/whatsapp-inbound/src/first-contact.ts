import type { CaptureOutbound } from '@askalert/conversation';

export type IdentityState =
  | 'prospect'
  | 'buyer_capture'
  | 'vendor_intake'
  | 'linked'
  | 'blocked';

export type FirstContactTexts = {
  welcome_body: string;
  welcome_footer: string;
  returning_menu_body: string;
  link_out_body: string;
  claim_offer_body: string;
  vendor_intro_body: string;
  vendor_complete_body: string;
  status_empty_body: string;
  unrelated_fallback_body: string;
};

export type FirstContactConfig = {
  newUserFreeRequests: number;
  includeEarnCredits?: boolean;
  texts: FirstContactTexts;
};

export const DEFAULT_FIRST_CONTACT_TEXTS: FirstContactTexts = {
  welcome_body:
    "Welcome to AskAlert. I am AskAlert's AI assistant. Tell me what you need and I will find trusted vendors and gather quotes for you.",
  welcome_footer: 'Terms: {{site_url}}/terms • Privacy: {{site_url}}/privacy',
  returning_menu_body: 'Welcome back to AskAlert. How can I help today?',
  link_out_body:
    'You have used your free WhatsApp request allowance. Sign in on AskAlert or start the Starter plan to continue on WhatsApp: {{site_url}}/app',
  claim_offer_body:
    'Create your AskAlert account to track quotes and keep your number verified: {{claim_url}}',
  vendor_intro_body:
    'Great! Let us get your vendor draft started. Which service category fits your business best?',
  vendor_complete_body:
    'Your vendor draft is saved. Finish your documents and face check on the web (approval is reviewed by our team): {{claim_url}}',
  status_empty_body:
    'You have no open requests right now. Tap New request or tell me what you need.',
  unrelated_fallback_body:
    'I help match you with trusted local vendors in Lagos. Tap a button below or tell me what service you need.',
};

export const DEFAULT_FIRST_CONTACT_CONFIG: FirstContactConfig = {
  newUserFreeRequests: 1,
  includeEarnCredits: false,
  texts: DEFAULT_FIRST_CONTACT_TEXTS,
};

export function mergeFirstContactConfig(
  override?: Partial<{
    newUserFreeRequests: number;
    includeEarnCredits: boolean;
    texts: Partial<FirstContactTexts>;
  }> | null,
): FirstContactConfig {
  return {
    newUserFreeRequests:
      typeof override?.newUserFreeRequests === 'number' &&
      Number.isFinite(override.newUserFreeRequests) &&
      override.newUserFreeRequests >= 0
        ? Math.floor(override.newUserFreeRequests)
        : DEFAULT_FIRST_CONTACT_CONFIG.newUserFreeRequests,
    includeEarnCredits: override?.includeEarnCredits ?? false,
    texts: {
      ...DEFAULT_FIRST_CONTACT_TEXTS,
      ...(override?.texts ?? {}),
    },
  };
}

export function interpolateTemplate(
  template: string,
  vars: Record<string, string>,
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => vars[key] ?? '');
}

/**
 * Detects a referral code in the user's first messages:
 * e.g. "PLUG ABC123", "Hi! PLUG-XYZ987", "ref: ABC123", or wa.me prefill.
 */
export function detectReferralCode(text: string | undefined): string | null {
  if (!text) return null;
  const match = /\b(?:PLUG|REF|CODE)\b[\s:=-]*([A-Z0-9]{4,16})\b/i.exec(text);
  if (!match?.[1]) return null;
  return match[1].toUpperCase();
}

/**
 * Rules-first check for "status" / "my requests" intent (no LLM call).
 */
export function detectStatusIntent(text: string | undefined): boolean {
  if (!text) return false;
  const normalized = text.trim().toLowerCase().replace(/\s+/g, ' ');
  return (
    normalized === 'status' ||
    normalized === 'my requests' ||
    normalized === 'my request' ||
    normalized === 'check status' ||
    normalized === 'track' ||
    normalized === 'track request' ||
    normalized === 'open requests'
  );
}

export function isSimpleGreeting(text: string | undefined): boolean {
  if (!text) return false;
  const normalized = text
    .trim()
    .toLowerCase()
    .replace(/[!.,?]+$/g, '')
    .replace(/\s+/g, ' ');
  return (
    normalized === 'hi' ||
    normalized === 'hello' ||
    normalized === 'hey' ||
    normalized === 'hola' ||
    normalized === 'good morning' ||
    normalized === 'good afternoon' ||
    normalized === 'good evening' ||
    normalized === 'how far' ||
    normalized === 'start'
  );
}

export const FIRST_CONTACT_BUTTONS = {
  MAKE_REQUEST: 'fc:make_request',
  VENDOR: 'fc:vendor',
  HUMAN: 'fc:human',
  MY_REQUESTS: 'fc:my_requests',
  ACCOUNT: 'fc:account',
} as const;

export function buildWelcomeOutbound(
  config: FirstContactConfig,
  siteUrl: string,
): CaptureOutbound {
  const cleanSite = siteUrl.replace(/\/$/, '');
  const body = interpolateTemplate(config.texts.welcome_body, { site_url: cleanSite });
  const footer = interpolateTemplate(config.texts.welcome_footer, { site_url: cleanSite });
  // WhatsApp shows at most three buttons, so four choices are a list.
  return {
    channel: 'whatsapp',
    kind: 'list',
    body: `${body}\n\n${footer}`,
    buttonLabel: 'Choose',
    rows: [
      { id: FIRST_CONTACT_BUTTONS.MAKE_REQUEST, title: 'Make a request' },
      { id: FIRST_CONTACT_BUTTONS.ACCOUNT, title: 'Create my account' },
      { id: FIRST_CONTACT_BUTTONS.VENDOR, title: 'I am a vendor' },
      { id: FIRST_CONTACT_BUTTONS.HUMAN, title: 'Talk to a person' },
    ],
    page: 0,
    hasMore: false,
  };
}

export function buildReturningMenuOutbound(
  config: FirstContactConfig,
  siteUrl: string,
): CaptureOutbound {
  const cleanSite = siteUrl.replace(/\/$/, '');
  const baseBody = interpolateTemplate(config.texts.returning_menu_body, {
    site_url: cleanSite,
  });
  const body = config.includeEarnCredits
    ? `${baseBody}\n\nEarn credits by inviting friends: ${cleanSite}/app/credits/`
    : baseBody;
  return {
    channel: 'whatsapp',
    kind: 'buttons',
    body,
    buttons: [
      { id: FIRST_CONTACT_BUTTONS.MAKE_REQUEST, title: 'New request' },
      { id: FIRST_CONTACT_BUTTONS.MY_REQUESTS, title: 'My requests' },
      { id: FIRST_CONTACT_BUTTONS.HUMAN, title: 'Talk to a person' },
    ],
  };
}

export type OpenRequestSummary = {
  id: string;
  requestRef: string;
  categorySlug: string;
  status: string;
  areaSlug?: string | null;
};

function plainRequestStatus(status: string): string {
  switch (status) {
    case 'draft':
      return 'Draft';
    case 'waiting_for_account':
      return 'Saved, waiting for your account (not sent to vendors)';
    case 'needs_clarification':
      return 'One detail needed';
    case 'searching':
    case 'open':
      return 'Finding vendors';
    case 'quoted':
    case 'offers_ready':
      return 'Quotes ready';
    case 'booked':
    case 'scheduled':
      return 'Booked';
    case 'in_progress':
      return 'In progress';
    default:
      return status.replace(/_/g, ' ');
  }
}

export function formatOpenRequestsStatus(
  requests: OpenRequestSummary[],
  siteUrl: string,
  config: FirstContactConfig,
): string {
  const cleanSite = siteUrl.replace(/\/$/, '');
  if (requests.length === 0) {
    return interpolateTemplate(config.texts.status_empty_body, { site_url: cleanSite });
  }
  const lines = requests.slice(0, 5).map(
    (r) =>
      `• ${r.requestRef} (${r.categorySlug.replace(/-/g, ' ')}): ${plainRequestStatus(r.status)}`,
  );
  return [
    'Your open AskAlert requests:',
    ...lines,
    '',
    `View and manage all requests: ${cleanSite}/app/requests/`,
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Vendor intake mini-flow (category -> state -> area -> business name -> web link)
// ---------------------------------------------------------------------------
export type VendorIntakeStep = 'category' | 'state' | 'area' | 'business_name' | 'completed';

export type VendorIntakeDraft = {
  id?: string;
  categorySlug: string | null;
  stateSlug: string | null;
  areaSlug: string | null;
  businessName: string | null;
  step: VendorIntakeStep;
};

const VENDOR_CATEGORIES = [
  { id: 'vi:cat:plumbing', slug: 'plumbing', title: 'Plumbing & Electrical' },
  { id: 'vi:cat:cleaning', slug: 'cleaning', title: 'Cleaning & Home' },
  { id: 'vi:cat:other', slug: 'general-services', title: 'Other services' },
] as const;

const VENDOR_STATES = [
  { id: 'vi:state:lagos', slug: 'lagos', title: 'Lagos' },
  { id: 'vi:state:abuja', slug: 'abuja', title: 'Abuja (FCT)' },
  { id: 'vi:state:rivers', slug: 'rivers', title: 'Rivers (PH)' },
] as const;

const LAGOS_AREAS = [
  { id: 'vi:area:lekki', slug: 'lekki', title: 'Lekki / Ajah' },
  { id: 'vi:area:vi-ikoyi', slug: 'victoria-island', title: 'VI / Ikoyi' },
  { id: 'vi:area:mainland', slug: 'ikeja', title: 'Ikeja / Mainland' },
] as const;

const VENDOR_AREAS_BY_STATE: Record<
  string,
  readonly { id: string; slug: string; title: string }[]
> = {
  lagos: LAGOS_AREAS,
  abuja: [
    { id: 'vi:area:wuse', slug: 'wuse', title: 'Wuse / Maitama' },
    { id: 'vi:area:gwarinpa', slug: 'gwarinpa', title: 'Gwarinpa / Lugbe' },
    { id: 'vi:area:garki', slug: 'garki', title: 'Garki / Asokoro' },
  ],
  rivers: [
    { id: 'vi:area:gra', slug: 'new-gra', title: 'New GRA' },
    { id: 'vi:area:trans-amadi', slug: 'trans-amadi', title: 'Trans Amadi' },
    { id: 'vi:area:rumuokoro', slug: 'rumuokoro', title: 'Rumuokoro / Other' },
  ],
};

export function startVendorIntake(config: FirstContactConfig): {
  draft: VendorIntakeDraft;
  outbound: CaptureOutbound;
} {
  return {
    draft: {
      categorySlug: null,
      stateSlug: null,
      areaSlug: null,
      businessName: null,
      step: 'category',
    },
    outbound: {
      channel: 'whatsapp',
      kind: 'buttons',
      body: config.texts.vendor_intro_body,
      buttons: VENDOR_CATEGORIES.map((c) => ({ id: c.id, title: c.title })),
    },
  };
}

export function advanceVendorIntake(
  current: VendorIntakeDraft,
  input: { replyId?: string; text?: string },
): {
  draft: VendorIntakeDraft;
  completed: boolean;
  outbound?: CaptureOutbound;
} {
  const replyId = input.replyId?.trim() ?? '';
  const text = input.text?.trim() ?? '';

  if (current.step === 'category') {
    const matched = VENDOR_CATEGORIES.find(
      (c) =>
        c.id === replyId ||
        c.slug === text.toLowerCase() ||
        c.title.toLowerCase() === text.toLowerCase(),
    );
    const categorySlug = matched?.slug ?? (text.length >= 2 ? text.toLowerCase().replace(/\s+/g, '-') : null);
    if (!categorySlug) {
      return {
        draft: current,
        completed: false,
        outbound: {
          channel: 'whatsapp',
          kind: 'buttons',
          body: 'Please tap a category or type the service you offer.',
          buttons: VENDOR_CATEGORIES.map((c) => ({ id: c.id, title: c.title })),
        },
      };
    }
    return {
      draft: { ...current, categorySlug, step: 'state' },
      completed: false,
      outbound: {
        channel: 'whatsapp',
        kind: 'buttons',
        body: 'Which state do you serve?',
        buttons: VENDOR_STATES.map((s) => ({ id: s.id, title: s.title })),
      },
    };
  }

  if (current.step === 'state') {
    const matched = VENDOR_STATES.find(
      (s) =>
        s.id === replyId ||
        s.slug === text.toLowerCase() ||
        s.title.toLowerCase().includes(text.toLowerCase()),
    );
    const stateSlug = matched?.slug ?? 'lagos';
    const areas = VENDOR_AREAS_BY_STATE[stateSlug] ?? LAGOS_AREAS;
    return {
      draft: { ...current, stateSlug, step: 'area' },
      completed: false,
      outbound: {
        channel: 'whatsapp',
        kind: 'buttons',
        body: 'Which main area do you cover?',
        buttons: areas.map((a) => ({ id: a.id, title: a.title })),
      },
    };
  }

  if (current.step === 'area') {
    const areas = VENDOR_AREAS_BY_STATE[current.stateSlug ?? 'lagos'] ?? LAGOS_AREAS;
    const matched = areas.find(
      (a) =>
        a.id === replyId ||
        a.slug === text.toLowerCase() ||
        a.title.toLowerCase() === text.toLowerCase(),
    );
    const areaSlug =
      matched?.slug ?? (text.length >= 2 ? text.toLowerCase().replace(/\s+/g, '-') : 'lekki');
    return {
      draft: { ...current, areaSlug, step: 'business_name' },
      completed: false,
      outbound: {
        channel: 'whatsapp',
        kind: 'text',
        body: 'What is your business name (or your full name if you work solo)?',
      },
    };
  }

  if (current.step === 'business_name') {
    if (text.length < 2) {
      return {
        draft: current,
        completed: false,
        outbound: {
          channel: 'whatsapp',
          kind: 'text',
          body: 'Please reply with your business name (at least 2 characters).',
        },
      };
    }
    return {
      draft: {
        ...current,
        businessName: text.slice(0, 120),
        step: 'completed',
      },
      completed: true,
    };
  }

  return { draft: current, completed: true };
}
