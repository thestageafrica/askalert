'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAdminStore } from '../lib/admin-store';
import { readRetiredSecrets, type RetiredSecret } from '../lib/retired-secrets';
import { adminBrowserClient } from '../lib/supabase-browser';
import { Notice } from './admin-ui';

export function RetiredSecretsText({ secrets }: { secrets: RetiredSecret[] }) {
  if (secrets.length === 0) return null;
  return (
    <Notice>
      <p className="font-semibold">{secrets.length === 1 ? 'A secret is' : 'Some secrets are'} still set but nothing reads {secrets.length === 1 ? 'it' : 'them'} any more.</p>
      <ul className="mt-1 list-disc pl-5 text-sm">
        {secrets.map((s) => <li key={s.name}><code>{s.name}</code> is now the setting &ldquo;{s.setting}&rdquo;</li>)}
      </ul>
      <p className="mt-1 text-sm">
        Check the value in <Link href="/usage-costs/" className="underline">Usage costs and limits</Link>, then remove the secret in Supabase. This message goes within a few minutes.
      </p>
    </Notice>
  );
}

/** Shown to a super admin on every page until the old secrets are removed. */
export function RetiredSecretsNotice() {
  const { role } = useAdminStore();
  const [secrets, setSecrets] = useState<RetiredSecret[]>([]);
  useEffect(() => {
    const client = adminBrowserClient();
    if (role !== 'super_admin' || !client) return;
    let live = true;
    void client.from('ops_retired_secrets' as never).select('name').then(({ data }: { data: unknown }) => {
      if (live) setSecrets(readRetiredSecrets(data));
    });
    return () => {
      live = false;
    };
  }, [role]);
  return <RetiredSecretsText secrets={secrets} />;
}
