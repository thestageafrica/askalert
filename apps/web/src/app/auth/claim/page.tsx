'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { AuthShell } from '../../../components/auth/auth-shell';
import { useAuth } from '../../../lib/auth/auth-provider';
import { PHONE_TAKEN_MESSAGE, callPhoneRpc } from '../../../lib/auth/phone';
import { authClient } from '../../../lib/auth/supabase-auth';

type ClaimInspection = {
  valid?: boolean;
  status?: 'valid' | 'expired' | 'used' | 'not_found' | 'phone_taken';
  purpose?: 'buyer_claim' | 'vendor_onboarding';
  masked_phone?: string;
  vendor_draft?: {
    category_slug?: string | null;
    state_slug?: string | null;
    area_slug?: string | null;
    business_name?: string | null;
  } | null;
};

type ClaimRedeemResult = {
  ok?: boolean;
  error?: 'not_found' | 'used' | 'expired' | 'already_verified_elsewhere';
  purpose?: 'buyer_claim' | 'vendor_onboarding';
  merged_requests?: number;
  vendor_draft?: {
    category_slug?: string | null;
    state_slug?: string | null;
    area_slug?: string | null;
    business_name?: string | null;
  } | null;
};

export default function ClaimWhatsAppPage() {
  const router = useRouter();
  const { user, ready, refreshAccount } = useAuth();
  const authLoading = !ready;
  const [token, setToken] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [info, setInfo] = useState<ClaimInspection | null>(null);
  const [redeeming, setRedeeming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('token')?.trim() ?? '';
    setToken(raw);
    if (!raw) {
      setInfo({ valid: false, status: 'not_found' });
      setLoading(false);
      return;
    }
    const client = authClient();
    if (!client) {
      setInfo({ valid: false, status: 'not_found' });
      setLoading(false);
      return;
    }
    void callPhoneRpc<ClaimInspection>(client, 'inspect_whatsapp_claim_token', {
      p_token: raw,
    }).then(({ data, error: rpcErr }) => {
      setLoading(false);
      if (rpcErr || !data) {
        setInfo({ valid: false, status: 'not_found' });
        return;
      }
      setInfo(data);
    });
  }, []);

  const redeem = useCallback(async () => {
    const client = authClient();
    if (!client || !token) return;
    setRedeeming(true);
    setError(null);

    const { data, error: rpcErr } = await callPhoneRpc<ClaimRedeemResult>(
      client,
      'redeem_whatsapp_claim_token',
      { p_token: token },
    );

    setRedeeming(false);
    if (rpcErr || !data) {
      setError('We could not link your WhatsApp number right now. Try again.');
      return;
    }

    if (!data.ok) {
      if (data.error === 'already_verified_elsewhere') {
        setError(PHONE_TAKEN_MESSAGE);
      } else if (data.error === 'expired') {
        setError('This link has expired. Message AskAlert on WhatsApp for a fresh link.');
      } else if (data.error === 'used') {
        setError('This link has already been used. Sign in to view your account.');
      } else {
        setError('We could not match this claim link.');
      }
      return;
    }

    await refreshAccount();

    if (data.purpose === 'vendor_onboarding') {
      setDoneMessage('Your WhatsApp number is verified and your vendor draft is ready.');
      router.replace('/vendor/onboarding/');
      return;
    }

    const merged = data.merged_requests ?? 0;
    setDoneMessage(
      merged > 0
        ? `Your WhatsApp number is verified and ${merged} request${merged === 1 ? '' : 's'} ${merged === 1 ? 'was' : 'were'} linked to your account.`
        : 'Your WhatsApp number is verified on AskAlert.',
    );
    router.replace('/app/');
  }, [refreshAccount, router, token]);

  const nextUrl = token ? `/auth/claim/?token=${encodeURIComponent(token)}` : '/auth/claim/';

  return (
    <AuthShell
      title="Link your WhatsApp number"
      subtitle="Finish setting up your AskAlert account with your verified WhatsApp chat."
    >
      {loading || authLoading ? (
        <p className="text-sm text-muted-foreground">Checking your WhatsApp link...</p>
      ) : null}

      {!loading && info?.status === 'expired' ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-foreground">
            This claim link has expired. Send a message to AskAlert on WhatsApp to get a fresh link.
          </div>
          <Link href="/auth/sign-in/" className="block">
            <Button className="min-h-11 w-full">Sign in to AskAlert</Button>
          </Link>
        </div>
      ) : null}

      {!loading && info?.status === 'used' ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-surface-subtle p-4 text-sm text-foreground">
            This link has already been used. Sign in to track your requests or continue onboarding.
          </div>
          <Link href="/auth/sign-in/" className="block">
            <Button className="min-h-11 w-full">Sign in to AskAlert</Button>
          </Link>
        </div>
      ) : null}

      {!loading && info?.status === 'phone_taken' ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-foreground">
            {PHONE_TAKEN_MESSAGE}
          </div>
          <Link href="/auth/sign-in/" className="block">
            <Button className="min-h-11 w-full">Sign in to your account</Button>
          </Link>
        </div>
      ) : null}

      {!loading && (!info || info.status === 'not_found') ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-surface-subtle p-4 text-sm text-foreground">
            We could not find this WhatsApp link. Check the link in your WhatsApp chat and try
            again.
          </div>
          <Link href="/auth/sign-in/" className="block">
            <Button className="min-h-11 w-full">Go to sign in</Button>
          </Link>
        </div>
      ) : null}

      {!loading && info?.status === 'valid' ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-foreground">
            <p className="font-semibold">WhatsApp number confirmed</p>
            <p className="mt-1 text-muted-foreground">
              {info.masked_phone
                ? `${info.masked_phone} will be marked verified as soon as you sign in.`
                : 'Your WhatsApp number will be marked verified as soon as you sign in.'}
            </p>
            {info.vendor_draft?.business_name ? (
              <p className="mt-2 text-xs text-muted-foreground">
                Vendor draft: <span className="font-semibold text-foreground">{info.vendor_draft.business_name}</span>
              </p>
            ) : null}
          </div>

          {error ? (
            <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
              {error}
            </p>
          ) : null}

          {doneMessage ? (
            <p className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-foreground">
              {doneMessage}
            </p>
          ) : null}

          {user ? (
            <Button
              type="button"
              className="min-h-11 w-full"
              disabled={redeeming}
              onClick={() => void redeem()}
            >
              {redeeming
                ? 'Linking your WhatsApp number...'
                : info.purpose === 'vendor_onboarding'
                  ? 'Continue to vendor onboarding'
                  : 'Link WhatsApp number & open AskAlert'}
            </Button>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Sign up or sign in with email or Google to link your WhatsApp chat.
              </p>
              <Link href={`/auth/sign-up/?next=${encodeURIComponent(nextUrl)}`} className="block">
                <Button className="min-h-11 w-full">Create account</Button>
              </Link>
              <Link href={`/auth/sign-in/?next=${encodeURIComponent(nextUrl)}`} className="block">
                <Button variant="secondary" className="min-h-11 w-full">
                  I already have an account
                </Button>
              </Link>
            </div>
          )}
        </div>
      ) : null}
    </AuthShell>
  );
}
