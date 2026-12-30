'use client';

import type { Tone } from '../../lib/status-tone';
import { StatusBadge } from '../admin-ui';
import { Gate } from '../gate';
import { useState } from 'react';
import { Button, cn } from '@askalert/ui';
import {
  ADMIN_SIGNED_URL_SECONDS,
  documentScanDetail,
  expiryReminder,
  openVendorDocumentForAdmin,
  type AskAlertSupabase,
  type VendorFileRow,
} from '@askalert/db';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { fileKindLabel, fileSizeText, fileStatusClass } from '../../lib/vendor-review';

function expiryBadge(expiresAt: string | null): { text: string; tone: Tone } | null {
  const reminder = expiryReminder(expiresAt, new Date());
  switch (reminder.state) {
    case 'none':
      return null;
    case 'ok':
    case 'soon':
      return { text: `Expires in ${reminder.daysLeft} ${reminder.daysLeft === 1 ? 'day' : 'days'}`, tone: reminder.state === 'soon' ? 'warning' : 'neutral' };
    case 'expired':
      return { text: `Expired ${reminder.daysAgo} ${reminder.daysAgo === 1 ? 'day' : 'days'} ago`, tone: 'danger' };
  }
}

/**
 * Files and live face photos. Opening one is audited first, then the link works for 5 minutes.
 * Super admin, operations and support only. The database refuses everyone else.
 */
export function FilesSection({ files, error }: { files: VendorFileRow[] | null; error: string | null }) {
  const [notice, setNotice] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);

  async function open(file: VendorFileRow) {
    const client = adminBrowserClient() as AskAlertSupabase | null;
    if (!client) {
      return;
    }
    setNotice(null);
    setOpeningId(file.id);
    // Open the tab now, while the click still counts, then point it at the link.
    const tab = window.open('about:blank', '_blank');
    if (tab) {
      tab.opener = null;
    }
    const result = await openVendorDocumentForAdmin(client, file.storage_path);
    setOpeningId(null);
    if (result.ok && tab) {
      tab.location.href = result.url;
    } else {
      tab?.close();
      setNotice(result.ok ? 'Your browser blocked the new tab. Allow pop-ups and try again.' : result.error);
    }
  }

  return (
    <section className="rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <h2 className="text-sm font-extrabold">Files and photos</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Each time you open a file, we record it. The link stops working after{' '}
        {ADMIN_SIGNED_URL_SECONDS / 60} minutes.
      </p>

      {error ? (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      ) : files === null ? (
        <div className="mt-3 h-16 animate-pulse rounded-xl bg-card-muted" aria-busy="true" />
      ) : files.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">No files yet.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {files.map((file) => {
            const scan = documentScanDetail(file.status, file.scan_result);
            const expiry = expiryBadge(file.expires_at);
            return (
              <li
                key={file.id}
                className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-3 text-sm"
              >
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold">
                    {fileKindLabel(file.kind)}
                    {file.capture_purpose === 'inspection' ? ' (taken at inspection)' : ''}
                  </p>
                  <p className="truncate text-muted-foreground">
                    {file.status === 'file_deleted' ? 'The file is gone. The record of the check stays.' : `${file.file_name} · ${fileSizeText(file.bytes)}`}
                    {file.service_ref ? ` · ${file.service_ref}` : ''}
                  </p>
                  <p className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        'rounded-full px-2.5 py-1 text-xs font-bold',
                        fileStatusClass(file.status),
                      )}
                    >
                      {scan.label}
                    </span>
                    {expiry ? <StatusBadge tone={expiry.tone}>{expiry.text}</StatusBadge> : null}
                  </p>
                  {scan.reason ? <p className="text-xs text-muted-foreground">{scan.reason}</p> : null}
                </div>
                {file.status === 'file_deleted' ? null : <Gate rpc="admin_open_vendor_document"><Button
                  variant="secondary"
                  disabled={openingId === file.id}
                  onClick={() => void open(file)}
                >
                  Open
                </Button></Gate>}
              </li>
            );
          })}
        </ul>
      )}

      {notice ? (
        <p role="alert" className="mt-3 text-sm text-danger">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
