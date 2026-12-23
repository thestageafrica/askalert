import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asUser, lists, newUser, signatures, staffUser, svc } from '../p24x-fixtures.mjs';

export const title = 'Lockdown: functions a browser keeps now check who is asking';

const one = async (as, user, sql, params = []) => (await asUser(as, user, sql, params)).rows[0]?.r ?? null;
const refusedOrNull = async (promise) => {
  try {
    return await promise;
  } catch (error) {
    assert.match(error.message, /permission|forbidden|not_authori/i);
    return null;
  }
};

export const tests = [
  {
    name: 'a viewer id in the call no longer shows someone else’s buyer photo',
    async run({ admin, as }) {
      const [owner, stranger] = [await newUser(admin), await newUser(admin)];
      await admin.query(
        `insert into public.profile_avatars (user_id, mode, status, storage_path, approved_url) values ($1, 'buyer', 'approved', 'p', 'https://example.invalid/a.png')`,
        [owner],
      );
      // The older body errors on this path rather than returning nothing; either way no photo comes back.
      assert.equal(await one(as, stranger, 'select public.get_profile_avatar($1, $1) as r', [owner]).catch(() => null), null);
      assert.equal(await one(as, owner, 'select public.get_profile_avatar($1) as r', [owner]), 'https://example.invalid/a.png');
    },
  },
  {
    name: 'only public settings are readable; staff and the server read the rest',
    async run({ admin, as }) {
      const [user, staff] = [await newUser(admin), await staffUser(admin)];
      await admin.query("insert into public.app_settings (key, value) values ('assistant_avatar_url', '\"u\"'::jsonb) on conflict (key) do update set value = excluded.value");
      const sql = 'select public.get_app_setting($1) as r';
      assert.equal(await one(as, user, sql, ['agent.kill_switch']), null);
      assert.equal(await one(as, user, sql, ['assistant_avatar_url']), 'u');
      assert.ok(await one(as, staff, sql, ['agent.kill_switch']));
      assert.ok((await svc(as, sql, ['agent.kill_switch'])).rows[0].r);
    },
  },
  {
    name: 'rates, vendor state, request state and first-contact settings are for staff',
    async run({ admin, as }) {
      const [user, staff] = [await newUser(admin), await staffUser(admin)];
      const vendorUser = await newUser(admin);
      await admin.query("insert into public.vendor_profiles (user_id, display_name) values ($1, 'V')", [vendorUser]);
      const rates = 'select (public.get_active_rate_settings()).commission_pct as r';
      assert.equal(await refusedOrNull(one(as, user, rates)), null, 'rates readable');
      assert.equal(await refusedOrNull(one(as, user, 'select commission_pct as r from public.rate_settings limit 1')), null, 'rate table readable');
      assert.notEqual(await one(as, staff, 'select commission_pct as r from public.rate_settings limit 1'), null);
      assert.equal(await refusedOrNull(one(as, user, 'select public.admin_get_vendor_state($1) as r', [vendorUser])), null, 'vendor state readable');
      assert.ok(await one(as, staff, 'select public.admin_get_vendor_state($1) as r', [vendorUser]));
      assert.equal(await refusedOrNull(one(as, user, 'select public.get_whatsapp_first_contact_settings() as r')), null, 'first contact readable');
      assert.ok(await one(as, staff, 'select public.get_whatsapp_first_contact_settings() as r'));
      const definition = (await admin.query("select pg_get_functiondef('public.admin_request_lifecycle(uuid)'::regprocedure) as d")).rows[0].d;
      assert.match(definition, /is_admin/);
    },
  },
  {
    name: 'every admin function a browser can call refuses a signed-in user who is not staff',
    async run({ admin, as }) {
      const user = await newUser(admin);
      const open = [];
      const names = lists.signedIn.filter((n) => n.startsWith('admin_') && n !== 'admin_accept_invitation');
      for (const { name, args } of await signatures(admin, names)) {
        const sql = `select public."${name}"(${args ? args.split(', ').map((t) => `null::${t}`).join(', ') : ''}) as r`;
        const result = await asUser(as, user, sql).then((r) => r.rows[0]?.r ?? null, () => null);
        if (result !== null && result !== false && !(Array.isArray(result) && result.length === 0)) open.push(name);
      }
      assert.deepEqual(open, []);
    },
  },
  {
    name: 'an unverified profile phone does not give access to a WhatsApp number’s requests or chats; a verified one does',
    async run({ admin, as }) {
      const user = await newUser(admin);
      const phone = `+23480${Math.floor(10000000 + Math.random() * 89999999)}`;
      await asUser(as, user, 'update public.profiles set phone_e164 = $2 where id = $1', [user, phone]);
      const identity = (await admin.query('insert into public.whatsapp_identities (phone_e164, phone_hash) values ($1, $2) returning id', [phone, randomUUID()])).rows[0].id;
      const definitions = await admin.query(
        `select proname, pg_get_functiondef(oid) as d from pg_proc where proname in ('buyer_owns_request', 'conversation_user_is_participant')`,
      );
      for (const { proname, d } of definitions.rows) assert.match(d, /verified_phones/, proname);
      const target = (
        await admin.query(
          "insert into public.requests (category_slug, area_slug, whatsapp_identity_id, buyer_user_id, need_payload) values ('cleaning', 'lekki-phase-1', $1, $2, '{}'::jsonb) returning id",
          [identity, await newUser(admin)],
        )
      ).rows[0].id;
            const owns = async () => (await svc(as, 'select public.buyer_owns_request($1, $2) as r', [target, user])).rows[0].r;
      assert.equal(await owns(), false);
      await admin.query("insert into public.verified_phones (user_id, phone_e164, method, verified_at) values ($1, $2, 'whatsapp_code', now())", [user, phone]);
      assert.equal(await owns(), true);
    },
  },
];
