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
import type { Session, User } from '@supabase/supabase-js';
import {
  buildConsentRows,
  type AppMode,
  type ConsentInput,
  type UserRoleRecord,
} from '@askalert/db';
import { Button } from '@askalert/ui';
import { detachPushSubscription, ensurePushRegistered, listenForPushResync } from '../app/push-client';
import { authClient, authRedirectTo } from './supabase-auth';
import { CROSS_TAB_MESSAGE, crossTabChange, type CrossTabChange } from './cross-tab';
import { PHONE_TAKEN_MESSAGE, phoneUniqueErrorMessage, toE164Phone } from './phone';

export type AccountProfile = {
  id: string;
  displayName: string;
  phoneE164: string | null;
  phoneVerifiedAt: string | null;
  avatarUrl: string | null;
  deletionRequestedAt: string | null;
};

type AuthContextValue = {
  ready: boolean;
  session: Session | null;
  user: User | null;
  profile: AccountProfile | null;
  roles: UserRoleRecord[];
  lastMode: AppMode;
  supabaseConfigured: boolean;
  refreshAccount: () => Promise<void>;
  signInWithPassword: (email: string, password: string) => Promise<{ error: string | null }>;
  signInWithMagicLink: (email: string, next?: string) => Promise<{ error: string | null }>;
  signInWithGoogle: (next?: string) => Promise<{ error: string | null }>;
  resendAuthEmail: (input: {
    email: string;
    kind: 'signup' | 'magiclink' | 'recovery';
  }) => Promise<{ error: string | null }>;
  signUp: (input: {
    email: string;
    password: string;
    displayName: string;
    phone: string;
    consents: ConsentInput[];
  }) => Promise<{ error: string | null }>;
  resetPassword: (email: string) => Promise<{ error: string | null }>;
  updatePassword: (password: string) => Promise<{ error: string | null }>;
  /** Save WhatsApp phone on the profile (used after Google signup). */
  completePhone: (phone: string) => Promise<{ error: string | null }>;
  signOut: (everywhere?: boolean) => Promise<void>;
  setLastMode: (mode: AppMode) => Promise<void>;
  requestDeletion: () => Promise<{ error: string | null }>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const client = authClient();
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const [roles, setRoles] = useState<UserRoleRecord[]>([]);
  const [lastMode, setLastModeState] = useState<AppMode>('buyer');
  // Another tab signed in as someone else, or signed out: this tab stops showing the old account and asks for a reload.
  const [crossTab, setCrossTab] = useState<CrossTabChange>(null);
  const userIdRef = useRef<string | null>(null);
  const localAuthRef = useRef(false);
  const runLocalAuth = useCallback(async <T,>(work: () => Promise<T>): Promise<T> => {
    localAuthRef.current = true;
    try {
      return await work();
    } finally {
      window.setTimeout(() => { localAuthRef.current = false; }, 1500);
    }
  }, []);

  const loadAccount = useCallback(
    async (userId: string) => {
      if (!client) {
        return;
      }
      const [profileRes, rolesRes, settingsRes] = await Promise.all([
        client.from('profiles').select('*').eq('id', userId).maybeSingle(),
        client.from('user_roles').select('role, status, verified_tier').eq('user_id', userId),
        client.from('user_settings').select('last_mode').eq('user_id', userId).maybeSingle(),
      ]);

      if (profileRes.data) {
        setProfile({
          id: profileRes.data.id,
          displayName: profileRes.data.display_name,
          phoneE164: profileRes.data.phone_e164,
          phoneVerifiedAt: profileRes.data.phone_verified_at,
          avatarUrl: profileRes.data.avatar_url,
          deletionRequestedAt: profileRes.data.deletion_requested_at,
        });
      } else {
        setProfile(null);
      }

      setRoles(
        (rolesRes.data ?? []).map((row) => ({
          role: row.role as UserRoleRecord['role'],
          status: row.status as UserRoleRecord['status'],
          verifiedTier: row.verified_tier,
        })),
      );

      if (settingsRes.data?.last_mode === 'vendor' || settingsRes.data?.last_mode === 'buyer') {
        setLastModeState(settingsRes.data.last_mode);
      }
    },
    [client],
  );

  const refreshAccount = useCallback(async () => {
    if (!client || !session?.user.id) {
      setProfile(null);
      setRoles([]);
      return;
    }
    await loadAccount(session.user.id);
  }, [client, loadAccount, session?.user.id]);

  useEffect(() => {
    if (!client) {
      setReady(true);
      return;
    }

    const auth = client;
    let mounted = true;

    async function boot() {
      // detectSessionInUrl exchanges ?code= once during client init.
      // Do not call exchangeCodeForSession here — that races the callback page
      // and burns the one-time PKCE code (signup / magic link / Google).
      if (!mounted) {
        return;
      }
      const { data } = await auth.auth.getSession();
      if (!mounted) {
        return;
      }
      userIdRef.current = data.session?.user.id ?? null;
      setSession(data.session);
      if (data.session?.user.id) {
        await loadAccount(data.session.user.id);
      }
      if (mounted) {
        setReady(true);
      }
    }

    void boot();

    const { data: sub } = auth.auth.onAuthStateChange((event, next) => {
      const change = crossTabChange({
        event,
        previousUserId: userIdRef.current,
        nextUserId: next?.user.id ?? null,
        localAction: localAuthRef.current,
      });
      if (change) {
        setCrossTab(change);
        return;
      }
      userIdRef.current = next?.user.id ?? null;
      setSession(next);
      if (event === 'PASSWORD_RECOVERY' && typeof window !== 'undefined') {
        const path = window.location.pathname;
        if (!path.includes('/auth/reset-password')) {
          window.location.replace('/auth/reset-password/');
          return;
        }
      }
      if (next?.user.id) {
        void loadAccount(next.user.id);
      } else {
        setProfile(null);
        setRoles([]);
      }
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [client, loadAccount]);

  // Keeps this device registered for push without ever prompting: on app start, after sign-in, and when the service worker
  // reports a changed subscription. Sign-out still removes this browser's row (detachPushSubscription); this restores it at the
  // next sign-in. Does nothing unless permission is already granted and the person's push switch is on.
  const signedInUserId = session?.user.id ?? null;
  useEffect(() => {
    if (!signedInUserId) return undefined;
    void ensurePushRegistered();
    return listenForPushResync(() => void ensurePushRegistered());
  }, [signedInUserId]);

  const value = useMemo<AuthContextValue>(() => {
    const fail = (error: string) => ({ error });

    return {
      ready,
      session,
      user: session?.user ?? null,
      profile,
      roles,
      lastMode,
      supabaseConfigured: Boolean(client),
      refreshAccount,
      async signInWithPassword(email, password) {
        if (!client) {
          return fail('Supabase is not configured yet.');
        }
        const { error } = await runLocalAuth(() => client.auth.signInWithPassword({ email, password }));
        return { error: error?.message ?? null };
      },
      async signInWithMagicLink(email, next) {
        if (!client) {
          return fail('Supabase is not configured yet.');
        }
        const callbackPath = next
          ? `/auth/callback/?next=${encodeURIComponent(next)}`
          : '/auth/callback/';
        const { error } = await client.auth.signInWithOtp({
          email,
          options: { emailRedirectTo: authRedirectTo(callbackPath) },
        });
        return { error: error?.message ?? null };
      },
      async signInWithGoogle(next) {
        if (!client) {
          return fail('Supabase is not configured yet.');
        }
        const callbackPath = next
          ? `/auth/callback/?next=${encodeURIComponent(next)}`
          : '/auth/callback/';
        const { data, error } = await client.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo: authRedirectTo(callbackPath),
            // Force a fresh account picker; helps when Google hangs on a stale session.
            queryParams: { prompt: 'select_account', access_type: 'online' },
            skipBrowserRedirect: true,
          },
        });
        if (error) {
          return { error: error.message };
        }
        if (!data.url) {
          return fail('Google sign-in did not return a redirect URL. Check the Google provider in Supabase.');
        }
        window.location.assign(data.url);
        return { error: null };
      },
      async resendAuthEmail(input: {
        email: string;
        kind: 'signup' | 'magiclink' | 'recovery';
      }) {
        if (!client) {
          return fail('Supabase is not configured yet.');
        }
        const email = input.email.trim();
        if (!email) {
          return fail('Enter your email first.');
        }
        if (input.kind === 'signup') {
          const { error } = await client.auth.resend({
            type: 'signup',
            email,
            options: { emailRedirectTo: authRedirectTo('/auth/callback/') },
          });
          return { error: error?.message ?? null };
        }
        if (input.kind === 'recovery') {
          const { error } = await client.auth.resetPasswordForEmail(email, {
            redirectTo: authRedirectTo('/auth/reset-password/'),
          });
          return { error: error?.message ?? null };
        }
        const { error } = await client.auth.signInWithOtp({
          email,
          options: { emailRedirectTo: authRedirectTo('/auth/callback/') },
        });
        return { error: error?.message ?? null };
      },
      async signUp({ email, password, displayName, phone, consents }) {
        if (!client) {
          return fail('Supabase is not configured yet.');
        }
        const phoneE164 = toE164Phone(phone);
        if (!phoneE164) {
          return fail('Enter a valid Nigerian phone number.');
        }
        const { data: phoneTaken, error: phoneCheckError } = await client.rpc('is_phone_taken', {
          p_phone: phoneE164,
          p_except_user_id: null,
        });
        if (phoneCheckError) {
          return fail(phoneCheckError.message);
        }
        if (phoneTaken) {
          return fail(PHONE_TAKEN_MESSAGE);
        }
        const { data, error } = await client.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: authRedirectTo('/auth/callback/'),
            data: {
              display_name: displayName,
              phone_e164: phoneE164,
            },
          },
        });
        if (error) {
          return { error: phoneUniqueErrorMessage(error.message) ?? error.message };
        }
        const userId = data.user?.id;
        // Profile row is created by handle_new_user from user_metadata (phone_e164).
        // Client upsert often has no session yet (email confirm on), so do not rely on it.
        // If a session exists (confirmations off), refresh phone/name on the profile.
        if (userId && data.session) {
          await client
            .from('profiles')
            .update({
              display_name: displayName,
              phone_e164: phoneE164,
            })
            .eq('id', userId);
          const rows = buildConsentRows(consents).map((row) => ({
            ...row,
            user_id: userId,
          }));
          await client.from('consents').upsert(rows, {
            onConflict: 'user_id,type,version',
          });
        }
        return { error: null };
      },
      async resetPassword(email) {
        if (!client) {
          return fail('Supabase is not configured yet.');
        }
        const { error } = await client.auth.resetPasswordForEmail(email, {
          redirectTo: authRedirectTo('/auth/reset-password/'),
        });
        return { error: error?.message ?? null };
      },
      async updatePassword(password) {
        if (!client) {
          return fail('Supabase is not configured yet.');
        }
        const { error } = await client.auth.updateUser({ password });
        return { error: error?.message ?? null };
      },
      async completePhone(phone) {
        if (!client) {
          return fail('Supabase is not configured yet.');
        }
        if (!session?.user.id) {
          return fail('Sign in first, then add your phone.');
        }
        const phoneE164 = toE164Phone(phone);
        if (!phoneE164) {
          return fail('Enter a valid Nigerian phone number.');
        }
        const { data: phoneTaken, error: phoneCheckError } = await client.rpc('is_phone_taken', {
          p_phone: phoneE164,
          p_except_user_id: session.user.id,
        });
        if (phoneCheckError) {
          return fail(phoneCheckError.message);
        }
        if (phoneTaken) {
          return fail(PHONE_TAKEN_MESSAGE);
        }
        const { error: profileError } = await client
          .from('profiles')
          .update({ phone_e164: phoneE164 })
          .eq('id', session.user.id);
        if (profileError) {
          return { error: phoneUniqueErrorMessage(profileError.message) ?? profileError.message };
        }
        await client.auth.updateUser({
          data: { phone_e164: phoneE164 },
        });
        await refreshAccount();
        return { error: null };
      },
      async signOut(everywhere = false) {
        if (!client) {
          return;
        }
        // Still signed in here, so the database knows whose subscription to remove.
        await detachPushSubscription();
        await runLocalAuth(() => client.auth.signOut({ scope: everywhere ? 'global' : 'local' }));
      },
      async setLastMode(mode) {
        setLastModeState(mode);
        if (!client || !session?.user.id) {
          return;
        }
        await client.from('user_settings').upsert({
          user_id: session.user.id,
          last_mode: mode,
        });
      },
      async requestDeletion() {
        if (!client) {
          return fail('Supabase is not configured yet.');
        }
        const { error } = await client.rpc('request_account_deletion', {
          retention_note:
            'Soft delete requested. We keep records needed for disputes and legal duties, then remove the rest.',
        });
        if (!error) {
          await refreshAccount();
        }
        return { error: error?.message ?? null };
      },
    };
  }, [client, lastMode, profile, ready, refreshAccount, roles, runLocalAuth, session]);

  return (
    <AuthContext.Provider value={value}>
      {crossTab ? (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-label="Session changed"
          className="fixed inset-0 z-[100] flex items-center justify-center bg-background p-6"
        >
          <div className="max-w-sm space-y-4 text-center">
            <p className="text-base text-foreground">{CROSS_TAB_MESSAGE[crossTab]}</p>
            <Button type="button" className="min-h-11" onClick={() => window.location.reload()}>
              Reload
            </Button>
          </div>
        </div>
      ) : (
        children
      )}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
