/**
 * Staff invitations and staff changes. No platform imports, so the rules can be tested; admin-staff/index.ts
 * supplies the calls. The database decides limits and who is a super admin; this decides what else is asked.
 */

export type StaffRole = 'admin_super' | 'admin_operations' | 'admin_finance' | 'admin_support' | 'admin_readonly' | 'admin_content_writer';
const ROLES: readonly string[] = ['admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly', 'admin_content_writer'];

export type EmailProblem = 'malformed' | 'trailing_dot' | 'typo';

/** The same rule as staff_email_problem in the database. */
export function emailProblem(raw: string): EmailProblem | null {
  const value = raw.trim().toLowerCase();
  if (value.endsWith('.')) return 'trailing_dot';
  if (value.length > 254 || !/^[a-z0-9_%+'-]+(\.[a-z0-9_%+'-]+)*@([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(value)) return 'malformed';
  return /\.(con|cmo|ocm|comm|coom|conm|comn|vom|xom|cim|cpm)$/.test(value) ? 'typo' : null;
}

export const newLinkToken = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** The token sits after #, so no server or access log ever receives it. */
export const inviteLink = (origin: string, token: string): string => `${origin}/accept-invite/#token=${token}`;

export type DbReply = { ok: boolean; reason?: string; id?: string; email?: string; hours?: number };
export type Proof = { password: string; code: string };
export type Session = { access_token: string; refresh_token: string };
export type StaffReply = { ok: boolean; code?: string; sent?: boolean; session?: Session };

export type StaffDeps = {
  /** The password again and a current authenticator code from the person acting. */
  freshCheck: (proof: Proof) => Promise<{ ok: boolean; code?: string; session?: Session }>;
  newToken: () => string;
  hash: (token: string) => Promise<string>;
  create: (email: string, role: StaffRole, note: string, tokenHash: string) => Promise<DbReply>;
  resend: (id: string, tokenHash: string) => Promise<DbReply>;
  roleOfInvitation: (id: string) => Promise<StaffRole | null>;
  /** Makes the sign-in account when there is none. It has no password until the link is used. */
  ensureAccount: (email: string) => Promise<boolean>;
  mail: (email: string, link: string, hours: number) => Promise<boolean>;
  origin: string;
};

/** Anything that makes a super admin is asked for again, whoever is already signed in. */
async function proven(deps: Pick<StaffDeps, 'freshCheck'>, role: StaffRole, proof: Proof): Promise<StaffReply> {
  if (role !== 'admin_super') return { ok: true };
  if (!proof.password || !/^\d{6}$/.test(proof.code)) return { ok: false, code: 'proof_needed' };
  const checked = await deps.freshCheck(proof);
  return { ok: checked.ok, code: checked.code, session: checked.session };
}

async function send(deps: StaffDeps, row: DbReply, token: string, session?: Session): Promise<StaffReply> {
  if (!row.ok) return { ok: false, code: row.reason ?? 'failed', session };
  const email = row.email!;
  const sent = (await deps.ensureAccount(email)) && (await deps.mail(email, inviteLink(deps.origin, token), row.hours ?? 48));
  return { ok: true, sent, session };
}

export async function invite(deps: StaffDeps, input: { email: string; role: string; note: string } & Proof): Promise<StaffReply> {
  const email = input.email.trim().toLowerCase();
  const problem = emailProblem(email);
  if (problem) return { ok: false, code: problem };
  if (!ROLES.includes(input.role)) return { ok: false, code: 'bad_role' };
  const role = input.role as StaffRole;
  const checked = await proven(deps, role, input);
  if (!checked.ok) return checked;
  const token = deps.newToken();
  return send(deps, await deps.create(email, role, input.note, await deps.hash(token)), token, checked.session);
}

export async function resend(deps: StaffDeps, input: { id: string } & Proof): Promise<StaffReply> {
  const role = await deps.roleOfInvitation(input.id);
  if (!role) return { ok: false, code: 'not_open' };
  const checked = await proven(deps, role, input);
  if (!checked.ok) return checked;
  const token = deps.newToken();
  return send(deps, await deps.resend(input.id, await deps.hash(token)), token, checked.session);
}

export async function setRole(
  deps: Pick<StaffDeps, 'freshCheck'> & { apply: (userId: string, role: StaffRole) => Promise<DbReply> },
  input: { userId: string; role: string } & Proof,
): Promise<StaffReply> {
  if (!ROLES.includes(input.role)) return { ok: false, code: 'bad_role' };
  const role = input.role as StaffRole;
  const checked = await proven(deps, role, input);
  if (!checked.ok) return checked;
  const row = await deps.apply(input.userId, role);
  return { ok: row.ok, code: row.reason, session: checked.session };
}

export type Peek = { email: string; user_id: string; existing: boolean } | null;

export type AcceptDeps = {
  hash: (token: string) => Promise<string>;
  throttle: (tokenHash: string) => Promise<boolean>;
  clearThrottle: (tokenHash: string) => Promise<void>;
  peek: (tokenHash: string) => Promise<Peek>;
  claim: (tokenHash: string) => Promise<void>;
  passwordProblem: (password: string, email: string) => string | null;
  setPassword: (userId: string, password: string) => Promise<boolean>;
  signIn: (email: string, password: string) => Promise<(Session & { userId: string }) | null>;
  grant: (userId: string, tokenHash: string) => Promise<boolean>;
};

const TOKEN = /^[0-9a-f]{64}$/;
const NOT_OPEN = { ok: false, code: 'not_open' } as const;

/** What the set-password screen needs: whose address it is, and whether to ask for an existing password. */
export async function openLink(deps: AcceptDeps, token: string): Promise<{ ok: boolean; code?: string; email?: string; existing?: boolean }> {
  if (!TOKEN.test(token)) return NOT_OPEN;
  const found = await deps.peek(await deps.hash(token));
  return found ? { ok: true, email: found.email, existing: found.existing } : NOT_OPEN;
}

export async function acceptLink(deps: AcceptDeps, token: string, password: string): Promise<StaffReply> {
  if (!TOKEN.test(token)) return NOT_OPEN;
  const tokenHash = await deps.hash(token);
  const found = await deps.peek(tokenHash);
  if (!found) return NOT_OPEN;
  if (!(await deps.throttle(tokenHash))) return { ok: false, code: 'locked' };
  if (!found.existing) {
    const problem = deps.passwordProblem(password, found.email);
    if (problem) return { ok: false, code: problem };
    await deps.claim(tokenHash);
    if (!(await deps.setPassword(found.user_id, password))) return { ok: false, code: 'failed' };
  }
  // An account that already has a password keeps it: the link alone must not replace it.
  const session = await deps.signIn(found.email, password);
  if (!session) return { ok: false, code: found.existing ? 'wrong_password' : 'failed' };
  if (!(await deps.grant(session.userId, tokenHash))) return NOT_OPEN;
  await deps.clearThrottle(tokenHash);
  return { ok: true, session: { access_token: session.access_token, refresh_token: session.refresh_token } };
}
