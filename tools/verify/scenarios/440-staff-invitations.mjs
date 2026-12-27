import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createAdmin, signedIn } from '../helpers.mjs';

const sql = (name, dir = 'migrations') =>
  readFileSync(new URL(`../../../supabase/${dir}/2026121100033${name}${dir === 'rollbacks' ? '.down' : ''}.sql`, import.meta.url), 'utf8');

export const title = 'Staff invitations: super admin only, one link, one use, one confirmed email';

export async function setup() {
  return {};
}

const service = async (ctx, text, values) => (await ctx.as({ role: 'service_role' }, (c) => c.query(text, values))).rows[0].r;
const token = () => randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '');
const address = () => `p${randomUUID().slice(0, 8)}@example.com`;
const create = (ctx, actor, email, hash = token(), role = 'admin_support') =>
  service(ctx, 'select public.staff_invitation_create($1, $2, $3, $4, $5) r', [actor, email, role, 'note', hash]);
const accept = (ctx, user, hash) => service(ctx, 'select public.staff_invitation_accept($1, $2) r', [user, hash]);
const peek = (ctx, hash) => service(ctx, 'select public.staff_invitation_peek($1) r', [hash]);
const person = async (ctx, email, confirmed = true) => {
  const id = randomUUID();
  await ctx.admin.query('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, case when $3 then now() end)', [id, email, confirmed]);
  return id;
};
const roles = async (ctx, user) =>
  (await ctx.admin.query("select role, status from public.user_roles where user_id = $1 and role like 'admin%'", [user])).rows;
const boss = async (ctx) => (await createAdmin(ctx.admin, 'admin_super')).userId;
const clear = (ctx) => ctx.admin.query('delete from public.admin_invitations; delete from public.admin_invitation_sends');

export const tests = [
  {
    name: 'only a super admin can invite, and no browser can touch the table or the functions',
    async run(ctx) {
      for (const role of ['admin_operations', 'admin_support', 'admin_readonly']) {
        const other = (await createAdmin(ctx.admin, role)).userId;
        await assert.rejects(create(ctx, other, address()), /not_authorised/);
        await assert.rejects(service(ctx, 'select public.staff_invitations($1) r', [other]), /not_authorised/);
      }
      const superId = await boss(ctx);
      for (const call of [
        "insert into public.admin_invitations (email, role) values ('x@example.com', 'admin_super')",
        'select * from public.admin_invitations',
        `select public.staff_invitation_create('${superId}', 'x@example.com', 'admin_super', '', 'h')`,
        `select public.staff_invitation_accept('${superId}', 'h')`,
        "select public.staff_email_problem('x@example.com')",
      ]) {
        await assert.rejects(ctx.as(signedIn(superId), (c) => c.query(call)), /permission denied/);
      }
    },
  },
  {
    name: 'a trailing dot, a .com typo and nonsense are refused; the audit log keeps a masked address',
    async run(ctx) {
      await clear(ctx);
      const actor = await boss(ctx);
      for (const [email, reason] of [['a@example.com.', 'trailing_dot'], ['a@example.con', 'typo'], ['a@example', 'malformed'], ['a b@example.com', 'malformed']]) {
        assert.deepEqual(await create(ctx, actor, email), { ok: false, reason });
      }
      const made = await create(ctx, actor, 'Joy.Ade@Example.com');
      assert.equal(made.ok, true);
      const { rows } = await ctx.admin.query("select payload from public.audit_log where action = 'staff.invite' and record_id = $1", [made.id]);
      assert.deepEqual(rows[0].payload, { email: 'j***@example.com', role: 'admin_support' });
    },
  },
  {
    name: 'the link gives the role once, to the invited confirmed email and nobody else',
    async run(ctx) {
      await clear(ctx);
      const actor = await boss(ctx);
      const email = address();
      const hash = token();
      assert.equal((await create(ctx, actor, email, hash)).ok, true);
      const stranger = await person(ctx, address());
      assert.equal(await accept(ctx, stranger, hash), false, 'another email');
      const invited = await person(ctx, email, false);
      assert.equal(await accept(ctx, invited, hash), false, 'not confirmed yet');
      await ctx.admin.query('update auth.users set email = upper(email), email_confirmed_at = now() where id = $1', [invited]);
      assert.equal(await accept(ctx, invited, hash), true, 'case does not matter');
      assert.deepEqual(await roles(ctx, invited), [{ role: 'admin_support', status: 'active' }]);
      assert.equal(await accept(ctx, invited, hash), false, 'second use');
      assert.equal(await peek(ctx, hash), null);
      assert.deepEqual(await roles(ctx, stranger), []);
    },
  },
  {
    name: 'the link expires after the set hours, revoke works at once, and resend replaces it',
    async run(ctx) {
      await clear(ctx);
      const actor = await boss(ctx);
      const email = address();
      const invited = await person(ctx, email);
      const first = token();
      const made = await create(ctx, actor, email, first);
      assert.equal(made.hours, 48);
      const { rows } = await ctx.admin.query("select round(extract(epoch from expires_at - now()) / 3600) h from public.admin_invitations where id = $1", [made.id]);
      assert.equal(Number(rows[0].h), 48);

      await ctx.admin.query("update public.admin_invitations set expires_at = now() - interval '1 second' where id = $1", [made.id]);
      assert.equal(await peek(ctx, first), null);
      assert.equal(await accept(ctx, invited, first), false);

      const second = token();
      assert.equal((await service(ctx, 'select public.staff_invitation_resend($1, $2, $3) r', [actor, made.id, second])).ok, true);
      const third = token();
      assert.equal((await service(ctx, 'select public.staff_invitation_resend($1, $2, $3) r', [actor, made.id, third])).ok, true);
      assert.equal(await peek(ctx, second), null, 'the replaced link');
      assert.ok(await peek(ctx, third));

      assert.equal((await service(ctx, 'select public.staff_invitation_revoke($1, $2) r', [actor, made.id])).ok, true);
      assert.equal(await peek(ctx, third), null);
      assert.equal(await accept(ctx, invited, third), false);
      assert.deepEqual(await roles(ctx, invited), []);
    },
  },
  {
    name: 'one open invitation per email, ten open at most, three an hour for each inviter',
    async run(ctx) {
      await clear(ctx);
      const actor = await boss(ctx);
      const email = address();
      assert.equal((await create(ctx, actor, email)).ok, true);
      assert.equal((await create(ctx, actor, email.toUpperCase())).reason, 'already_open');
      assert.equal((await create(ctx, actor, address())).ok, true);
      assert.equal((await create(ctx, actor, address())).ok, true);
      assert.equal((await create(ctx, actor, address())).reason, 'rate_limited');
      for (let i = 0; i < 7; i += 1) assert.equal((await create(ctx, await boss(ctx), address())).ok, true);
      assert.equal((await create(ctx, await boss(ctx), address())).reason, 'too_many_open');
    },
  },
  {
    name: 'an older invitation with a bad address is marked invalid; 331 and 332 roll back and apply again',
    async run(ctx) {
      await clear(ctx);
      await ctx.admin.query("insert into public.admin_invitations (email, role) values ('old@example.con', 'admin_super'), ('old@example.com.', 'admin_support'), ('good@example.com', 'admin_support')");
      await ctx.admin.query(sql('1_staff_invitations'));
      const { rows } = await ctx.admin.query('select email, status from public.admin_invitations order by email');
      assert.deepEqual(rows, [
        { email: 'good@example.com', status: 'pending' },
        { email: 'old@example.com.', status: 'invalid' },
        { email: 'old@example.con', status: 'invalid' },
      ]);
      await ctx.admin.query(sql('2_staff_management', 'rollbacks'));
      await ctx.admin.query(sql('1_staff_invitations', 'rollbacks'));
      await ctx.admin.query(sql('1_staff_invitations'));
      await ctx.admin.query(sql('2_staff_management'));
    },
  },
];
