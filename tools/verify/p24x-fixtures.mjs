/** Shared helpers for the security lockdown scenarios 240 to 246 (not a scenario itself). */
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

export const lists = JSON.parse(readFileSync(new URL('./security/lockdown-functions.json', import.meta.url), 'utf8'));

const allowLines = readFileSync(new URL('./security/anon-functions.allow', import.meta.url), 'utf8')
  .split(/\r?\n/)
  .filter((line) => line.trim() && !line.startsWith('#'))
  .map((line) => {
    const [name, ...why] = line.split(' - ');
    return [name.trim(), why.join(' - ').trim()];
  });
export const anonAllowed = new Map(allowLines.filter(([name]) => !name.startsWith('table:')));
export const anonTables = new Map(
  allowLines.filter(([name]) => name.startsWith('table:')).map(([name, why]) => [name.slice(6), why]),
);

export const svc = (as, sql, params = []) => as({ role: 'service_role' }, (c) => c.query(sql, params));
export const asUser = (as, sub, sql, params = []) => as({ role: 'authenticated', sub }, (c) => c.query(sql, params));
export const asAnon = (as, sql, params = []) => as({ role: 'anon' }, (c) => c.query(sql, params));

export async function newUser(admin) {
  const id = randomUUID();
  await admin.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@p24x.test`]);
  await admin.query("insert into public.profiles (id, display_name) values ($1, 'P24x') on conflict (id) do nothing", [id]);
  return id;
}

export async function staffUser(admin, role = 'admin_super') {
  const id = await newUser(admin);
  await admin.query("insert into public.user_roles (user_id, role, status) values ($1, $2, 'active')", [id, role]);
  return id;
}

const UNDO = Symbol('undo');
/** Runs one statement as a role and always rolls back. Returns null when it ran, or the error. */
export async function attempt(as, who, sql, params = []) {
  try {
    await as(who, async (c) => {
      await c.query(sql, params);
      throw UNDO;
    });
  } catch (error) {
    return error === UNDO ? null : error;
  }
  return null;
}

export const signatures = async (admin, names) =>
  (
    await admin.query(
      `select p.proname as name, oidvectortypes(p.proargtypes) as args, p.proisstrict as strict, p.oid::regprocedure::text as sig
         from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any($1)
          and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`,
      [names],
    )
  ).rows;

const refused = (error, name) => Boolean(error) && error.code === '42501' && error.message.startsWith(`permission denied for function ${name}`);

/** Calls every listed function as anon and as a signed-in stranger. Returns the ones that were not refused. */
export async function notRefused({ admin, as }, names) {
  const stranger = await newUser(admin);
  const open = [];
  for (const { name, args, strict, sig } of await signatures(admin, names)) {
    if (strict) {
      // A strict function given only nulls is folded away before Postgres checks the privilege.
      const { rows } = await admin.query(`select has_function_privilege('anon', $1, 'execute') as a, has_function_privilege('authenticated', $1, 'execute') as s`, [sig]);
      if (rows[0].a && !anonAllowed.has(name)) open.push(`anon ${name}`);
      if (rows[0].s && !lists.signedIn.includes(name)) open.push(`signed-in ${name}`);
      continue;
    }
    const sql = `select public."${name}"(${args ? args.split(', ').map((t) => `null::${t}`).join(', ') : ''})`;
    if (!anonAllowed.has(name) && !refused(await attempt(as, { role: 'anon' }, sql), name)) open.push(`anon ${name}`);
    if (!lists.signedIn.includes(name) && !refused(await attempt(as, { role: 'authenticated', sub: stranger }, sql), name)) open.push(`signed-in ${name}`);
  }
  return open;
}

/** The roles that a legitimate caller uses still hold EXECUTE. Returns what is missing. */
export async function lostGrants(admin, names) {
  const { rows } = await admin.query(
    `select p.proname as name, has_function_privilege('service_role', p.oid, 'execute') as service,
            has_function_privilege('authenticated', p.oid, 'execute') as signed_in,
            has_function_privilege('anon', p.oid, 'execute') as anon
       from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any($1)
        and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`,
    [names],
  );
  const lost = [];
  for (const r of rows) {
    if (lists.signedIn.includes(r.name) && !r.signed_in) lost.push(`signed-in ${r.name}`);
    if (anonAllowed.has(r.name) && !r.anon) lost.push(`anon ${r.name}`);
  }
  return lost;
}

export const sweep = (group, label) => [
  {
    name: `${label}: anon and a signed-in stranger are refused (${lists[group].length} functions)`,
    async run(ctx) {
      const open = await notRefused(ctx, lists[group]);
      if (open.length) throw new Error(`${open.length} still callable: ${open.slice(0, 8).join(', ')}`);
    },
  },
  {
    name: `${label}: the callers that need these functions keep them`,
    async run({ admin }) {
      const lost = await lostGrants(admin, lists[group]);
      if (lost.length) throw new Error(`lost: ${lost.join(', ')}`);
    },
  },
];
