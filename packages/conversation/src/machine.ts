import {
  findCatalogSeedBySlug,
  listLiveCatalogSeeds,
  bookingKindOf,
  isServiceOffered,
  TRAVEL_TOUR,
  travelLinks,
  quantityPhrase,
  quantityQuestion,
  quantityRules,
  type CatalogCategorySeed,
} from '@askalert/catalog';
import {
  isLocationActiveForCategory,
  listGeoSeedNodes,
  listLocationsForState,
  listStates,
} from '@askalert/geo';
import { parseFreeTextRequest } from './free-text';
import {
  buildListMessage,
  buildReplyButtons,
  buildTextMessage,
} from './whatsapp-builders';
import {
  createCaptureSession,
  encodeReplyId,
  stripReplyVersion,
  type AdvanceCaptureResult,
  type CaptureDraft,
  type CaptureInbound,
  type CaptureOutbound,
  type CaptureSession,
  type CaptureStep,
  type InvolvementMode,
} from './types';
import { isLikelyOffTopic, OFF_TOPIC_REPLY } from './off-topic';

function withVersionedIds(message: CaptureOutbound, version: number): CaptureOutbound {
  if (message.kind === 'buttons') {
    return {
      ...message,
      buttons: message.buttons.map((button) => ({
        ...button,
        id: encodeReplyId(version, button.id),
      })),
    };
  }
  if (message.kind === 'list') {
    return {
      ...message,
      rows: message.rows.map((row) => ({
        ...row,
        id: encodeReplyId(version, row.id),
      })),
    };
  }
  return message;
}

/** Assist and Autopilot are offered only while switched on; a draft holding a mode that is off becomes Match. */
function withOfferedMode(session: CaptureSession): CaptureSession {
  const mode = session.draft.involvement;
  if (!mode || isOffered(session, mode)) return session;
  return { ...session, draft: { ...session.draft, involvement: 'match' } };
}

function isOffered(session: CaptureSession, mode: InvolvementMode): boolean {
  if (mode === 'assist') return session.offeredModes?.assist === true;
  if (mode === 'autopilot') return session.offeredModes?.autopilot === true;
  return true;
}

function modePrompt(session: CaptureSession, page: number): CaptureOutbound {
  const choices = (
    [
      { mode: 'match', title: 'Match' },
      { mode: 'relay', title: 'Relay' },
      { mode: 'assist', title: 'Assist' },
      { mode: 'autopilot', title: 'Autopilot' },
    ] as const
  )
    .filter((choice) => isOffered(session, choice.mode))
    .map((choice) => ({ id: `mode:${choice.mode}`, title: choice.title }));
  const question = 'How involved should AskAlert be?';
  // WhatsApp allows three reply buttons; four choices need a list.
  return choices.length <= 3
    ? buildReplyButtons(question, choices)
    : buildListMessage(question, choices, { page, buttonLabel: 'Modes' });
}

function bumpAndPrompt(
  unchecked: CaptureSession,
  page = 0,
): { session: CaptureSession; message: CaptureOutbound } {
  const session = withOfferedMode(unchecked);
  // First prompt keeps version 1; later interactive prompts bump so old taps expire.
  const version =
    session.history.length === 0 ? session.replyVersion || 1 : (session.replyVersion || 1) + 1;
  const base = promptForStep({ ...session, replyVersion: version }, page);
  const message = withVersionedIds(base, version);
  return {
    session: { ...session, replyVersion: version, updatedAt: new Date().toISOString() },
    message,
  };
}

function stamp(
  session: CaptureSession,
  role: 'user' | 'assistant' | 'system',
  text: string,
): CaptureSession {
  return {
    ...session,
    history: [
      ...session.history,
      { role, text, at: new Date().toISOString() },
    ].slice(-80),
    updatedAt: new Date().toISOString(),
  };
}

function withDraft(session: CaptureSession, patch: Partial<CaptureDraft>): CaptureSession {
  return {
    ...session,
    draft: { ...session.draft, ...patch },
    updatedAt: new Date().toISOString(),
  };
}

function promptForStep(session: CaptureSession, page = 0): CaptureOutbound {
  const seeds = listLiveCatalogSeeds();
  const nodes = listGeoSeedNodes();

  switch (session.step) {
    case 'category':
      return buildListMessage(
        'What do you need help with?',
        [
          ...(travelLinks().length ? [{ id: `category:${TRAVEL_TOUR.slug}`, title: TRAVEL_TOUR.name }] : []),
          ...seeds.map((seed) => ({
            id: `category:${seed.category_slug}`,
            title: seed.category_name,
          })),
        ],
        { page, buttonLabel: 'Categories' },
      );
    case 'type': {
      const seed = findCatalogSeedBySlug(session.draft.categorySlug ?? '');
      return buildListMessage(
        `Which ${(seed?.type_label ?? 'type').toLowerCase()} is this?`,
        (seed?.types ?? [])
          .filter((type) => type.status === 'active')
          .filter(
            (type) =>
              !session.draft.linkedService ||
              seed?.services.find((s) => s.slug === session.draft.linkedService)?.type_slugs.includes(type.slug),
          )
          .map((type) => ({ id: `type:${type.slug}`, title: type.name })),
        { page, buttonLabel: 'Types' },
      );
    }
    case 'services': {
      const seed = findCatalogSeedBySlug(session.draft.categorySlug ?? '');
      const typeSlug = session.draft.typeSlug;
      const services = (seed?.services ?? []).filter(
        (service) =>
          service.status === 'active' &&
          isServiceOffered(session.draft.categorySlug, service.slug) &&
          (!typeSlug || service.type_slugs.includes(typeSlug)),
      );
      const rows = services.map((service) => ({
        id: `service:${service.slug}`,
        title: service.name,
      }));
      if (session.draft.items.length > 0) {
        rows.unshift({ id: 'services:done', title: 'Done' });
      }
      return buildListMessage(
        session.draft.items.length > 0
          ? 'Add another service, or tap Done.'
          : 'Which services do you need?',
        rows,
        { page, buttonLabel: 'Services' },
      );
    }
    case 'details': {
      const item = session.draft.items.find((row) => row.quantity == null);
      const seed = findCatalogSeedBySlug(session.draft.categorySlug ?? '');
      const service = seed?.services.find((row) => row.slug === item?.serviceSlug);
      return buildTextMessage(
        quantityQuestion(session.draft.categorySlug, item?.serviceSlug, service?.name ?? 'this service'),
      );
    }
    case 'date':
      return buildTextMessage('What date do you need this? (for example 20 December)');
    case 'time':
      return buildTextMessage('What time should the driver be there? (for example 3:30pm)');
    case 'pickup':
      return buildTextMessage('Where should the driver pick you up? (for example the airport and terminal, or your address)');
    case 'flight':
      return buildReplyButtons('What is your flight number? Tap Skip if you have none.', [{ id: 'flight:skip', title: 'Skip' }]);
    case 'location_state':
      return buildListMessage(
        'Which state?',
        listStates(nodes).map((state) => ({
          id: `state:${state.slug}`,
          title: state.name,
        })),
        { page, buttonLabel: 'States' },
      );
    case 'location_place':
      return buildListMessage(
        'Which location?',
        listLocationsForState(session.draft.stateSlug ?? 'lagos', nodes, {
          includeStatewide: false,
        })
          .filter((node) =>
            isLocationActiveForCategory(session.draft.categorySlug ?? '', node.slug),
          )
          .map((node) => ({
            id: `place:${node.slug}`,
            title: node.name,
          })),
        { page, buttonLabel: 'Locations' },
      );
    case 'budget':
      return buildReplyButtons('Do you have a maximum budget?', [
        { id: 'budget:skip', title: 'Skip' },
        { id: 'budget:ask', title: 'Enter amount' },
      ]);
    case 'mode':
      return modePrompt(session, page);
    case 'confirm':
      return buildReplyButtons(summarizeDraft(session.draft), [
        { id: 'confirm:submit', title: 'Submit' },
        { id: 'confirm:edit', title: 'Edit' },
        { id: 'confirm:cancel', title: 'Cancel' },
      ]);
    case 'done':
      return buildTextMessage('Request captured. We are matching vendors now.');
    case 'cancelled':
      return buildTextMessage('Cancelled. Send a new message anytime to start again.');
    default:
      return buildTextMessage('Tell me what you need.');
  }
}

export function summarizeDraft(draft: CaptureDraft): string {
  const seed = draft.categorySlug ? findCatalogSeedBySlug(draft.categorySlug) : null;
  const typeName = seed?.types.find((type) => type.slug === draft.typeSlug)?.name ?? draft.typeSlug;
  const services = draft.items
    .map((item) => {
      const name =
        seed?.services.find((service) => service.slug === item.serviceSlug)?.name ??
        item.serviceSlug;
      return quantityPhrase(draft.categorySlug, item.serviceSlug, item.quantity, name);
    })
    .join(', ');
  return [
    'Please confirm your ask:',
    `• ${seed?.category_name ?? draft.categorySlug ?? 'Category'} · ${typeName ?? 'Type'}`,
    `• ${services || 'No services'}`,
    `• ${draft.startDate ?? 'Date TBD'}${draft.startTime ? ` ${draft.startTime}` : ''} · ${draft.locationSlug ?? 'Location TBD'}`,
    ...(draft.venueText ? [`• Pickup: ${draft.venueText}`] : []),
    ...(draft.flightNumber ? [`• Flight: ${draft.flightNumber}`] : []),
    draft.budgetMaxMinor != null
      ? `• Budget up to ₦${Math.round(draft.budgetMaxMinor / 100).toLocaleString('en-NG')}`
      : '• Budget not set',
    `• Mode: ${draft.involvement ?? 'match'}`,
  ].join('\n');
}

function nextAfterServices(session: CaptureSession): CaptureStep {
  if (session.draft.items.some((item) => item.quantity == null)) {
    return 'details';
  }
  return 'date';
}

function applyTap(session: CaptureSession, id: string): CaptureSession {
  if (id.startsWith('more:')) {
    return session;
  }
  if (id.startsWith('category:')) {
    const rawSlug = id.slice('category:'.length);
    const chosen = findCatalogSeedBySlug(rawSlug);
    if (rawSlug === TRAVEL_TOUR.slug) {
      const link = travelLinks()[0];
      if (!link) return session;
      return {
        ...withDraft(session, { categorySlug: link.categorySlug, linkedService: link.serviceSlug, typeSlug: null, items: [] }),
        step: 'type',
      };
    }
    const categorySlug =
      chosen?.status === 'archived' && chosen.redirect_slug ? chosen.redirect_slug : rawSlug;
    return {
      ...withDraft(session, {
        categorySlug,
        linkedService: null,
        typeSlug: null,
        items: [],
      }),
      step: 'type',
    };
  }
  if (id.startsWith('type:')) {
    const linked = session.draft.linkedService;
    if (linked && isServiceOffered(session.draft.categorySlug, linked)) {
      return {
        ...withDraft(session, { typeSlug: id.slice('type:'.length), items: [{ serviceSlug: linked, quantity: null }] }),
        step: 'details',
        pendingServiceLoop: false,
      };
    }
    return {
      ...withDraft(session, { typeSlug: id.slice('type:'.length), items: [] }),
      step: 'services',
      pendingServiceLoop: true,
    };
  }
  if (id === 'services:done') {
    return { ...session, step: nextAfterServices(session), pendingServiceLoop: false };
  }
  if (id.startsWith('service:')) {
    const serviceSlug = id.slice('service:'.length);
    if (session.draft.items.some((item) => item.serviceSlug === serviceSlug)) {
      return session;
    }
    const category = session.draft.categorySlug;
    if (!isServiceOffered(category, serviceSlug)) return session;
    // A scheduled service is booked on its own.
    if (bookingKindOf(category, serviceSlug) === 'scheduled_service') {
      return {
        ...withDraft(session, { items: [{ serviceSlug, quantity: null }] }),
        step: 'details',
        pendingServiceLoop: false,
      };
    }
    return withDraft(session, {
      items: [...session.draft.items, { serviceSlug, quantity: null }],
    });
  }
  if (id.startsWith('state:')) {
    return {
      ...withDraft(session, {
        stateSlug: id.slice('state:'.length),
        locationSlug: null,
      }),
      step: 'location_place',
    };
  }
  if (id.startsWith('place:')) {
    return {
      ...withDraft(session, { locationSlug: id.slice('place:'.length) }),
      step: 'budget',
    };
  }
  if (id === 'flight:skip') {
    return { ...withDraft(session, { flightNumber: '' }), step: 'budget' };
  }
  if (id === 'budget:skip') {
    return { ...withDraft(session, { budgetMaxMinor: null }), step: 'mode' };
  }
  if (id === 'budget:ask') {
    return session;
  }
  if (id.startsWith('mode:')) {
    const mode = id.slice('mode:'.length) as InvolvementMode;
    if (!isOffered(session, mode)) return { ...session, step: 'mode' };
    return {
      ...withDraft(session, { involvement: mode }),
      step: 'confirm',
    };
  }
  if (id === 'confirm:submit') {
    return { ...session, step: 'done' };
  }
  if (id === 'confirm:cancel') {
    return { ...session, step: 'cancelled' };
  }
  if (id === 'confirm:edit') {
    return { ...session, step: 'category' };
  }
  return session;
}

/** One positive number and nothing that makes it a range or a negative: "20", "20 units". Null otherwise. */
export function parseQuantity(text: string): number | null {
  const found = text.replace(/(\d),(?=\d{3}\b)/g, '$1').match(/-?\d+(?:\.\d+)?/g);
  if (found?.length !== 1) return null;
  const value = Number(found[0]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** "3:30pm", "15:30", "7 am" to HH:MM. Null when it is not a time. */
export function parseClock(text: string): string | null {
  const match = text.trim().toLowerCase().match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/);
  if (!match || (!match[2] && !match[3])) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  if (match[3]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (match[3] === 'pm' ? 12 : 0);
  }
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** Whatever path got here, a scheduled service needs its time, pickup place and flight answer before the area. */
function askScheduledFirst(session: CaptureSession): CaptureSession {
  const { categorySlug, items, startTime, venueText, flightNumber, locationSlug } = session.draft;
  if (!['location_state', 'location_place', 'budget', 'mode', 'confirm'].includes(session.step)) return session;
  if (bookingKindOf(categorySlug, items[0]?.serviceSlug) !== 'scheduled_service') return session;
  if (!startTime) return { ...session, step: 'time' };
  if (!venueText) return { ...session, step: 'pickup' };
  if (flightNumber == null) return { ...session, step: 'flight' };
  // Answered after the area was already known: do not ask for it again.
  return session.step === 'budget' && !locationSlug ? { ...session, step: 'location_state' } : session;
}

/** A service that is not counted needs no question: it is one of it. */
function fillUncounted(session: CaptureSession): CaptureSession {
  const items = session.draft.items.map((item) =>
    item.quantity == null && quantityRules(session.draft.categorySlug, item.serviceSlug).mode === 'none'
      ? { ...item, quantity: 1 }
      : item,
  );
  const filled = withDraft(session, { items });
  return session.step === 'details' && !items.some((item) => item.quantity == null) ? { ...filled, step: 'date' } : filled;
}

/** Why a number cannot be taken, only when the catalog sets a limit. */
function quantityLimit(session: CaptureSession, text: string): string | null {
  const quantity = parseQuantity(text);
  const item = session.draft.items.find((row) => row.quantity == null);
  if (quantity == null || !item) return null;
  const { min, max, suggestedMax } = quantityRules(session.draft.categorySlug, item.serviceSlug);
  if (max != null && quantity > max) {
    const usual = suggestedMax != null && suggestedMax < max ? `Most jobs are up to ${suggestedMax}. ` : '';
    return `${usual}Send a number up to ${max}.`;
  }
  return min != null && quantity < min ? `Send a number from ${min}.` : null;
}

/** The one option a typed answer names, by its name or slug. Nothing when none or several fit. */
function typedChoice(text: string, options: ReadonlyArray<{ slug: string; name: string }>): string | null {
  const plain = (value: string) => ` ${value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const said = plain(text);
  if (said.trim().length < 3) return null;
  const exact = options.filter((o) => plain(o.name) === said || plain(o.slug) === said);
  const found = exact.length
    ? exact
    : options.filter((o) => said.includes(plain(o.name)) || plain(o.name).includes(said) || said.includes(plain(o.slug)));
  return found.length === 1 ? found[0]!.slug : null;
}

/** A typed answer to "which type?" or "which service?", read as the answer. */
function applyTypedChoice(session: CaptureSession, text: string): CaptureSession | null {
  const seed = findCatalogSeedBySlug(session.draft.categorySlug ?? '');
  if (!seed) return null;
  if (session.step === 'type') {
    const slug = typedChoice(text, (seed.types ?? []).filter((t) => t.status === 'active'));
    return slug ? applyTap(session, `type:${slug}`) : null;
  }
  if (session.step !== 'services') return null;
  const slug = typedChoice(
    text,
    (seed.services ?? []).filter(
      (s) =>
        s.status === 'active' &&
        isServiceOffered(session.draft.categorySlug, s.slug) &&
        (!session.draft.typeSlug || s.type_slugs.includes(session.draft.typeSlug)),
    ),
  );
  if (!slug) return null;
  const next = applyTap(session, `service:${slug}`);
  if (next === session) return null;
  return next.step === 'services' ? { ...next, step: nextAfterServices(next), pendingServiceLoop: false } : next;
}

/** Goes back to the first thing the draft still lacks and asks for it. */
export function resumeAtGap(session: CaptureSession): { session: CaptureSession; message: CaptureOutbound } {
  const d = session.draft;
  const step: CaptureSession['step'] = !d.categorySlug ? 'category'
    : !d.typeSlug ? 'type'
    : d.items.length === 0 ? 'services'
    : d.items.some((item) => item.quantity == null) ? 'details'
    : !d.startDate ? 'date'
    : !d.stateSlug ? 'location_state'
    : !d.locationSlug ? 'location_place'
    : !d.involvement ? 'mode'
    : 'confirm';
  return bumpAndPrompt({ ...session, step });
}

function applyText(session: CaptureSession, text: string): CaptureSession {
  const trimmed = text.trim();
  if (!trimmed) {
    return session;
  }

  const chosen = applyTypedChoice(session, trimmed);
  if (chosen) return chosen;

  if (session.step === 'category' || (session.step === 'type' && !session.draft.categorySlug)) {
    const parsed = parseFreeTextRequest(trimmed);
    const next = {
      ...withDraft(session, parsed.draftPatch),
      gaps: [...session.gaps, ...parsed.gaps],
    };
    if (parsed.confidence === 'high' && next.draft.categorySlug && next.draft.typeSlug) {
      if (next.draft.items.length && next.draft.locationSlug && next.draft.startDate) {
        return {
          ...next,
          draft: {
            ...next.draft,
            involvement: next.draft.involvement ?? 'match',
          },
          step: 'confirm',
        };
      }
      if (next.draft.items.some((item) => item.quantity == null)) {
        return { ...next, step: 'details' };
      }
      if (!next.draft.startDate) {
        return { ...next, step: 'date' };
      }
      if (!next.draft.stateSlug) {
        return { ...next, step: 'location_state' };
      }
      if (!next.draft.locationSlug) {
        return { ...next, step: 'location_place' };
      }
      return { ...next, step: 'budget' };
    }
    if (next.draft.categorySlug && !next.draft.typeSlug) {
      return { ...next, step: 'type' };
    }
    if (next.draft.categorySlug && next.draft.typeSlug) {
      return { ...next, step: 'services' };
    }
    return next;
  }

  if (session.step === 'details') {
    const quantity = parseQuantity(trimmed);
    if (quantity == null || quantityLimit(session, trimmed)) {
      return session;
    }
    let filled = false;
    const items = session.draft.items.map((item) => {
      if (!filled && item.quantity == null) {
        filled = true;
        return { ...item, quantity };
      }
      return item;
    });
    const next = withDraft(session, { items });
    if (items.some((item) => item.quantity == null)) {
      return { ...next, step: 'details' };
    }
    return { ...next, step: 'date' };
  }

  if (session.step === 'time') {
    const startTime = parseClock(trimmed);
    return startTime ? { ...withDraft(session, { startTime }), step: 'pickup' } : session;
  }

  if (session.step === 'pickup') {
    return trimmed.length >= 3 ? { ...withDraft(session, { venueText: trimmed.slice(0, 240) }), step: 'flight' } : session;
  }

  if (session.step === 'flight') {
    const skip = /^(skip|no|none)$/i.test(trimmed);
    const code = trimmed.replace(/\s+/g, '').toUpperCase();
    if (!skip && !/^(?=.*[A-Z])[A-Z0-9]{2}\d{1,4}$/.test(code)) return session;
    return { ...withDraft(session, { flightNumber: skip ? '' : code }), step: 'budget' };
  }

  if (session.step === 'date') {
    const parsed = parseFreeTextRequest(trimmed);
    if (parsed.draftPatch.startDate) {
      return {
        ...withDraft(session, { startDate: parsed.draftPatch.startDate }),
        step: 'location_state',
      };
    }
    return session;
  }

  if (session.step === 'location_place' || session.step === 'location_state') {
    const parsed = parseFreeTextRequest(trimmed);
    if (parsed.draftPatch.locationSlug) {
      return {
        ...withDraft(session, {
          stateSlug: parsed.draftPatch.stateSlug ?? session.draft.stateSlug,
          locationSlug: parsed.draftPatch.locationSlug,
        }),
        step: 'budget',
      };
    }
    return session;
  }

  if (session.step === 'budget') {
    const parsed = parseFreeTextRequest(`budget ${trimmed}`);
    // Not an amount and not "skip": ask again instead of quietly dropping it.
    if (parsed.draftPatch.budgetMaxMinor == null && !/^(skip|no|none)$/i.test(trimmed)) {
      return session;
    }
    return {
      ...withDraft(session, {
        budgetMaxMinor: parsed.draftPatch.budgetMaxMinor ?? null,
      }),
      step: 'mode',
    };
  }

  // Opportunistic free-text anytime.
  const parsed = parseFreeTextRequest(trimmed);
  if (parsed.confidence !== 'low') {
    return {
      ...withDraft(session, parsed.draftPatch),
      gaps: [...session.gaps, ...parsed.gaps],
    };
  }
  return session;
}

function resolveTapId(session: CaptureSession, rawId: string): {
  action: string;
  stale: boolean;
} {
  const { version, action } = stripReplyVersion(rawId);
  if (version == null) {
    return { action, stale: false };
  }
  const current = session.replyVersion || 1;
  return { action, stale: version !== current };
}

export function advanceCapture(
  session: CaptureSession,
  inbound: CaptureInbound,
  options?: { listPage?: number; modes?: { assist?: boolean; autopilot?: boolean } },
): AdvanceCaptureResult {
  let next: CaptureSession = withOfferedMode({
    ...session,
    replyVersion: session.replyVersion || 1,
    // Read fresh on every message: a switch turned off mid-conversation applies at once.
    offeredModes: options?.modes ?? {},
  });
  const outbound: CaptureOutbound[] = [];

  // Resume / restart after idle prompt
  if (next.awaitingResumeChoice && inbound.kind === 'tap') {
    const { action, stale } = resolveTapId(next, inbound.id);
    if (stale) {
      const expired = buildTextMessage(
        'That option has expired. Do you want to resume your request or start over?',
      );
      const choices = withVersionedIds(
        buildReplyButtons(expired.body, [
          { id: 'session:resume', title: 'Resume' },
          { id: 'session:restart', title: 'Restart' },
        ]),
        next.replyVersion,
      );
      next = stamp(next, 'assistant', choices.body);
      return {
        session: next,
        outbound: [choices],
        extracted: null,
        completed: false,
        cancelled: false,
      };
    }
    if (action === 'session:cancel') {
      return advanceCapture({ ...next, awaitingResumeChoice: false }, { kind: 'cancel' }, options);
    }
    if (action === 'session:restart') {
      const started = startCapture();
      return started;
    }
    if (action === 'session:resume') {
      next = { ...next, awaitingResumeChoice: false };
      const prompted = bumpAndPrompt(next, options?.listPage ?? 0);
      next = stamp(prompted.session, 'user', 'Resume');
      next = stamp(next, 'assistant', prompted.message.body);
      return {
        session: next,
        outbound: [prompted.message],
        extracted: null,
        completed: false,
        cancelled: false,
      };
    }
  }

  const tapAction =
    inbound.kind === 'tap' ? resolveTapId(next, inbound.id) : null;

  if (
    inbound.kind === 'cancel' ||
    (inbound.kind === 'tap' &&
      tapAction &&
      !tapAction.stale &&
      (tapAction.action === 'confirm:cancel' || inbound.id === 'confirm:cancel'))
  ) {
    next = { ...stamp(next, 'user', 'Cancel'), step: 'cancelled', awaitingResumeChoice: false };
    const message = buildTextMessage('Cancelled. Send a new message anytime to start again.');
    next = stamp(next, 'assistant', message.body);
    return {
      session: next,
      outbound: [message],
      extracted: null,
      completed: false,
      cancelled: true,
    };
  }

  if (
    inbound.kind === 'submit' ||
    (inbound.kind === 'tap' &&
      tapAction &&
      !tapAction.stale &&
      (tapAction.action === 'confirm:submit' || inbound.id === 'confirm:submit'))
  ) {
    next = stamp(next, 'user', 'Submit');
    next = { ...next, step: 'done', awaitingResumeChoice: false };
    const message = promptForStep(next);
    next = stamp(next, 'assistant', message.body);
    return {
      session: next,
      outbound: [message],
      extracted: next.draft,
      completed: true,
      cancelled: false,
    };
  }

  if (inbound.kind === 'tap' && tapAction?.stale) {
    next = stamp(next, 'user', inbound.title ?? inbound.id);
    const expired = buildTextMessage(
      'That option has expired. Here is the current question again.',
    );
    const prompted = bumpAndPrompt(next, options?.listPage ?? 0);
    next = stamp(prompted.session, 'assistant', expired.body);
    next = stamp(next, 'assistant', prompted.message.body);
    return {
      session: next,
      outbound: [expired, prompted.message],
      extracted: null,
      completed: false,
      cancelled: false,
    };
  }

  if (inbound.kind === 'edit') {
    next = stamp(next, 'user', 'Edit');
    next = { ...next, step: inbound.step ?? 'category' };
  } else if (inbound.kind === 'tap' && tapAction) {
    const action = tapAction.action;
    next = stamp(next, 'user', inbound.title ?? action);
    if (action.startsWith('more:')) {
      const page = Number(action.slice('more:'.length)) || 0;
      const prompted = bumpAndPrompt(next, page);
      next = stamp(prompted.session, 'assistant', prompted.message.body);
      return {
        session: next,
        outbound: [prompted.message],
        extracted: null,
        completed: false,
        cancelled: false,
      };
    }
    if (action === 'budget:ask') {
      const message = buildTextMessage('What is your maximum budget in naira?');
      next = stamp(next, 'assistant', message.body);
      return {
        session: next,
        outbound: [message],
        extracted: null,
        completed: false,
        cancelled: false,
      };
    }
    next = applyTap(next, action);
  } else if (inbound.kind === 'text') {
    if (isLikelyOffTopic(inbound.text) && (next.step === 'category' || next.step === 'type')) {
      next = stamp(next, 'user', inbound.text);
      const decline = buildTextMessage(OFF_TOPIC_REPLY);
      const prompted = bumpAndPrompt(next);
      next = stamp(prompted.session, 'assistant', decline.body);
      next = stamp(next, 'assistant', prompted.message.body);
      return {
        session: next,
        outbound: [decline, prompted.message],
        extracted: null,
        completed: false,
        cancelled: false,
      };
    }
    next = stamp(next, 'user', inbound.text);
    const before = next.step;
    next = applyText(next, inbound.text);
    if (before === next.step && before === 'details') {
      outbound.push(buildTextMessage(quantityLimit(next, inbound.text) ?? 'Please send a number, for example 3.'));
    }
    if (before === next.step && before === 'time') {
      outbound.push(buildTextMessage('Try a time like 3:30pm or 15:30.'));
    }
    if (before === next.step && before === 'flight') {
      outbound.push(buildTextMessage('Send a flight number like AB123, or tap Skip.'));
    }
    if (before === next.step && before === 'date') {
      outbound.push(buildTextMessage('Try a date like 20 December.'));
    }
    if (before === next.step && before === 'budget') {
      outbound.push(buildTextMessage('Please send an amount in naira, for example 20000, or tap Skip.'));
    }
  }

  if (next.step !== 'services') next = fillUncounted(next);
  next = askScheduledFirst(next);

  const tapId = tapAction?.action ?? '';
  if (next.step === 'services' && inbound.kind === 'tap' && tapId.startsWith('service:')) {
    const prompted = bumpAndPrompt(next);
    outbound.push(prompted.message);
    next = prompted.session;
  } else if (next.step !== 'done' && next.step !== 'cancelled') {
    const prompted = bumpAndPrompt(next, options?.listPage ?? 0);
    outbound.push(prompted.message);
    next = prompted.session;
  } else {
    outbound.push(promptForStep(next));
  }

  for (const message of outbound) {
    next = stamp(next, 'assistant', message.body);
  }

  return {
    session: next,
    outbound,
    extracted: next.step === 'done' ? next.draft : null,
    completed: next.step === 'done',
    cancelled: next.step === 'cancelled',
  };
}

export function startCapture(seeds?: readonly CatalogCategorySeed[]): AdvanceCaptureResult {
  void seeds;
  const session = createCaptureSession();
  const prompted = bumpAndPrompt(session);
  const stamped = stamp(prompted.session, 'assistant', prompted.message.body);
  return {
    session: stamped,
    outbound: [prompted.message],
    extracted: null,
    completed: false,
    cancelled: false,
  };
}

/** Offer resume/restart after 24h idle. */
export function promptResumeOrRestart(session: CaptureSession): AdvanceCaptureResult {
  const version = (session.replyVersion || 1) + 1;
  const message = withVersionedIds(
    buildReplyButtons(
      'Your draft is still saved. Do you want to resume where you left off, or start over?',
      [
        { id: 'session:resume', title: 'Resume' },
        { id: 'session:restart', title: 'Restart' },
      ],
    ),
    version,
  );
  const next = stamp(
    { ...session, replyVersion: version, awaitingResumeChoice: true },
    'assistant',
    message.body,
  );
  return {
    session: next,
    outbound: [message],
    extracted: null,
    completed: false,
    cancelled: false,
  };
}

/** The question waited too long: offer to carry on with it. Old buttons stop working. */
export function promptContinueRequest(session: CaptureSession): AdvanceCaptureResult {
  const version = (session.replyVersion || 1) + 1;
  const message = withVersionedIds(
    buildReplyButtons('Continue your request? What you told us is saved.', [
      { id: 'session:resume', title: 'Continue' },
      { id: 'session:restart', title: 'Start over' },
      { id: 'session:cancel', title: 'Cancel' },
    ]),
    version,
  );
  const next = stamp(
    { ...session, replyVersion: version, awaitingResumeChoice: true },
    'assistant',
    message.body,
  );
  return { session: next, outbound: [message], extracted: null, completed: false, cancelled: false };
}

export function isSessionStale(session: CaptureSession, now = new Date(), hours = 24): boolean {
  const updated = Date.parse(session.updatedAt);
  if (!Number.isFinite(updated)) {
    return false;
  }
  return now.getTime() - updated > hours * 60 * 60 * 1000;
}
