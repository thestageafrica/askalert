import { describe, expect, it } from 'vitest';
import {
  describeSubmitError,
  draftToRow,
  hasDraftContent,
  guarantorFingerprint,
  loadIdentityCheckOn,
  loadPresenceRules,
  rowToDraft,
  saveRemoteVendor,
  vendorRowSchema,
} from './vendor-remote';
import type { AskAlertSupabase } from '@askalert/db';
import { makeDraft } from './test-fixtures';
import { DEFAULT_WEEKLY_HOURS } from './types';

const draft = makeDraft;

describe('hasDraftContent', () => {
  it('is false for an untouched draft', () => {
    expect(hasDraftContent(draft())).toBe(false);
  });

  it('is true once the vendor types something or moves on', () => {
    expect(hasDraftContent(draft({ displayName: 'Ada' }))).toBe(true);
    expect(hasDraftContent(draft({ currentStep: 'categories' }))).toBe(true);
  });
});

describe('draftToRow', () => {
  it('never sends status, tiers, review fields or the ID number', () => {
    const row = draftToRow(
      draft({ displayName: 'Ada', ninOrBvn: '12345678901', status: 'approved' }),
      'user-1',
    );
    expect(row.user_id).toBe('user-1');
    expect(row.display_name).toBe('Ada');
    for (const key of [
      'status',
      'verification_tiers',
      'review_reason',
      'nin_last4',
      'ninOrBvn',
      'guarantor_phone_last4',
      'identity_check_status',
    ]) {
      expect(key in row).toBe(false);
    }
    expect(JSON.stringify(row)).not.toContain('12345678901');
  });
});

describe('draftToRow, business and guarantor', () => {
  it('sends the RC or BN number and the names, never the guarantor number', () => {
    const row = draftToRow(
      draft({
        rcOrBnNumber: ' RC1234567 ',
        businessDescription: '  Licensed Lekki plumbing team.  ',
        guarantorName: 'Ada Obi',
        guarantorRelationship: 'Sister',
        guarantorPhone: '08031234567',
      }),
      'user-1',
    );
    expect(row.rc_or_bn_number).toBe('RC1234567');
    expect(row.business_description).toBe('Licensed Lekki plumbing team.');
    expect(JSON.stringify(row)).not.toContain('08031234567');
    expect(JSON.stringify(row)).not.toContain('+2348031234567');
  });
});

describe('rowToDraft', () => {
  const row = vendorRowSchema.parse({
    id: 'p1',
    entity_type: 'business',
    display_name: 'Ada Plumbing',
    legal_name: 'Ada Okoro',
    date_of_birth: '1990-05-12',
    home_address: '12 Admiralty Way, Lekki',
    business_name: 'Ada Plumbing Ltd',
    business_address: '3 Fola Osibo, Lekki',
    business_description: 'Licensed Lekki plumbing team.',
    id_number_kind: 'bvn',
    nin_last4: null,
    bvn_last4: '4821',
    rc_or_bn_number: 'RC1234567',
    guarantor_name: 'Ada Obi',
    guarantor_relationship: 'Sister',
    guarantor_phone_last4: '4567',
    category_slugs: ['plumbing'],
    area_slugs: ['lagos:lekki'],
    weekly_hours: [],
    blackout_dates: [],
    current_step: 'areas',
    status: 'needs_info',
    verification_tiers: ['phone'],
    submitted_at: null,
    updated_at: '2026-02-02T00:00:00.000Z',
    onboarding_data: {},
  });

  it('maps server fields into the draft and keeps only the last 4 digits', () => {
    const result = rowToDraft(row, null, draft());
    expect(result.entityType).toBe('business');
    expect(result.idKind).toBe('bvn');
    expect(result.idLast4).toBe('4821');
    expect(result.ninOrBvn).toBe('');
    expect(result.rcOrBnNumber).toBe('RC1234567');
    expect(result.businessDescription).toBe('Licensed Lekki plumbing team.');
    expect(result.guarantorName).toBe('Ada Obi');
    expect(result.guarantorPhoneLast4).toBe('4567');
    expect(result.guarantorPhone).toBe('');
    expect(result.address).toBe('12 Admiralty Way, Lekki');
    expect(result.status).toBe('needs_info');
    expect(result.currentStep).toBe('areas');
    expect(result.weeklyHours).toEqual(DEFAULT_WEEKLY_HOURS);
  });

  it('falls back to the first step for an unknown step name', () => {
    const result = rowToDraft({ ...row, current_step: 'nope' }, null, draft());
    expect(result.currentStep).toBe('who');
  });

  it('reads bank details without the account number', () => {
    const result = rowToDraft(
      row,
      { bank_name: 'GTBank', account_name: 'Ada Okoro', account_number_last4: '0123' },
      draft(),
    );
    expect(result.payout).toEqual({
      bankName: 'GTBank',
      accountName: 'Ada Okoro',
      accountNumber: '',
    });
  });
});

describe('describeSubmitError', () => {
  it('turns missing fields into plain English', () => {
    expect(describeSubmitError('incomplete:home_address,id_number')).toBe(
      'Add your home address, your NIN or BVN before you submit.',
    );
  });

  it('explains a profile that is already submitted', () => {
    expect(describeSubmitError('already_submitted')).toMatch(/already with our team/);
  });

  it('asks the vendor to save first when there is no profile', () => {
    expect(describeSubmitError('no_profile')).toMatch(/Save your profile first/);
  });

  it('keeps unknown errors generic', () => {
    expect(describeSubmitError('boom: secret detail')).toBe(
      'Could not submit your profile. Try again.',
    );
  });
});

describe('describeSubmitError, new items', () => {
  it('names documents, the guarantor and licences in plain English', () => {
    const message = describeSubmitError(
      'incomplete:doc:passport_photo,guarantor_phone,rc_or_bn_number,licence:security/armed-escort:valid-firearms-licence',
      {
        serviceName: () => 'Armed escort',
        documentLabel: () => 'Valid firearms licence',
      },
    );
    expect(message).toBe(
      'Add a passport photo, your guarantor’s phone number, your RC or BN number, Valid firearms licence for Armed escort before you submit.',
    );
  });
});

describe('guarantorFingerprint', () => {
  it('needs a name and how they know you', () => {
    expect(guarantorFingerprint(draft({ guarantorName: 'Ada Obi' }))).toBeNull();
    expect(
      guarantorFingerprint(draft({ guarantorName: 'Ada Obi', guarantorRelationship: 'Sister' })),
    ).toBe('Ada Obi|Sister|');
  });

  it('turns a Nigerian number into E.164', () => {
    expect(
      guarantorFingerprint(
        draft({
          guarantorName: 'Ada Obi',
          guarantorRelationship: 'Sister',
          guarantorPhone: '0803 123 4567',
        }),
      ),
    ).toBe('Ada Obi|Sister|+2348031234567');
  });
});

type RpcCall = { name: string; args: Record<string, unknown> };

function fakeClient(options: { guarantorError?: boolean } = {}) {
  const calls: RpcCall[] = [];
  const client = {
    from: () => ({
      upsert: () => ({
        select: () => ({ single: async () => ({ data: { id: 'p1' }, error: null }) }),
      }),
    }),
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      if (name === 'save_vendor_guarantor' && options.guarantorError) {
        return { data: null, error: { message: 'invalid_guarantor_phone' } };
      }
      return { data: null, error: null };
    },
  };
  return { client: client as unknown as AskAlertSupabase, calls };
}

describe('saveRemoteVendor, guarantor', () => {
  const withGuarantor = draft({
    guarantorName: 'Ada Obi',
    guarantorRelationship: 'Sister',
    guarantorPhone: '0803 123 4567',
  });

  it('sends the guarantor once, as E.164, and shows only the last 4 back', async () => {
    const { client, calls } = fakeClient();
    const memo = { sent: '', guarantorSent: '' };
    const first = await saveRemoteVendor(client, 'user-1', withGuarantor, memo);
    expect(first).toMatchObject({ ok: true, guarantorLast4: '4567' });
    expect(calls).toEqual([
      {
        name: 'save_vendor_guarantor',
        args: { p_name: 'Ada Obi', p_relationship: 'Sister', p_phone: '+2348031234567' },
      },
    ]);

    const second = await saveRemoteVendor(client, 'user-1', withGuarantor, memo);
    expect(second).toMatchObject({ ok: true, guarantorLast4: null });
    expect(calls).toHaveLength(1);
  });

  it('sends only the names when the number is not typed', async () => {
    const { client, calls } = fakeClient();
    const result = await saveRemoteVendor(
      client,
      'user-1',
      draft({ guarantorName: 'Ada Obi', guarantorRelationship: 'Sister', guarantorPhoneLast4: '4567' }),
      { sent: '', guarantorSent: '' },
    );
    expect(result).toMatchObject({ ok: true, guarantorLast4: null });
    expect(calls[0]?.args.p_phone).toBeNull();
  });

  it('sends nothing for a guarantor that is not filled in', async () => {
    const { client, calls } = fakeClient();
    await saveRemoteVendor(client, 'user-1', draft(), { sent: '', guarantorSent: '' });
    expect(calls).toEqual([]);
  });

  it('says so in plain English when the guarantor cannot be saved', async () => {
    const { client } = fakeClient({ guarantorError: true });
    const result = await saveRemoteVendor(client, 'user-1', withGuarantor, {
      sent: '',
      guarantorSent: '',
    });
    expect(result).toEqual({ ok: false, error: 'Could not save your guarantor. Retry.' });
  });
});

describe('loadPresenceRules', () => {
  function rulesClient(categories: unknown, services: unknown, failed = false) {
    return {
      from: (table: string) => ({
        select: async () =>
          failed
            ? { data: null, error: { message: 'x' } }
            : { data: table === 'catalog_category_rules' ? categories : services, error: null },
      }),
    } as unknown as AskAlertSupabase;
  }

  it('reads the admin switches', async () => {
    const rules = await loadPresenceRules(
      rulesClient(
        [{ category_slug: 'security', presence_checks: true }],
        [
          { category_slug: 'home-care', service_slug: 'plumbing', presence_checks: false },
          { category_slug: 'home-care', service_slug: 'electrical', presence_checks: null },
        ],
      ),
    );
    expect(rules.categories).toEqual({ security: true });
    expect(rules.services).toEqual({ 'home-care/plumbing': false, 'home-care/electrical': null });
  });

  it('uses the seeded switches when the server cannot be read', async () => {
    const rules = await loadPresenceRules(rulesClient(null, null, true));
    expect(rules.categories).toEqual({ 'beauty-at-home': true, security: true });
  });
});

describe('loadIdentityCheckOn', () => {
  function settingClient(row: unknown, failed = false) {
    const asked: string[] = [];
    const client = {
      from: (table: string) => ({
        select: () => ({
          eq: (_column: string, key: string) => ({
            maybeSingle: async () => {
              asked.push(`${table}:${key}`);
              return failed ? { data: null, error: { message: 'x' } } : { data: row, error: null };
            },
          }),
        }),
      }),
    } as unknown as AskAlertSupabase;
    return { client, asked };
  }

  it('is on when the setting says enabled', async () => {
    const { client, asked } = settingClient({ value: { enabled: true } });
    expect(await loadIdentityCheckOn(client)).toBe(true);
    expect(asked).toEqual(['app_settings:verification.identity_check_enabled']);
  });

  it('is off when the setting says disabled', async () => {
    expect(await loadIdentityCheckOn(settingClient({ value: { enabled: false } }).client)).toBe(false);
  });

  it('is off when the setting is missing, unreadable or the wrong shape', async () => {
    expect(await loadIdentityCheckOn(settingClient(null).client)).toBe(false);
    expect(await loadIdentityCheckOn(settingClient(null, true).client)).toBe(false);
    expect(await loadIdentityCheckOn(settingClient({ value: { enabled: 'yes' } }).client)).toBe(false);
    expect(await loadIdentityCheckOn(settingClient({ value: 'on' }).client)).toBe(false);
  });
});
