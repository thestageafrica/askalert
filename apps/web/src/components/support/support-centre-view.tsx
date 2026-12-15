'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Button, cn } from '@askalert/ui';
import { useAuth } from '../../lib/auth/auth-provider';
import { authClient } from '../../lib/auth/supabase-auth';
import { listSupportCases, listSupportOptions, type SupportCase, type SupportMode, type SupportOption } from '../../lib/app/support-remote';
import { isOpenCase, needsYourReply, type CaseTab } from '../../lib/app/support-view';
import { CaseDetail } from './case-detail';
import { CaseList } from './case-list';
import { InboxIcon, PlusIcon } from './icons';
import { NewCaseSheet } from './new-case-sheet';

export function SupportCentreView({ mode }: { mode: SupportMode }) {
  const { user, supabaseConfigured } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const selectedId = params.get('case');
  const wantsNew = params.get('new') === '1';
  const requestParam = params.get('request');

  const [cases, setCases] = useState<SupportCase[] | null | undefined>(undefined);
  const [options, setOptions] = useState<SupportOption[]>([]);
  const [tab, setTab] = useState<CaseTab>('open');
  const [query, setQuery] = useState('');
  const [sheetOpen, setSheetOpen] = useState(wantsNew);
  const [banner, setBanner] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    const client = authClient();
    if (!supabaseConfigured || !client || !user) {
      setCases([]);
      return;
    }
    const [nextCases, nextOptions] = await Promise.all([listSupportCases(client, mode), listSupportOptions(client, mode)]);
    setCases(nextCases);
    setOptions(nextOptions ?? []);
    setNow(Date.now());
  }, [supabaseConfigured, user, mode]);

  useEffect(() => {
    void load();
    const refresh = () => document.visibilityState === 'visible' && void load();
    const timer = window.setInterval(refresh, 45_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [load]);

  useEffect(() => {
    if (wantsNew) setSheetOpen(true);
  }, [wantsNew]);

  const selected = cases?.find((c) => c.id === selectedId) ?? null;

  // On a phone an open case takes the whole screen, so the bottom bar steps aside.
  useEffect(() => {
    if (!selected) return;
    document.body.dataset.immersive = 'true';
    return () => {
      delete document.body.dataset.immersive;
    };
  }, [selected]);

  const select = (id: string | null) => router.push(id ? `${pathname}?case=${id}` : pathname, { scroll: false });
  const closeSheet = (open: boolean) => {
    setSheetOpen(open);
    if (!open && wantsNew) router.replace(pathname, { scroll: false });
  };

  const waiting = (cases ?? []).filter(needsYourReply).length;
  const openCount = (cases ?? []).filter(isOpenCase).length;

  return (
    <div className="mx-auto w-full min-w-0 max-w-6xl">
      <div className={cn('flex flex-wrap items-end justify-between gap-3', selected && 'hidden lg:flex')}>
        <div className="min-w-0">
          <h1 className="text-3xl font-extrabold tracking-tight">Dispute/Support</h1>
          <p className="mt-1.5 max-w-xl text-sm text-muted-foreground">
            {mode === 'vendor'
              ? 'Report a problem with a lead, a job or a payment, or ask our team for help.'
              : 'Report a problem with a request or a booking, or ask our team for help.'}
          </p>
        </div>
        <Button className="min-h-11 gap-2" onClick={() => setSheetOpen(true)}>
          <PlusIcon size={18} /> New request
        </Button>
      </div>

      {banner ? (
        <p
          role="status"
          className={cn(
            'mt-4 flex items-start justify-between gap-3 rounded-2xl border border-success/40 bg-success/10 p-3.5 text-sm font-semibold text-foreground',
            selected && 'hidden lg:flex',
          )}
        >
          <span>{banner}</span>
          <button type="button" onClick={() => setBanner(null)} className="min-h-11 shrink-0 px-2 text-xs font-bold text-muted-foreground">
            Dismiss
          </button>
        </p>
      ) : null}

      {cases && openCount > 0 && !selected ? (
        <p className="mt-4 text-sm text-muted-foreground lg:mt-5">
          <span className="font-extrabold text-foreground">{openCount} open</span>
          {waiting > 0 ? (
            <>
              {' · '}
              <span className="font-extrabold text-orange-text">{waiting} waiting for your reply</span>
            </>
          ) : null}
        </p>
      ) : null}

      <div className={cn('mt-5 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(19rem,24rem)_minmax(0,1fr)] lg:items-start', selected && 'mt-0 lg:mt-5')}>
        <div className={cn(selected && 'hidden lg:block', 'min-w-0 lg:sticky lg:top-24 lg:max-h-[calc(100dvh-8rem)] lg:overflow-y-auto lg:pr-1')}>
          {cases === undefined ? (
            <div className="space-y-2.5" aria-busy="true" aria-label="Loading your cases">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-24 animate-pulse rounded-[1.25rem] bg-card-muted" />
              ))}
            </div>
          ) : cases === null ? (
            <div className="rounded-2xl border border-danger/30 bg-danger/5 p-4 text-sm text-danger">
              <p className="font-bold">We could not load your cases.</p>
              <Button variant="secondary" className="mt-3 min-h-11" onClick={() => void load()}>
                Try again
              </Button>
            </div>
          ) : cases.length === 0 ? (
            <EmptyCases mode={mode} onNew={() => setSheetOpen(true)} />
          ) : (
            <CaseList items={cases} tab={tab} onTab={setTab} query={query} onQuery={setQuery} selectedId={selectedId} onSelect={select} now={now} />
          )}
        </div>

        <div className={cn(!selected && 'hidden lg:block', 'min-w-0 -mb-28 lg:mb-0 lg:sticky lg:top-24 lg:h-[calc(100dvh-8rem)]')}>
          {selected ? (
            <CaseDetail item={selected} mode={mode} now={now} onBack={() => select(null)} onChanged={load} />
          ) : (
            <div className="hidden h-full min-h-80 flex-col items-center justify-center rounded-[1.5rem] border border-dashed border-border bg-card/50 p-8 text-center lg:flex">
              <span className="flex size-14 items-center justify-center rounded-2xl bg-card-muted text-muted-foreground">
                <InboxIcon size={26} />
              </span>
              <p className="mt-4 text-base font-extrabold text-foreground">Select a case</p>
              <p className="mt-1 max-w-xs text-sm text-muted-foreground">Open one from the list to read the conversation and reply.</p>
            </div>
          )}
        </div>
      </div>

      <NewCaseSheet
        open={sheetOpen}
        onOpenChange={closeSheet}
        mode={mode}
        options={options}
        initialRequestId={requestParam}
        onCreated={async (result) => {
          setSheetOpen(false);
          setTab('open');
          setBanner(
            result.photosFailed > 0
              ? `Sent. ${result.photosFailed} photo${result.photosFailed > 1 ? 's' : ''} could not be added. You can add them in the case.`
              : result.kind === 'ticket'
                ? 'Sent. Our team will reply here.'
                : result.payoutFrozen
                  ? mode === 'vendor'
                    ? 'Dispute opened. Your earnings on this job are paused while we review it.'
                    : 'Dispute opened. Payment to the vendor is paused while we review it.'
                  : 'Dispute opened. Our team will reply here.',
          );
          await load();
          select(result.id);
        }}
      />
    </div>
  );
}

function EmptyCases({ mode, onNew }: { mode: SupportMode; onNew: () => void }) {
  return (
    <div className="rounded-[1.5rem] border border-dashed border-border bg-card px-5 py-10 text-center shadow-sm">
      <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-navy-950 text-orange-400">
        <InboxIcon size={26} />
      </span>
      <p className="mt-4 text-base font-extrabold text-foreground">Nothing raised yet</p>
      <p className="mx-auto mt-1.5 max-w-xs text-sm text-muted-foreground">
        {mode === 'vendor'
          ? 'If a job goes wrong or a payment looks off, tell us here and we will step in.'
          : 'If a job goes wrong or you need a hand, tell us here and we will step in.'}
      </p>
      <Button className="mt-5 min-h-11 gap-2" onClick={onNew}>
        <PlusIcon size={18} /> New request
      </Button>
    </div>
  );
}
