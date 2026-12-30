import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AdminUiRole } from './admin-roles';
import {
  DEFAULT_REQUEST_FILTERS,
  NOT_LIVE_TEXT,
  REQUEST_ACTIONS,
  STUCK_DEFAULT_HOURS,
  checkActionInput,
  describeActionResult,
  describeRequestError,
  funnelFromInspections,
  getInspectionFunnel,
  getOpsSummary,
  getRequestDetail,
  hasContactDetails,
  hoursWaiting,
  inspectionCanReassign,
  inspectionHasPaidWork,
  inspectionStateLabel,
  inspectionStateRank,
  isRequestStuck,
  isWaitingOnVendors,
  listRequests,
  maskedBuyer,
  redactContactText,
  requestActionAllowed,
  requestStatusLabel,
  runRequestAction,
  timelineLabel,
  type AdminRpcClient,
  type RequestActionInput,
} from './request-admin';

const fixture = JSON.parse(readFileSync(join(__dirname, 'request-redaction.fixture.json'), 'utf8')) as Array<
  [string, string]
>;

const ID = '11111111-1111-4111-8111-111111111111';
const VENDOR = '22222222-2222-4222-8222-222222222222';

type Call = { name: string; args: Record<string, unknown> | undefined };

function fakeClient(reply: { data?: unknown; error?: string }): { client: AdminRpcClient; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    client: {
      rpc: async (name, args) => {
        calls.push({ name, args });
        return { data: reply.data ?? null, error: reply.error ? { message: reply.error } : null };
      },
    },
  };
}

describe('who may do what', () => {
  const roles: AdminUiRole[] = ['super_admin', 'operations', 'support', 'read_only'];

  it('super admin and operations can do every action', () => {
    for (const role of ['super_admin', 'operations'] as const) {
      for (const action of REQUEST_ACTIONS) {
        expect(requestActionAllowed(role, action), `${role} ${action}`).toBe(true);
      }
    }
  });

  it('support can only message the buyer', () => {
    for (const action of REQUEST_ACTIONS) {
      expect(requestActionAllowed('support', action), action).toBe(action === 'message_buyer');
    }
  });

  it('read only can do nothing', () => {
    for (const action of REQUEST_ACTIONS) {
      expect(requestActionAllowed('read_only', action), action).toBe(false);
    }
  });

  it('covers every role', () => {
    expect(roles).toHaveLength(4);
  });
});

describe('stuck requests', () => {
  const now = new Date('2026-06-02T12:00:00Z');

  it('is only waiting while active and asking or collecting', () => {
    expect(isWaitingOnVendors('active', 'OUTREACH')).toBe(true);
    expect(isWaitingOnVendors('active', 'COLLECTING')).toBe(true);
    expect(isWaitingOnVendors('active', 'SEARCHING')).toBe(false);
    expect(isWaitingOnVendors('active', 'AWAITING_USER')).toBe(false);
    expect(isWaitingOnVendors('cancelled', 'OUTREACH')).toBe(false);
    expect(isWaitingOnVendors('active', null)).toBe(false);
  });

  it('is stuck only after the full number of hours', () => {
    const since = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
    expect(isRequestStuck({ waiting: true, waitingSince: since(25), now })).toBe(true);
    expect(isRequestStuck({ waiting: true, waitingSince: since(24), now })).toBe(false);
    expect(isRequestStuck({ waiting: true, waitingSince: since(23), now })).toBe(false);
    expect(isRequestStuck({ waiting: true, waitingSince: since(5), now, hours: 4 })).toBe(true);
    expect(isRequestStuck({ waiting: true, waitingSince: since(3), now, hours: 4 })).toBe(false);
  });

  it('is never stuck when it is not waiting, or has no date', () => {
    expect(isRequestStuck({ waiting: false, waitingSince: '2026-01-01T00:00:00Z', now })).toBe(false);
    expect(isRequestStuck({ waiting: true, waitingSince: null, now })).toBe(false);
    expect(isRequestStuck({ waiting: true, waitingSince: 'nonsense', now })).toBe(false);
  });

  it('holds the hours to a sane range', () => {
    const since = new Date(now.getTime() - 2 * 3_600_000).toISOString();
    expect(isRequestStuck({ waiting: true, waitingSince: since, now, hours: 0 })).toBe(true);
    expect(isRequestStuck({ waiting: true, waitingSince: since, now, hours: 100_000 })).toBe(false);
    expect(STUCK_DEFAULT_HOURS).toBe(24);
  });

  it('counts whole hours and never goes below zero', () => {
    expect(hoursWaiting('2026-06-02T09:30:00Z', now)).toBe(2);
    expect(hoursWaiting('2026-06-03T09:30:00Z', now)).toBe(0);
    expect(hoursWaiting(null, now)).toBeNull();
    expect(hoursWaiting('nonsense', now)).toBeNull();
  });
});

describe('inspections', () => {
  it('ranks the steps in order, and stopped states are zero', () => {
    const order = [
      'INSPECTION_REQUESTED',
      'ACCEPTED',
      'SCHEDULED',
      'FEE_PAID',
      'ARRIVED',
      'QUOTE_SUBMITTED',
      'QUOTE_APPROVED',
      'JOB_PAID',
      'IN_PROGRESS',
      'COMPLETED',
      'WARRANTY',
    ];
    order.forEach((state, index) => expect(inspectionStateRank(state)).toBe(index + 1));
    expect(inspectionStateRank('CLOSED')).toBe(inspectionStateRank('COMPLETED'));
    for (const stopped of ['DECLINED', 'EXPIRED', 'VENDOR_NO_SHOW', 'BUYER_NO_SHOW', 'CANCELLED', 'made_up']) {
      expect(inspectionStateRank(stopped)).toBe(0);
    }
  });

  it('can move to another vendor only before the visit starts', () => {
    for (const state of ['INSPECTION_REQUESTED', 'ACCEPTED', 'SCHEDULED', 'FEE_PAID']) {
      expect(inspectionCanReassign(state), state).toBe(true);
    }
    for (const state of ['ARRIVED', 'QUOTE_SUBMITTED', 'COMPLETED', 'CANCELLED']) {
      expect(inspectionCanReassign(state), state).toBe(false);
    }
  });

  it('has paid work from the visit fee until the job is under way', () => {
    for (const state of ['FEE_PAID', 'ARRIVED', 'QUOTE_SUBMITTED', 'QUOTE_APPROVED', 'JOB_PAID', 'IN_PROGRESS']) {
      expect(inspectionHasPaidWork(state), state).toBe(true);
    }
    for (const state of ['INSPECTION_REQUESTED', 'ACCEPTED', 'SCHEDULED', 'COMPLETED', 'CANCELLED']) {
      expect(inspectionHasPaidWork(state), state).toBe(false);
    }
  });

  it('shows plain labels', () => {
    expect(inspectionStateLabel(null)).toBe('No visit');
    expect(inspectionStateLabel('FEE_PAID')).toBe('Visit fee paid');
    expect(inspectionStateLabel('NEW_STATE')).toBe('NEW_STATE');
  });
});

describe('funnel', () => {
  it('counts a visit at every step it reached, from its state or its history', () => {
    const counts = funnelFromInspections([
      { state: 'INSPECTION_REQUESTED', eventStates: [], warrantyRemedy: null },
      { state: 'FEE_PAID', eventStates: ['ACCEPTED'], warrantyRemedy: null },
      { state: 'QUOTE_APPROVED', eventStates: [], warrantyRemedy: null },
      { state: 'CANCELLED', eventStates: ['FEE_PAID', 'ARRIVED', 'QUOTE_SUBMITTED'], warrantyRemedy: null },
      { state: 'COMPLETED', eventStates: ['JOB_PAID'], warrantyRemedy: null },
      { state: 'WARRANTY', eventStates: [], warrantyRemedy: null },
      { state: 'CLOSED', eventStates: ['WARRANTY'], warrantyRemedy: 'redo' },
    ]);
    expect(counts).toEqual({
      inspections_booked: 7,
      paid: 6,
      completed: 3,
      quotes: 5,
      approvals: 4,
      jobs: 3,
      warranty_claims: 2,
    });
  });

  it('is all zero for no visits', () => {
    expect(funnelFromInspections([]).inspections_booked).toBe(0);
  });
});

describe('hiding contact details', () => {
  it('matches the shared fixture, which the database check also reads', () => {
    for (const [input, expected] of fixture) {
      expect(redactContactText(input), input).toBe(expected);
    }
  });

  it('flags a message only when it holds an email or a phone-like number', () => {
    expect(hasContactDetails('Call 0803 123 4567')).toBe(true);
    expect(hasContactDetails('Mail me at a@b.co')).toBe(true);
    expect(hasContactDetails('We will visit on 2026-06-01 at 10:00')).toBe(false);
    expect(hasContactDetails('Your quote is 4500000 kobo')).toBe(false);
  });
});

describe('plain text', () => {
  it('masks the buyer to the last four digits', () => {
    expect(maskedBuyer('4567')).toBe('•••• 4567');
    expect(maskedBuyer(null)).toBe('No number on file');
    expect(maskedBuyer('user')).toBe('WhatsApp: username account');
    expect(maskedBuyer('08031234567')).toBe('No number on file');
  });

  it('labels statuses and timeline lines', () => {
    expect(requestStatusLabel('awaiting_user')).toBe('Quotes ready');
    expect(requestStatusLabel('unmet')).toBe('Closed, unmet demand');
    expect(timelineLabel('request_created')).toBe('Request sent in');
    expect(timelineLabel('admin_cancel')).toBe('Admin cancelled the request');
    expect(timelineLabel('inspection_fee_paid')).toBe('Visit: Visit fee paid');
    expect(timelineLabel('mystery')).toBe('mystery');
  });

  it('turns database errors into plain sentences', () => {
    expect(describeRequestError('permission denied for function')).toBe('Your role cannot do this.');
    expect(describeRequestError('not_authorised')).toBe('Your role cannot do this.');
    expect(describeRequestError('rate_limited')).toContain('30 minutes');
    expect(describeRequestError('use_desk')).toContain('WhatsApp desk');
    expect(describeRequestError('has_paid_work')).toContain('already paid');
    expect(describeRequestError('something odd')).toBe('We could not do that. Please try again.');
  });
});

describe('checking an action before asking', () => {
  it('asks for a reason of five characters where one is required', () => {
    for (const action of ['cancel', 'close_unmet'] as const) {
      expect(checkActionInput({ action, requestId: ID, reason: 'no' })).toBe('Add a reason of at least 5 characters.');
      expect(checkActionInput({ action, requestId: ID, reason: 'Buyer left' })).toBeNull();
    }
    expect(checkActionInput({ action: 'add_vendor', requestId: ID, vendorProfileId: VENDOR, reason: ' ' })).not.toBeNull();
    expect(checkActionInput({ action: 'reassign_inspection', bookingId: ID, vendorProfileId: VENDOR, reason: '' })).not.toBeNull();
  });

  it('does not need a reason to nudge, widen or narrow', () => {
    expect(checkActionInput({ action: 'nudge', requestId: ID })).toBeNull();
    expect(checkActionInput({ action: 'nudge', requestId: ID, reason: '' })).toBeNull();
    expect(checkActionInput({ action: 'widen', requestId: ID, reason: '' })).toBeNull();
    expect(checkActionInput({ action: 'narrow', requestId: ID })).toBeNull();
  });

  it('refuses a reason over 500 characters', () => {
    expect(checkActionInput({ action: 'nudge', requestId: ID, reason: 'a'.repeat(501) })).toBe('That text is too long.');
  });

  it('checks the buyer message: length and no contact details', () => {
    expect(checkActionInput({ action: 'message_buyer', requestId: ID, message: 'hi' })).toContain('at least 5');
    expect(checkActionInput({ action: 'message_buyer', requestId: ID, message: 'a'.repeat(1001) })).toBe('That text is too long.');
    expect(checkActionInput({ action: 'message_buyer', requestId: ID, message: 'Call 08031234567' })).toContain('phone numbers');
    expect(checkActionInput({ action: 'message_buyer', requestId: ID, message: 'We are looking into it.' })).toBeNull();
  });
});

describe('running an action', () => {
  it('sends each action to its own database function with the right arguments', async () => {
    const cases: Array<[RequestActionInput, string, Record<string, unknown>]> = [
      [{ action: 'nudge', requestId: ID }, 'admin_nudge_request_vendors', { p_request_id: ID, p_reason: '' }],
      [
        { action: 'widen', requestId: ID, count: 2, reason: 'Few answers' },
        'admin_resize_request_search',
        { p_request_id: ID, p_direction: 'widen', p_count: 2, p_reason: 'Few answers' },
      ],
      [
        { action: 'narrow', requestId: ID },
        'admin_resize_request_search',
        { p_request_id: ID, p_direction: 'narrow', p_count: 1, p_reason: '' },
      ],
      [
        { action: 'add_vendor', requestId: ID, vendorProfileId: VENDOR, reason: 'Known plumber' },
        'admin_add_request_vendor',
        { p_request_id: ID, p_vendor_profile_id: VENDOR, p_reason: 'Known plumber' },
      ],
      [
        { action: 'message_buyer', requestId: ID, message: '  We are on it.  ' },
        'admin_message_request_buyer',
        { p_request_id: ID, p_message: 'We are on it.' },
      ],
      [{ action: 'cancel', requestId: ID, reason: 'Buyer asked' }, 'admin_cancel_request', { p_request_id: ID, p_reason: 'Buyer asked' }],
      [
        { action: 'close_unmet', requestId: ID, reason: 'No plumbers' },
        'admin_close_request_unmet',
        { p_request_id: ID, p_reason: 'No plumbers' },
      ],
      [
        { action: 'reassign_inspection', bookingId: ID, vendorProfileId: VENDOR, reason: 'Vendor ill' },
        'admin_reassign_inspection',
        { p_booking_id: ID, p_new_vendor_profile_id: VENDOR, p_reason: 'Vendor ill' },
      ],
    ];
    for (const [input, name, args] of cases) {
      const { client, calls } = fakeClient({ data: { ok: true, live: true } });
      const result = await runRequestAction(client, input);
      expect(result.ok, input.action).toBe(true);
      expect(calls).toEqual([{ name, args }]);
    }
  });

  it('never calls the database when the check fails', async () => {
    const { client, calls } = fakeClient({ data: { ok: true } });
    const result = await runRequestAction(client, { action: 'cancel', requestId: ID, reason: '' });
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('says "Leads are not live yet." and does not pretend, for outreach', async () => {
    for (const input of [
      { action: 'nudge', requestId: ID },
      { action: 'widen', requestId: ID },
      { action: 'narrow', requestId: ID },
      { action: 'add_vendor', requestId: ID, vendorProfileId: VENDOR, reason: 'Known plumber' },
    ] as const) {
      const { client } = fakeClient({ data: { ok: true, live: false, message: NOT_LIVE_TEXT, nudged: 0 } });
      const result = await runRequestAction(client, input);
      expect(result).toEqual({
        ok: true,
        value: 'Leads are not live yet. We saved a note of this in the request history.',
      });
    }
  });

  it('turns a database error into a plain sentence', async () => {
    const { client } = fakeClient({ error: 'rate_limited' });
    const result = await runRequestAction(client, { action: 'nudge', requestId: ID });
    expect(result).toEqual({ ok: false, error: describeRequestError('rate_limited') });
  });

  it('refuses a reply in the wrong shape', async () => {
    const { client } = fakeClient({ data: { nope: true } });
    const result = await runRequestAction(client, { action: 'nudge', requestId: ID });
    expect(result.ok).toBe(false);
  });

  it('describes each real outcome', () => {
    expect(describeActionResult('nudge', { ok: true, live: true, nudged: 2 })).toBe('Nudged 2 vendors.');
    expect(describeActionResult('nudge', { ok: true, live: true, nudged: 1 })).toBe('Nudged 1 vendor.');
    expect(describeActionResult('nudge', { ok: true, live: true, nudged: 0 })).toContain('already');
    expect(describeActionResult('widen', { ok: true, live: true, top_n: 6 })).toBe('The search now reaches up to 6 vendors.');
    expect(
      describeActionResult('cancel', { ok: true, buyer_notified: true, buyer_via_desk: false, vendors_notified: 3 }),
    ).toBe('The request is cancelled. The buyer was told in the app. 3 vendors were told.');
    expect(describeActionResult('cancel', { ok: true, buyer_notified: false, vendors_notified: 0 })).toBe(
      'The request is cancelled. No vendors needed telling.',
    );
    expect(
      describeActionResult('cancel', { ok: true, buyer_notified: false, buyer_via_desk: true, vendors_notified: 1 }),
    ).toContain('Tell the buyer in the WhatsApp desk.');
    expect(describeActionResult('reassign_inspection', { ok: true, state: 'INSPECTION_REQUESTED' })).toContain('has to accept');
    expect(describeActionResult('close_unmet', { ok: true, buyer_via_desk: true })).toContain('WhatsApp desk');
    expect(describeActionResult('message_buyer', { ok: true, channel: 'in_app' })).toContain('in the app');
  });
});

describe('reading from the database', () => {
  it('asks for a page and reads the total from the first row', async () => {
    const row = {
      id: ID,
      reference: 'AA-1234ABCD',
      source: 'web',
      category_slug: 'plumbing',
      type_slug: 'repair',
      service_slugs: ['leak-repair'],
      area_slug: 'lekki',
      status: 'outreach',
      created_at: '2026-06-01T10:00:00Z',
      last_activity_at: null,
      quotes: 0,
      inspection_state: null,
      buyer_last4: '4567',
      is_stuck: false,
      waiting_hours: 3,
      total_count: 41,
    };
    const { client, calls } = fakeClient({ data: [row] });
    const result = await listRequests(client, {
      ...DEFAULT_REQUEST_FILTERS,
      page: 2,
      pageSize: 10,
      search: ' 4567 ',
      stuckOnly: true,
      hasQuotes: false,
    });
    expect(result).toEqual({ ok: true, value: { rows: [{ ...row, duplicate_of: null }], total: 41 } });
    expect(calls[1]?.args).toEqual({ p_request_ids: [ID] });
    expect(calls[0]?.name).toBe('admin_list_requests');
    expect(calls[0]?.args).toMatchObject({
      p_limit: 10,
      p_offset: 20,
      p_search: '4567',
      p_stuck_only: true,
      p_has_quotes: false,
      p_stuck_hours: 24,
      p_sort: 'created',
      p_dir: 'desc',
    });
  });

  it('gives total 0 for an empty page and refuses an odd shape', async () => {
    expect(await listRequests(fakeClient({ data: [] }).client, DEFAULT_REQUEST_FILTERS)).toEqual({
      ok: true,
      value: { rows: [], total: 0 },
    });
    expect((await listRequests(fakeClient({ data: [{ id: 'x' }] }).client, DEFAULT_REQUEST_FILTERS)).ok).toBe(false);
    expect((await getRequestDetail(fakeClient({ data: { id: ID } }).client, ID)).ok).toBe(false);
    expect((await getOpsSummary(fakeClient({ data: {} }).client)).ok).toBe(false);
    expect((await getInspectionFunnel(fakeClient({ data: {} }).client, { from: null, to: null })).ok).toBe(false);
  });

  it('opens a request whose search never started, and names the field when one cannot be read', async () => {
    const detail = {
      id: ID, reference: 'REQ-1', source: 'whatsapp', category_slug: 'plumbing', type_slug: null, service_slugs: [], area_slug: 'lekki', status: 'active', request_status: 'active',
      created_at: '2026-12-04T10:00:00Z', last_activity_at: null, quotes: 0, inspection_state: null, buyer_last4: null, waiting_since: null, is_waiting: null,
      budget_min_minor: null, budget_max_minor: null, currency: 'NGN', need: {}, catalog_version: null, catalog_version_in_request: null, mission: null,
      can_message_in_app: false, desk_thread_id: null, leads_live: true, vendor_cap: 4,
      candidates: [], leads: [], quote_list: [], inspections: [], bookings: [], claims: [], actions: [], unmet_demand: [], timeline: [],
    };
    const reply = (data: unknown) => ({ rpc: async (name: string) => ({ data: name === 'admin_get_request' ? data : null, error: null }) });
    const opened = await getRequestDetail(reply(detail), ID);
    expect(opened.ok && [opened.value.is_waiting, opened.value.mission]).toEqual([false, null]);
    expect(await getRequestDetail(reply({ ...detail, quotes: 'secret' }), ID)).toEqual({
      ok: false,
      error: 'This request could not be read. Reason code: quotes',
    });
  });

  it('reads the summary and funnel, and says why a call failed', async () => {
    const summary = {
      requests_today: 3,
      quotes_ready: 1,
      inspections_open: 2,
      bookings_today: 0,
      stuck: 1,
      stuck_hours: 24,
      active_vendors: 12,
      leads_live: false,
    };
    expect(await getOpsSummary(fakeClient({ data: summary }).client)).toEqual({ ok: true, value: summary });
    const funnel = {
      from: '2026-06-01',
      to: '2026-06-30',
      requests: 9,
      inspections_booked: 4,
      paid: 3,
      completed: 1,
      quotes: 2,
      approvals: 2,
      jobs: 1,
      warranty_claims: 0,
    };
    const { client, calls } = fakeClient({ data: funnel });
    expect(await getInspectionFunnel(client, { from: '2026-06-01', to: '2026-06-30' })).toEqual({ ok: true, value: funnel });
    expect(calls[0]).toEqual({ name: 'admin_inspection_funnel', args: { p_from: '2026-06-01', p_to: '2026-06-30' } });
    expect(await getOpsSummary(fakeClient({ error: 'not_authorised' }).client)).toEqual({
      ok: false,
      error: 'Your role cannot do this.',
    });
  });
});
