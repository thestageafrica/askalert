'use client';

import { Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { Button, IdChip } from '@askalert/ui';
import { PERSON_ID_WORDS } from '@askalert/core';
import { canViewVendorFiles, getVendorDetail, listVendorFiles, vendorActionAllowed, vendorStatusLabel, type AdminUiRole, type VendorDetail, type VendorFileRow } from '@askalert/db';
import { useAdminAuth } from '../../lib/admin-auth';
import { useAdminStore } from '../../lib/admin-store';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { DOCUMENT_WORDS, RECORD_KINDS, loadVendorSummary, vendorAlerts, waitedText, type VendorSummary } from '../../lib/vendor-desk';
import { identityCheckText, labelForSlug, vendorReviewClient } from '../../lib/vendor-review';
import { ErrorState, KeyFacts, LoadingRows, Notice, Panel, StatusBadge } from '../admin-ui';
import { Gate } from '../gate';
import { Avatar } from '../person-cards';
import { SectionTabs, type PageSection } from '../section-tabs';
import { useUrlFilter } from '../url-filters';
import { ChangesSection } from './changes-section';
import { ChecklistSection } from './checklist-section';
import { DecisionSection } from './decision-section';
import { FilesSection } from './files-section';
import { IdentitySection } from './identity-section';
import { ListingCheck } from './listing-check';
import { HistorySection, NotesSection } from './notes-section';
import { ProfileSection } from './profile-section';
import { VendorRecordsPanel } from './vendor-records';
import { WorkPhotosSection } from './work-photos-section';

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' }) : 'Not known');
const TIER: Record<string, string> = { phone: 'Phone checked', id: 'ID checked', business: 'Registered business' };

export function VendorHeader({ v, role, onOpen }: { v: VendorSummary; role: AdminUiRole; onOpen: (tab: string) => void }) {
  const waited = waitedText(v.waiting_since);
  const won = v.quotes ? `${Math.round((v.quotes_won / v.quotes) * 100)}%` : '–';
  const alerts = vendorAlerts(v);
  const can = vendorActionAllowed(role, 'approve');
  const facts: Array<[string, ReactNode]> = [
    ['Jobs done', v.jobs], ['Prices given', v.quotes], ['Win rate', won],
    ['Reply time', v.reply_minutes === null ? '–' : v.reply_minutes < 90 ? `${v.reply_minutes} min` : `${Math.round(v.reply_minutes / 60)} hours`],
    ['Rating', v.rating.count ? `${v.rating.stars} (${v.rating.count})` : 'None yet'],
    ...(v.money ? [['Paid out', formatNairaFromKobo(v.money.paid_out_minor)], ['Still to pay', formatNairaFromKobo(v.money.to_pay_minor)]] as Array<[string, ReactNode]> : []),
  ];
  return (
    <div className="space-y-4">
      {alerts.map((a) => (
        <div key={a.text} role={a.tone === 'danger' ? 'alert' : 'status'} className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 ${a.tone === 'danger' ? 'border-danger/50 bg-danger/10' : a.tone === 'warning' ? 'border-warning/60 bg-warning/15' : 'border-border bg-card-muted'}`}>
          <p className="text-sm font-bold">{a.text}</p>
          <Button type="button" variant={a.tone === 'danger' ? 'primary' : 'secondary'} className="min-h-11" onClick={() => onOpen(a.tab)}>{a.button}</Button>
        </div>
      ))}
      <header className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm sm:p-6">
        <a href="/vendors/" className="inline-flex min-h-11 items-center text-sm font-bold underline">Back to the list</a>
        <div className="mt-2 flex flex-wrap items-start gap-4">
          <Avatar name={v.name} url={v.avatar_url} large />
          <div className="min-w-0 flex-1 basis-56 space-y-2">
            <h1 className="break-words text-2xl font-extrabold tracking-tight sm:text-3xl">{v.name}</h1>
            <div className="flex flex-wrap items-center gap-2">
              {v.code ? <IdChip label="Vendor number" code={v.code} /> : null}
              {v.user_code ? <IdChip label={PERSON_ID_WORDS.staffUser} code={v.user_code} /> : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={v.status} tone={v.status === 'pending_review' ? 'accent' : v.status === 'suspended' ? 'danger' : undefined}>{vendorStatusLabel(v.status)}</StatusBadge>
              {waited ? <span className="text-sm font-semibold text-muted-foreground">Waiting {waited}</span> : null}
              {v.tiers.map((t) => <StatusBadge key={t} tone="success">{TIER[t] ?? labelForSlug(t)}</StatusBadge>)}
            </div>
            <p className="text-sm text-muted-foreground">Joined {day(v.joined_at)} · {v.plan ?? 'Free'} plan · Last active {day(v.last_active_at)}</p>
          </div>
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            {can && v.status === 'pending_review' ? <Button type="button" className="min-h-11" onClick={() => onOpen('decision')}>Decide</Button> : null}
            {can && v.status === 'approved' ? <Button type="button" variant="secondary" className="min-h-11" onClick={() => onOpen('decision')}>Suspend</Button> : null}
            {can && v.status === 'suspended' ? <Button type="button" className="min-h-11" onClick={() => onOpen('decision')}>Lift the suspension</Button> : null}
            <Button href={`/users/detail/?id=${v.user_id}`} variant="secondary" className="min-h-11">Open the account</Button>
          </div>
        </div>
        <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border/60 pt-4 sm:grid-cols-4 lg:grid-cols-7">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0"><dt className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{label}</dt><dd className="mt-0.5 break-words text-lg font-extrabold tabular-nums">{value}</dd></div>
          ))}
        </dl>
        {v.money && v.money.frozen > 0 ? <p className="mt-3 text-sm font-semibold text-danger">{v.money.frozen === 1 ? 'One payout is stopped for now.' : `${v.money.frozen} payouts are stopped for now.`}</p> : null}
      </header>
    </div>
  );
}

/** One vendor: who they are and what needs doing on top, then a tab for each part. A tab is read when it is opened. */
export function VendorReviewPage({ vendorId }: { vendorId: string }) {
  return <Suspense fallback={<LoadingRows />}><Page key={vendorId} vendorId={vendorId} /></Suspense>;
}

function Page({ vendorId }: { vendorId: string }) {
  const { role } = useAdminStore();
  const { user } = useAdminAuth();
  const [, setTab] = useUrlFilter('tab');
  const [summary, setSummary] = useState<VendorSummary | null | 'failed'>(null);
  const loadSummary = useCallback(async () => setSummary((await loadVendorSummary(vendorId)) ?? 'failed'), [vendorId]);
  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  if (summary === null) return <LoadingRows label="Loading vendor" />;
  if (summary === 'failed') return <ErrorState message="This vendor did not load. The link may be wrong, or your role may not see vendors." onRetry={() => void loadSummary()} />;

  const v = summary;
  const files = canViewVendorFiles(role);
  const withDetail = (render: (detail: VendorDetail, changed: () => Promise<void>) => ReactNode) => <Detail vendorId={vendorId} onChanged={loadSummary}>{render}</Detail>;
  const sections: PageSection[] = [
    { id: 'overview', label: 'Overview', content: <Overview v={v} /> },
    { id: 'profile', label: 'Profile', content: withDetail((d) => <>{files ? <ChangesSection vendorId={vendorId} onReviewed={() => void loadSummary()} /> : null}<ProfileSection detail={d} /><Gate rpc="admin_save_found_place"><ListingCheck vendorId={vendorId} /></Gate></>) },
    ...(files ? [
      { id: 'identity', label: 'Identity', content: withDetail((d, changed) => <IdentitySection detail={d} role={role} onChanged={() => void changed()} />) },
      { id: 'files', label: 'Files and photos', total: v.counts.files ?? 0, content: <Files vendorId={vendorId} /> },
      { id: 'photos', label: 'Work photos', total: v.counts.photos ?? 0, content: v.counts.photos ? <WorkPhotosSection vendorId={vendorId} /> : <Panel title="Work photos"><p className="text-sm text-muted-foreground">No work photos yet.</p></Panel> },
      { id: 'checklist', label: 'Review checklist', total: `${v.checks_done ?? 0}/${v.checks_needed ?? 0}`, content: withDetail((d, changed) => <ChecklistSection detail={d} role={role} userId={user?.id ?? null} onChanged={changed} />) },
    ] : []),
    { id: 'decision', label: 'Decision and history', content: <>{withDetail((d, changed) => <DecisionSection detail={d} role={role} onChanged={changed} />)}{files ? <HistorySection key={v.status} vendorId={vendorId} /> : null}</> },
    ...RECORD_KINDS.map((kind) => ({ id: kind, label: labelForSlug(kind), total: v.counts[kind], content: <VendorRecordsPanel vendorId={vendorId} kind={kind} /> })),
    ...(files ? [{ id: 'notes', label: 'Notes', total: v.counts.notes ?? 0, content: <NotesSection vendorId={vendorId} onAdded={() => void loadSummary()} /> }] : []),
  ];
  const open = (tab: string) => {
    setTab(tab);
    window.setTimeout(() => document.getElementById('tab-strip')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 50);
  };
  return (
    <div className="space-y-5">
      <VendorHeader v={v} role={role} onOpen={open} />
      <SectionTabs label="Parts of this vendor" sections={sections} sticky />
    </div>
  );
}

function Overview({ v }: { v: VendorSummary }) {
  return (
    <Panel id="vendor-overview" title="At a glance">
      <KeyFacts items={[
        { label: 'Type', value: v.entity_type === 'business' ? 'Registered business' : 'Person' },
        ...(v.person !== v.name ? [{ label: 'Contact', value: v.person }] : []),
        { label: 'Categories', value: v.categories.map(labelForSlug).join(', ') || 'None chosen' },
        { label: 'Areas', value: v.areas.map(labelForSlug).join(', ') || 'None chosen' },
        { label: 'Sent in', value: day(v.submitted_at) },
        ...(v.checks_needed === null ? [] : [
          { label: 'Identity', value: identityCheckText(v.identity ?? 'self_declared') },
          { label: 'Documents', value: v.documents_missing ? `${v.documents_missing} missing` : DOCUMENT_WORDS[v.documents ?? 'none'] },
          { label: 'Checklist', value: `${v.checks_done ?? 0} of ${v.checks_needed}` },
        ]),
      ]} />
      {v.checks_needed === null ? <Notice className="mt-4">Your role sees the profile only. It does not see files, notes or the identity check.</Notice> : null}
    </Panel>
  );
}

/** The full profile is read once a tab needs it, and shared by the tabs that are open. */
function Detail({ vendorId, onChanged, children }: { vendorId: string; onChanged: () => Promise<void>; children: (detail: VendorDetail, changed: () => Promise<void>) => ReactNode }) {
  const [detail, setDetail] = useState<VendorDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const client = vendorReviewClient();
    if (!client) return setError('This build is not connected to Supabase.');
    const res = await getVendorDetail(client, vendorId);
    setError(res.ok ? null : res.error);
    if (res.ok) setDetail(res.value);
  }, [vendorId]);
  useEffect(() => {
    void load();
    // Another open tab changed the vendor.
    const again = () => void load();
    window.addEventListener('vendor-changed', again);
    return () => window.removeEventListener('vendor-changed', again);
  }, [load]);
  const changed = async () => {
    window.dispatchEvent(new Event('vendor-changed'));
    await onChanged();
  };
  if (error) return <ErrorState message={error} onRetry={() => void load()} />;
  return detail ? <>{children(detail, changed)}</> : <LoadingRows rows={2} />;
}

function Files({ vendorId }: { vendorId: string }) {
  const [files, setFiles] = useState<VendorFileRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const client = vendorReviewClient();
    if (!client) return;
    void listVendorFiles(client, vendorId).then((list) => {
      setFiles(list.ok ? list.value : []);
      setError(list.ok ? null : list.error);
    });
  }, [vendorId]);
  return <FilesSection files={files} error={error} />;
}
