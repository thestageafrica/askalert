'use client';

import { RecordPeople } from '../../components/record-code';
import { Gate } from '../../components/gate';
import { useEffect, useState, useCallback, useRef } from 'react';
import { Button, cn } from '@askalert/ui';
import { adminBrowserClient } from '../../lib/supabase-browser';
import {
  listAvatarQueue,
  decideAvatar,
  fetchAvatarQueueCounts,
  type AdminAvatarRow,
  type AvatarQueueCounts,
} from '../../lib/avatar-admin';

const STATUS_TABS = [
  { id: 'needs_review', label: 'Needs review' },
  { id: 'pending_scan', label: 'Scanning' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Rejected' },
] as const;

const EMPTY_COUNTS: AvatarQueueCounts = {
  needs_review: 0,
  pending_scan: 0,
  approved: 0,
  rejected: 0,
};

type StatusTab = (typeof STATUS_TABS)[number]['id'];

const REJECT_REASONS = [
  { value: 'manual_reject', label: 'Not a clear headshot' },
  { value: 'ocr_contact_found', label: 'Contains contact info' },
  { value: 'inappropriate', label: 'Inappropriate content' },
  { value: 'impersonation', label: 'Impersonation risk' },
];

export default function AvatarsPage() {
  const [statusTab, setStatusTab] = useState<StatusTab>('needs_review');
  const [rows, setRows] = useState<AdminAvatarRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('manual_reject');
  const [counts, setCounts] = useState<AvatarQueueCounts>(EMPTY_COUNTS);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const handleSearchChange = useCallback((value: string) => {
    setSearch(value);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(() => setDebouncedSearch(value), 250);
  }, []);

  const filteredRows = debouncedSearch.trim()
    ? rows.filter((r) =>
        (r.display_name ?? '').toLowerCase().includes(debouncedSearch.toLowerCase()),
      )
    : rows;

  const refreshCounts = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return;
    const result = await fetchAvatarQueueCounts(client);
    if (result.ok) setCounts(result.counts);
  }, []);

  const load = useCallback(async (tab: StatusTab) => {
    const client = adminBrowserClient();
    if (!client) {
      setNotice('Not signed in.');
      return;
    }
    setLoading(true);
    setNotice(null);
    const [result] = await Promise.all([listAvatarQueue(client, tab), refreshCounts()]);
    setLoading(false);
    if (!result.ok) {
      setNotice(result.error);
      return;
    }
    setRows(result.rows);
  }, [refreshCounts]);

  useEffect(() => {
    void load(statusTab);
  }, [statusTab, load]);

  const decide = async (
    row: AdminAvatarRow,
    decision: 'approved' | 'rejected',
    reasonCode?: string,
  ) => {
    const client = adminBrowserClient();
    if (!client) return;
    setBusy((prev) => ({ ...prev, [row.id]: true }));
    const result = await decideAvatar(client, row.id, decision, reasonCode, row.storage_path);
    setBusy((prev) => ({ ...prev, [row.id]: false }));
    if (!result.ok) {
      setNotice(result.error);
      return;
    }
    setRows((prev) => prev.filter((r) => r.id !== row.id));
    setRejectId(null);
    setNotice(decision === 'approved' ? 'Photo approved and published.' : 'Photo rejected.');
    void refreshCounts();
  };

  return (
    <div className="space-y-6">
      {/* Lightbox */}
      {lightboxUrl ? (
        <div
          role="dialog"
          aria-modal
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setLightboxUrl(null)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightboxUrl}
            alt="Profile photo preview"
            className="max-h-[90vh] max-w-full rounded-2xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
          <button
            type="button"
            className="absolute right-4 top-4 rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
            onClick={() => setLightboxUrl(null)}
            aria-label="Close preview"
          >
            ✕
          </button>
        </div>
      ) : null}

      <header className="rounded-[1.75rem] border border-border/60 bg-card p-6">
        <h1 className="text-3xl font-extrabold tracking-tight">Profile photos</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Review buyer and vendor profile photos before they go live. Opened from Operations → Profile photos,
          or from an admin alert deep link to <span className="font-mono">/avatars/</span>.
        </p>
      </header>

      {/* Search */}
      <div className="relative flex items-center">
        <input
          type="search"
          value={search}
          onChange={(e) => handleSearchChange(e.target.value)}
          placeholder="Search by name…"
          className="w-full rounded-2xl border border-border bg-card px-4 py-2.5 pr-10 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-orange-500/40"
        />
        {search ? (
          <button
            type="button"
            onClick={() => { setSearch(''); setDebouncedSearch(''); }}
            className="absolute right-3 text-muted-foreground hover:text-foreground"
            aria-label="Clear search"
          >
            ✕
          </button>
        ) : null}
      </div>

      {/* Status tabs */}
      <div className="flex gap-1 overflow-x-auto">
        {STATUS_TABS.map((item) => {
          const count = counts[item.id] ?? 0;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setStatusTab(item.id)}
              className={cn(
                'min-h-10 shrink-0 rounded-2xl px-4 text-sm font-bold transition',
                statusTab === item.id
                  ? 'bg-orange-500 text-navy-900'
                  : 'border border-border bg-card text-muted-foreground hover:bg-card-muted',
              )}
            >
              <span className="inline-flex items-center gap-2">
                {item.label}
                <span
                  className={cn(
                    'inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-extrabold',
                    statusTab === item.id
                      ? 'bg-navy-950/15 text-navy-900'
                      : count > 0
                        ? 'bg-orange-500/15 text-orange-text'
                        : 'bg-surface-subtle text-muted-foreground',
                  )}
                >
                  {count > 99 ? '99+' : count}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {notice ? (
        <p className="text-sm text-muted-foreground">{notice}</p>
      ) : null}

      {loading ? (
        <div className="h-32 animate-pulse rounded-[1.75rem] bg-card-muted" aria-busy />
      ) : filteredRows.length === 0 ? (
        <div className="rounded-[1.75rem] border border-border/60 bg-card p-8 text-center text-sm text-muted-foreground">
          {debouncedSearch.trim() ? `No results for "${debouncedSearch}".` : `No ${statusTab.replace('_', ' ')} photos.`}
        </div>
      ) : (
        <ul className="space-y-3">
          {filteredRows.map((row) => (
            <li
              key={row.id}
              className="overflow-hidden rounded-[1.5rem] border border-border/60 bg-card"
            >
              <div className="flex flex-wrap items-center gap-4 p-4">
                {row.signed_preview_url ? (
                  <button
                    type="button"
                    className="shrink-0 cursor-zoom-in"
                    onClick={() => setLightboxUrl(row.signed_preview_url!)}
                    aria-label="View full-size photo"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={row.signed_preview_url}
                      alt=""
                      className="size-20 rounded-2xl object-cover ring-1 ring-border hover:ring-2 hover:ring-orange-500 transition"
                    />
                  </button>
                ) : (
                  <div className="flex size-20 shrink-0 items-center justify-center rounded-2xl bg-surface-subtle text-xs font-bold uppercase text-muted-foreground">
                    {row.mode}
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold uppercase tracking-wide text-orange-text">
                    {row.mode === 'vendor' ? 'Vendor mode' : 'Buyer mode'} photo
                  </p>
                  <p className="mt-1 text-sm font-semibold text-foreground">
                    {row.display_name || 'User'} <RecordPeople id={row.user_id} />
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Submitted: {new Date(row.created_at).toLocaleString('en-NG')}
                    {row.scanned_at ? ` · Scanned: ${new Date(row.scanned_at).toLocaleString('en-NG')}` : ''}
                  </p>
                  {row.reason_code ? (
                    <p className="mt-0.5 text-xs text-warning">
                      Auto-flag: {row.reason_code}
                    </p>
                  ) : null}
                  <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">{row.id}</p>
                </div>

                {statusTab === 'needs_review' ? (
                  <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
                    <Gate rpc="decide_avatar"><Button
                      type="button"
                      className="min-h-10 text-xs"
                      loading={busy[row.id]}
                      onClick={() => void decide(row, 'approved')}
                    >
                      Approve
                    </Button></Gate>
                    <Gate rpc="decide_avatar"><Button
                      type="button"
                      variant="secondary"
                      className="min-h-10 text-xs"
                      disabled={busy[row.id]}
                      onClick={() => setRejectId(row.id)}
                    >
                      Reject
                    </Button></Gate>
                  </div>
                ) : null}
              </div>

              {/* Reject panel */}
              {rejectId === row.id ? (
                <div className="border-t border-border/60 bg-surface-subtle px-4 pb-4 pt-3">
                  <p className="mb-2 text-xs font-semibold text-foreground">Rejection reason:</p>
                  <div className="flex flex-wrap gap-2">
                    {REJECT_REASONS.map((r) => (
                      <button
                        key={r.value}
                        type="button"
                        onClick={() => setRejectReason(r.value)}
                        className={cn(
                          'rounded-full px-3 py-1 text-xs font-semibold transition',
                          rejectReason === r.value
                            ? 'bg-orange-500 text-navy-900'
                            : 'border border-border bg-card text-muted-foreground hover:bg-card-muted',
                        )}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                  <div className="mt-3 flex gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      className="min-h-10 text-xs"
                      loading={busy[row.id]}
                      onClick={() => void decide(row, 'rejected', rejectReason)}
                    >
                      Confirm reject
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      className="min-h-10 text-xs"
                      onClick={() => setRejectId(null)}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
