'use client';

import { useEffect, useState } from 'react';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { PERSON_ID_WORDS as W } from '@askalert/core';
import { cn } from '@askalert/ui';
import { useAuth } from '../../lib/auth/auth-provider';
import { authClient } from '../../lib/auth/supabase-auth';
import { CopyButton } from '../auth/copy-button';

const idsSchema = z.object({ user: z.string().nullable(), club: z.string().nullable() });
type Ids = z.infer<typeof idsSchema>;

// Kept in memory for this page load only, and only for the person it belongs to.
let kept: { userId: string; ids: Ids } | null = null;
async function loadMyIds(userId: string, kind: keyof Ids): Promise<Ids | null> {
  if (kept?.userId === userId && kept.ids[kind]) return kept.ids;
  const client = authClient() as unknown as SupabaseClient | null;
  if (!client) return null;
  const { data, error } = await client.rpc('my_person_ids');
  const parsed = idsSchema.safeParse(data);
  if (error || !parsed.success) return null;
  kept = { userId, ids: parsed.data };
  return parsed.data;
}

export function MyIdView({ code, kind = 'user', look = 'card' }: { code: string; kind?: keyof Ids; look?: 'card' | 'dark' | 'line' }) {
  const title = kind === 'club' ? W.clubTitle : W.userTitle;
  const dark = look === 'dark';
  return (
    <div className={cn('flex flex-wrap items-center gap-x-2', look === 'card' && 'rounded-2xl border border-border/60 bg-card px-4 py-3', dark && 'mt-4 rounded-2xl border border-surface/15 bg-surface/10 px-3 py-1')}>
      <p className={cn('text-sm', dark ? 'text-surface/80' : 'text-muted-foreground')}>
        {title}: <span className={cn('select-all whitespace-nowrap font-mono font-extrabold', dark ? 'text-surface' : 'text-foreground')}>{code}</span>
      </p>
      <CopyButton text={code} label={W.copy} className={cn('px-3 text-sm', dark && '!text-surface hover:!bg-surface/10')} />
      <p className={cn('w-full pb-1 text-xs', dark ? 'text-surface/75' : 'text-muted-foreground')}>{kind === 'club' ? W.clubHint : W.userHint}</p>
    </div>
  );
}

/** The signed-in person's own ID. Nothing for a visitor, while loading, or when it cannot be read. */
export function MyId({ kind = 'user', look }: { kind?: keyof Ids; look?: 'card' | 'dark' | 'line' }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [mine, setMine] = useState<{ userId: string; code: string | null } | null>(null);
  useEffect(() => {
    if (!userId) return undefined;
    let live = true;
    void loadMyIds(userId, kind).then((ids) => live && setMine({ userId, code: ids?.[kind] ?? null }));
    return () => {
      live = false;
    };
  }, [kind, userId]);
  return mine?.code && mine.userId === userId ? <MyIdView code={mine.code} kind={kind} look={look} /> : null;
}
