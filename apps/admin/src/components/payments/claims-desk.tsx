'use client';

import { countOf } from '@askalert/core';
import { RecordPeople } from '../record-code';
import { useEffect, useState } from 'react';
import type { AdminRpcClient } from '@askalert/db';
import { Button } from '@askalert/ui';
import { fetchAdminClaims, type AdminClaimRow } from '../../lib/payments-admin';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { statusLabel } from '../../lib/status-tone';
import { textMatches, useSearchText, useUrlFilter, withinRange, ADMIN_RANGES } from '../url-filters';
import { ClaimResolution } from '../support/case-resolution';
import { EmptyState, FILTER_FIELD_CLASS, FilterBar, FilterChips, LoadingRows, Notice, Panel, SearchField, StatusBadge } from '../admin-ui';

function rpcClient(): AdminRpcClient | null {
  return adminBrowserClient() as unknown as AdminRpcClient | null;
}

const STATUS_OPTIONS = [
  { value: 'open', label: 'Open' },
  { value: 'under_review', label: 'Under review' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'closed', label: 'Closed' },
  { value: 'all', label: 'All' },
] as const;

/** Claims and warranty cases that are not tied to a paused booking. */
export function ClaimsDesk() {
  const [rows, setRows] = useState<AdminClaimRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [statusParam, setStatusParam] = useUrlFilter('status');
  const [q, setQ] = useSearchText();
  const [range, setRange] = useUrlFilter('range');
  // No choice in the address bar means the open claims; "all" is chosen explicitly.
  const status = statusParam || 'open';
  const filter: string | null = status === 'all' ? null : status;
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reload = () => {
    const client = rpcClient();
    if (!client) return;
    void fetchAdminClaims(client, filter).then((result) => {
      setRows(result.rows);
      setTotal(result.total);
    });
  };

  useEffect(() => {
    setRows(null);
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when filter changes
  }, [filter]);

  const shown = (rows ?? []).filter((row) => withinRange(row.created_at, range) && textMatches(q, [row.kind, row.summary, row.outcome]));
  const active = q !== '' || range !== '';

  return (
    <Panel id="claims" title="Claims desk" description={`Warranty and other claims. Cases tied to a paused booking are decided under Booking issues. ${countOf(total, 'claim')}.`}>
      <div className="space-y-4">
        <FilterChips label="Claim status" value={status} onChange={setStatusParam} options={STATUS_OPTIONS} />
        <FilterBar
          summary={rows === null ? 'Loading…' : active ? `Showing ${shown.length} of ${rows.length}` : `${rows.length} loaded`}
          onClear={active ? () => { setQ(''); setRange(''); } : null}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <SearchField value={q} onChange={setQ} placeholder="Type, outcome or summary" />
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Date
              <select value={range} onChange={(e) => setRange(e.target.value)} className={FILTER_FIELD_CLASS}>
                {ADMIN_RANGES.map((r) => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </select>
            </label>
          </div>
        </FilterBar>
        {notice ? <Notice tone="success">{notice}</Notice> : null}
        {rows === null ? (
          <LoadingRows rows={3} label="Loading claims" />
        ) : shown.length === 0 ? (
          <EmptyState title="No claims match" description="Try a different status, search or date." />
        ) : (
          <ul className="space-y-3">
            {shown.map((row) => {
              const open = row.status === 'open' || row.status === 'under_review';
              return (
                <li key={row.id} className="rounded-2xl border border-border/70 bg-card p-4 text-sm shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="font-extrabold">{statusLabel(row.kind)}</p>
                    <span className="flex flex-wrap gap-1.5">
                      <StatusBadge status={row.status} />
                      {row.outcome ? <StatusBadge tone="info">{statusLabel(row.outcome)}</StatusBadge> : null}
                    </span>
                  </div>
                  <p className="mt-1.5 break-words text-muted-foreground">{row.summary}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{new Date(row.created_at).toLocaleString('en-NG')} <RecordPeople id={row.id} /></p>
                  {open ? (
                    <div className="mt-3">
                      <Button type="button" variant="secondary" onClick={() => setOpenId(openId === row.id ? null : row.id)}>
                        {openId === row.id ? 'Close' : 'Resolve'}
                      </Button>
                    </div>
                  ) : null}
                  {open && openId === row.id ? (
                    <div className="mt-3 rounded-xl border border-border/60 bg-card-muted/40 p-3">
                      <ClaimResolution
                        claimId={row.id}
                        onDone={(m) => {
                          setNotice(m);
                          setOpenId(null);
                          reload();
                        }}
                      />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Panel>
  );
}
