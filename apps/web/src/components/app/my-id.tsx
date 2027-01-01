'use client';

import { useEffect, useState } from 'react';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { PERSON_ID_WORDS as W } from '@askalert/core';
import { IdChip, cn } from '@askalert/ui';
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

export function MyIdView({ code, kind = 'user', look = 'card' }: { code: string; kind?: keyof Ids; look?: 'card' | 'line' }) {
  const title = kind === 'club' ? W.clubTitle : W.userTitle;
  return (
    <div className={cn('flex flex-wrap items-center gap-x-2', look === 'card' && 'rounded-2xl border border-border/60 bg-card px-4 py-3')}>
      <p className="text-sm text-muted-foreground">
        {title}: <span className="select-all whitespace-nowrap font-mono font-extrabold text-foreground">{code}</span>
      </p>
      <CopyButton text={code} label={W.copy} className="px-3 text-sm" />
      <p className="w-full pb-1 text-xs text-muted-foreground">{kind === 'club' ? W.clubHint : W.userHint}</p>
    </div>
  );
}

/** The signed-in person's own ID. Nothing for a visitor, while loading, or when it cannot be read. */
export function MyId({ kind = 'user', look }: { kind?: keyof Ids; look?: 'card' | 'line' }) {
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

/** "ID AK-XXX-XXX" with a copy icon, for the profile card. The line keeps its height while the ID loads. */
export function MyIdChip({ dark = false }: { dark?: boolean }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [code, setCode] = useState<string | null | 'loading'>('loading');
  useEffect(() => {
    if (!userId) return setCode(null);
    let live = true;
    void loadMyIds(userId, 'user').then((ids) => live && setCode(ids?.user ?? null));
    return () => {
      live = false;
    };
  }, [userId]);
  if (code === null) return null;
  return <div className="min-h-7">{code === 'loading' ? null : <IdChip dark={dark} label="ID" code={code} />}</div>;
}

/** "Your Ivy ID IVY-XXXXX" with a copy icon, on the navy top of the club pages. The line keeps its height while the ID loads. */
export function MyClubId() {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [code, setCode] = useState<string | null>(null);
  useEffect(() => {
    if (!userId) return undefined;
    let live = true;
    void loadMyIds(userId, 'club').then((ids) => live && setCode(ids?.club ?? null));
    return () => {
      live = false;
    };
  }, [userId]);
  return <div className="min-h-12"><p className="mb-1 text-xs text-surface/75">Your Ivy ID</p>{code ? <IdChip dark label="" code={code} /> : null}</div>;
}

/** Both IDs as small chips on the dark menu header. The line keeps its height while they load, so nothing below moves. */
export function MyIdChipsView({ ids }: { ids: Ids | null }) {
  return (
    <div className="mt-2">
      <div className="flex min-h-7 flex-wrap items-center gap-2" aria-busy={ids === null}>
        {ids?.user ? <IdChip dark label={W.chipUser} code={ids.user} /> : ids === null ? <span aria-hidden className="h-7 w-40 rounded-full bg-surface/10 motion-safe:animate-pulse" /> : null}
        {ids?.club ? <IdChip dark label={W.chipClub} code={ids.club} /> : null}
      </div>
      <p className="mt-1.5 text-xs text-surface/70">{W.userHint}</p>
    </div>
  );
}

export function MyIdChips() {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [mine, setMine] = useState<{ userId: string; ids: Ids } | null>(null);
  useEffect(() => {
    if (!userId) return undefined;
    let live = true;
    void loadMyIds(userId, 'user').then((ids) => live && setMine({ userId, ids: ids ?? { user: null, club: null } }));
    return () => {
      live = false;
    };
  }, [userId]);
  return userId ? <MyIdChipsView ids={mine?.userId === userId ? mine.ids : null} /> : null;
}
