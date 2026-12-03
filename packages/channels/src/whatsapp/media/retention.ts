export type MediaRetentionRow = {
  id: string;
  status: 'pending' | 'stored' | 'failed' | 'expired' | 'rejected' | 'deleted';
  claimHold: boolean;
  retainUntil: string;
  deletedAt: string | null;
  transcript: string | null;
};

export type RetentionAudit = {
  action: 'media_retention_delete';
  recordId: string;
  clearedTranscript: boolean;
};

export function mediaDueForDeletion(row: MediaRetentionRow, nowMs: number): boolean {
  if (row.claimHold) return false;
  if (row.status !== 'stored') return false;
  if (row.deletedAt) return false;
  const until = Date.parse(row.retainUntil);
  return Number.isFinite(until) && until <= nowMs;
}

/** Pure stand-in for claim_expired_message_media. Open claims (claimHold) are kept. */
export function applyMediaRetention(
  rows: MediaRetentionRow[],
  nowMs: number,
): { rows: MediaRetentionRow[]; audit: RetentionAudit[] } {
  const audit: RetentionAudit[] = [];
  const next = rows.map((row) => {
    if (!mediaDueForDeletion(row, nowMs)) return row;
    audit.push({
      action: 'media_retention_delete',
      recordId: row.id,
      clearedTranscript: Boolean(row.transcript),
    });
    return {
      ...row,
      status: 'deleted' as const,
      transcript: null,
      deletedAt: new Date(nowMs).toISOString(),
    };
  });
  return { rows: next, audit };
}
