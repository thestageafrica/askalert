'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  pickPrimaryAdminRole,
  type AdminUiRole,
} from '@askalert/db';
import type { AccountRole } from '@askalert/db';
import { adminRpc } from './admin-rpc';
import { adminBrowserClient } from './supabase-browser';
import {
  ADMIN_IDLE_MS,
  adminDeviceId,
  isAdminIdle,
  touchAdminActivity,
} from './admin-session';

type AdminUser = {
  id: string;
  email?: string | null;
};

type MfaFactor = {
  id: string;
  friendlyName?: string;
};

type MfaEnrollState = {
  factorId: string;
  qrCode: string;
  secret: string;
};

type AdminAuthContextValue = {
  ready: boolean;
  user: AdminUser | null;
  role: AdminUiRole | null;
  supabaseConfigured: boolean;
  /** False until the second step was looked at for this sign-in. */
  mfaChecked: boolean;
  mfaRequired: boolean;
  mfaVerified: boolean;
  pendingMfaFactorId: string | null;
  enrollState: MfaEnrollState | null;
  signInWithPassword: (email: string, password: string, captchaToken?: string) => Promise<{ error: string | null }>;
  startMfaEnroll: () => Promise<{ error: string | null }>;
  verifyMfaEnroll: (code: string) => Promise<{ error: string | null }>;
  verifyMfaChallenge: (code: string) => Promise<{ error: string | null }>;
  verifyRecoveryCode: (code: string) => Promise<{ error: string | null }>;
  /** A password alone is not enough to set up an authenticator: an emailed code comes first. */
  emailCodeNeeded: boolean;
  sendEmailCode: () => Promise<{ error: string | null }>;
  verifyEmailCode: (code: string) => Promise<{ error: string | null }>;
  /** Shown once, after setup, until the person says they saved them. */
  recoveryCodes: string[] | null;
  clearRecoveryCodes: () => void;
  refreshRoles: () => Promise<AdminUiRole | null>;
  signOut: (everywhere?: boolean) => Promise<void>;
};

type SecurityReply = {
  ok?: boolean;
  code?: string;
  reset?: boolean;
  second_step_ok?: boolean;
  need?: string | null;
  session?: { access_token: string; refresh_token: string };
  recovery_codes?: string[];
  devices?: unknown;
};

export async function accountSecurity(client: NonNullable<ReturnType<typeof adminBrowserClient>>, body: Record<string, string>): Promise<SecurityReply> {
  const { data, error } = await client.functions.invoke('account-security', { body: { device: adminDeviceId(), ...body } });
  return error || !data ? { ok: false } : (data as SecurityReply);
}

const BLOCKED = 'We cannot sign you in right now. Ask another super admin, or write to support@askalert.com.';
type SignedIn = { user: AdminUser | null; error: string | null };
/** Through the sign-in function, which counts wrong tries and knows who is blocked. Straight to Supabase only when that function cannot be reached. */
async function passwordSignIn(client: NonNullable<ReturnType<typeof adminBrowserClient>>, email: string, password: string, captchaToken?: string): Promise<SignedIn> {
  const { data, error } = await client.functions.invoke('auth-sign-in', { body: { identifier: email, password, captcha_token: captchaToken ?? '', device: adminDeviceId() } });
  const reply = data as SecurityReply | null;
  if (error || !reply) {
    const direct = await client.auth.signInWithPassword({ email, password, options: { captchaToken } });
    return { user: direct.data.user, error: direct.error?.message ?? null };
  }
  if (!reply.ok || !reply.session) {
    return { user: null, error: reply.code === 'blocked' ? BLOCKED : reply.code === 'locked' ? 'Too many tries. Wait a while, then try again.' : reply.code === 'captcha_required' ? 'Complete the check, then try again.' : 'Email or password is not right.' };
  }
  const set = await client.auth.setSession(reply.session);
  return { user: set.data.user, error: set.error?.message ?? null };
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  // Use the module-level singleton so there is only one GoTrueClient instance.
  const client = adminBrowserClient();
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<AdminUser | null>(null);
  const [role, setRole] = useState<AdminUiRole | null>(null);
  const [mfaChecked, setMfaChecked] = useState(false);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaVerified, setMfaVerified] = useState(false);
  const [pendingMfaFactorId, setPendingMfaFactorId] = useState<string | null>(null);
  const [enrollState, setEnrollState] = useState<MfaEnrollState | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [emailCodeNeeded, setEmailCodeNeeded] = useState(false);
  const idleTimer = useRef<number | null>(null);

  const clearIdleTimer = () => {
    if (idleTimer.current != null) {
      window.clearInterval(idleTimer.current);
      idleTimer.current = null;
    }
  };

  const refreshRoles = useCallback(async (): Promise<AdminUiRole | null> => {
    if (!client) {
      setRole(null);
      return null;
    }
    const { data, error } = await adminRpc<Array<{ role: string; status: string }>>(
      client,
      'admin_list_my_roles',
    );
    if (error || !data) {
      // Fallback: direct table read if RPC not migrated yet.
      const { data: rows } = await client
        .from('user_roles')
        .select('role, status')
        .eq('user_id', (await client.auth.getUser()).data.user?.id ?? '');
      const picked = pickPrimaryAdminRole(
        (rows ?? []).map((row) => ({
          role: row.role as AccountRole,
          status: row.status as string,
        })),
      );
      setRole(picked);
      return picked;
    }
    const picked = pickPrimaryAdminRole(
      data.map((row) => ({
        role: row.role as AccountRole,
        status: row.status,
      })),
    );
    setRole(picked);
    return picked;
  }, [client]);

  const checkMfa = useCallback(async () => {
    if (!client) {
      setMfaRequired(false);
      setMfaVerified(true);
      return;
    }
    const { data, error } = await client.auth.mfa.listFactors();
    if (error) {
      // Two-factor is required for staff: if it cannot be checked, nobody gets in.
      setMfaRequired(true);
      setMfaVerified(false);
      setPendingMfaFactorId(null);
      return;
    }
    const verified = data.totp.filter((factor) => factor.status === 'verified');
    const { data: aal } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
    // Below the authenticator level, the server says what is owed.
    const status = aal?.currentLevel === 'aal2' ? null : await accountSecurity(client, { action: 'status' });
    setEmailCodeNeeded(status?.need === 'code');
    if (verified.length === 0 || status?.need === 'code') {
      setMfaRequired(true);
      setMfaVerified(false);
      setPendingMfaFactorId(null);
      return;
    }
    setMfaRequired(true);
    setPendingMfaFactorId(verified[0]!.id);
    let ok = status === null;
    if (status) {
      // A recovery code may already have let this session through, or a reset may be due.
      if (status.reset) {
        await client.auth.refreshSession();
        setMfaVerified(false);
        setPendingMfaFactorId(null);
        return;
      }
      ok = status.ok === true && status.second_step_ok === true;
    }
    setMfaVerified(Boolean(ok));
  }, [client]);
  const evaluateMfa = useCallback(async () => {
    await checkMfa();
    setMfaChecked(true);
  }, [checkMfa]);

  const signOut = useCallback(
    async (everywhere = false) => {
      clearIdleTimer();
      setUser(null);
      setRole(null);
      setMfaChecked(false);
      setMfaVerified(false);
      setMfaRequired(false);
      setPendingMfaFactorId(null);
      setEnrollState(null);
      if (!client) {
        return;
      }
      await client.auth.signOut({
        scope: everywhere ? 'global' : 'local',
      });
    },
    [client],
  );

  const bootSession = useCallback(async () => {
    if (!client) {
      setReady(true);
      return;
    }
    const { data } = await client.auth.getSession();
    const nextUser = data.session?.user;
    if (!nextUser) {
      setUser(null);
      setRole(null);
      setReady(true);
      return;
    }
    setUser({ id: nextUser.id, email: nextUser.email });
    touchAdminActivity();
    await refreshRoles();
    await evaluateMfa();
    setReady(true);
  }, [client, evaluateMfa, refreshRoles]);

  useEffect(() => {
    void bootSession();
    if (!client) {
      return;
    }
    const { data: sub } = client.auth.onAuthStateChange((_event, session) => {
      const nextUser = session?.user;
      if (!nextUser) {
        setUser(null);
        setRole(null);
        setMfaChecked(false);
        setMfaVerified(false);
        return;
      }
      setUser({ id: nextUser.id, email: nextUser.email });
      touchAdminActivity();
      void refreshRoles();
      void evaluateMfa();
    });
    return () => sub.subscription.unsubscribe();
  }, [bootSession, client, evaluateMfa, refreshRoles]);

  useEffect(() => {
    if (!user || !mfaVerified) {
      clearIdleTimer();
      return;
    }
    touchAdminActivity();
    const onActivity = () => touchAdminActivity();
    window.addEventListener('pointerdown', onActivity);
    window.addEventListener('keydown', onActivity);
    idleTimer.current = window.setInterval(() => {
      if (isAdminIdle()) {
        void signOut(false).then(() => {
          window.location.href = '/sign-in/?idle=1';
        });
      }
    }, 30_000);
    return () => {
      window.removeEventListener('pointerdown', onActivity);
      window.removeEventListener('keydown', onActivity);
      clearIdleTimer();
    };
  }, [mfaVerified, signOut, user]);

  // Silence unused constant warning in builds that tree-shake interval only.
  void ADMIN_IDLE_MS;

  const signInWithPassword = useCallback(
    async (email: string, password: string, captchaToken?: string) => {
      if (!client) {
        return { error: 'Supabase is not configured for admin yet.' };
      }
      try {
        setMfaChecked(false);
        const signed = await passwordSignIn(client, email.trim(), password, captchaToken);
        if (signed.error || !signed.user) {
          return { error: signed.error ?? 'Sign in failed.' };
        }
        setUser({ id: signed.user.id, email: signed.user.email });
        touchAdminActivity();
        const nextRole = await refreshRoles();
        if (!nextRole) {
          const status = await accountSecurity(client, { action: 'status' });
          if (status.code !== 'blocked') await adminRpc(client, 'security_admin_refused');
          // This browser only: a non-admin who tried the admin site keeps their other devices signed in.
          await client.auth.signOut({ scope: 'local' });
          setUser(null);
          return {
            error: status.code === 'blocked' ? BLOCKED :
              'This account is not an AskAlert admin. Ask a super admin to invite you, then try again.',
          };
        }
        await evaluateMfa();
        return { error: null };
      } catch (caught) {
        const message =
          caught instanceof Error ? caught.message : 'Sign in failed unexpectedly.';
        return { error: message };
      }
    },
    [client, evaluateMfa, refreshRoles],
  );

  const startMfaEnroll = useCallback(async () => {
    if (!client) {
      return { error: 'Supabase is not configured.' };
    }
    const { data, error } = await client.auth.mfa.enroll({
      factorType: 'totp',
      friendlyName: 'AskAlert Admin',
    });
    if (error || !data) {
      return { error: error?.message ?? 'Could not start authenticator setup.' };
    }
    setEnrollState({
      factorId: data.id,
      qrCode: data.totp.qr_code,
      secret: data.totp.secret,
    });
    return { error: null };
  }, [client]);

  // The server checks the code (it counts wrong tries) and hands back the stronger session.
  const sendCode = useCallback(
    async (action: 'mfa_verify' | 'recovery_verify', code: string) => {
      if (!client) {
        return { error: 'Supabase is not configured.' };
      }
      const reply = await accountSecurity(client, { action, code: code.trim() });
      if (!reply.ok) {
        return { error: reply.code === 'locked' ? 'Too many tries. Wait a while, then try again.' : 'That code is not right.' };
      }
      if (reply.session) await client.auth.setSession(reply.session);
      if (reply.recovery_codes) setRecoveryCodes(reply.recovery_codes);
      setEnrollState(null);
      setMfaVerified(true);
      touchAdminActivity();
      return { error: null };
    },
    [client],
  );

  const verifyMfaEnroll = useCallback((code: string) => sendCode('mfa_verify', code), [sendCode]);
  const verifyMfaChallenge = useCallback((code: string) => sendCode('mfa_verify', code), [sendCode]);
  const verifyRecoveryCode = useCallback((code: string) => sendCode('recovery_verify', code), [sendCode]);
  const clearRecoveryCodes = useCallback(() => setRecoveryCodes(null), []);

  const sendEmailCode = useCallback(async () => {
    if (!client) return { error: 'Supabase is not configured.' };
    const reply = await accountSecurity(client, { action: 'code_send' });
    if (reply.ok) return { error: null };
    return { error: reply.code === 'too_many_sends' ? 'You have had three codes. Wait 10 minutes.' : 'The code could not be sent.' };
  }, [client]);

  const verifyEmailCode = useCallback(
    async (code: string) => {
      if (!client) return { error: 'Supabase is not configured.' };
      const reply = await accountSecurity(client, { action: 'code_verify', code: code.trim() });
      if (!reply.ok) return { error: reply.code === 'locked' ? 'Too many tries. Wait a while, then try again.' : 'That code is not right.' };
      await evaluateMfa();
      return { error: null };
    },
    [client, evaluateMfa],
  );

  const value = useMemo<AdminAuthContextValue>(
    () => ({
      ready,
      user,
      role,
      supabaseConfigured: Boolean(client),
      mfaChecked,
      mfaRequired,
      mfaVerified,
      pendingMfaFactorId,
      enrollState,
      signInWithPassword,
      startMfaEnroll,
      verifyMfaEnroll,
      verifyMfaChallenge,
      verifyRecoveryCode,
      emailCodeNeeded,
      sendEmailCode,
      verifyEmailCode,
      recoveryCodes,
      clearRecoveryCodes,
      refreshRoles,
      signOut,
    }),
    [
      client,
      enrollState,
      mfaChecked,
      mfaRequired,
      mfaVerified,
      pendingMfaFactorId,
      ready,
      refreshRoles,
      role,
      signInWithPassword,
      signOut,
      startMfaEnroll,
      user,
      verifyMfaChallenge,
      verifyMfaEnroll,
      verifyRecoveryCode,
      emailCodeNeeded,
      sendEmailCode,
      verifyEmailCode,
      recoveryCodes,
      clearRecoveryCodes,
    ],
  );

  return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>;
}

export function useAdminAuth() {
  const ctx = useContext(AdminAuthContext);
  if (!ctx) {
    throw new Error('useAdminAuth must be used within AdminAuthProvider');
  }
  return ctx;
}

export type { MfaEnrollState, MfaFactor };
