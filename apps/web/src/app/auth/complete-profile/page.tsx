'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { AuthShell } from '../../../components/auth/auth-shell';
import { WhatsAppVerifyCard } from '../../../components/auth/whatsapp-verify-card';
import { useAuth } from '../../../lib/auth/auth-provider';
import { phoneHintError } from '../../../lib/auth/phone';
import { callbackNextPath, withNext } from '../../../lib/auth/safe-next';

/** Where the person was going before we asked for a number (a path inside this app, else the buyer home). */
const returnTo = () => callbackNextPath(new URLSearchParams(window.location.search).get('next'));

export default function CompleteProfilePage() {
  const { ready, user, profile, completePhone, refreshAccount, supabaseConfigured } = useAuth();
  const router = useRouter();
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [savedForVerify, setSavedForVerify] = useState(false);

  useEffect(() => {
    if (!ready) {
      return;
    }
    if (!supabaseConfigured || !user) {
      router.replace(withNext('/auth/sign-in/', returnTo()));
      return;
    }
    if (profile?.phoneE164 && profile.phoneVerifiedAt) {
      router.replace(returnTo());
    }
  }, [profile?.phoneE164, profile?.phoneVerifiedAt, ready, router, supabaseConfigured, user]);

  if (!ready || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-navy-950 text-sm text-surface/80">
        Loading…
      </div>
    );
  }

  return (
    <AuthShell
      title="Add your WhatsApp number"
      subtitle="Verify your WhatsApp number so you can book services and receive alerts."
    >
      {savedForVerify || (profile?.phoneE164 && !profile.phoneVerifiedAt) ? (
        <div className="space-y-4">
          <WhatsAppVerifyCard
            initialPhone={profile?.phoneE164 ?? phone}
            onVerified={() => {
              void refreshAccount().then(() => {
                router.replace(returnTo());
              });
            }}
          />
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 w-full"
            onClick={() => router.replace(returnTo())}
          >
            Continue setup for now (verify later)
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <Input
            label="WhatsApp number"
            type="tel"
            autoComplete="tel"
            placeholder="0803 123 4567"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
          />
          {error ? (
            <p className="rounded-2xl border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
              {error}
            </p>
          ) : null}
          <Button
            className="min-h-11 w-full"
            loading={loading}
            loadingText="Saving…"
            onClick={() => {
              const hint = phoneHintError(phone);
              if (hint) {
                setError(hint);
                return;
              }
              setLoading(true);
              setError(null);
              void completePhone(phone).then((result) => {
                setLoading(false);
                if (result.error) {
                  setError(result.error);
                  return;
                }
                setSavedForVerify(true);
              });
            }}
          >
            Save and verify on WhatsApp
          </Button>
        </div>
      )}
    </AuthShell>
  );
}
