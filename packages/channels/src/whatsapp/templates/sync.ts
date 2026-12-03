import type { TemplateStatus, WhatsAppTemplateRecord } from './types';

export type MetaTemplateNode = {
  name?: string;
  language?: string;
  status?: string;
  id?: string;
  rejected_reason?: string;
};

function mapMetaStatus(raw: string | undefined): TemplateStatus | null {
  const value = (raw ?? '').toUpperCase();
  if (value === 'APPROVED' || value === 'ACTIVE') return 'approved';
  if (value === 'PENDING' || value === 'IN_REVIEW' || value === 'IN_APPEAL') return 'submitted';
  if (value === 'REJECTED') return 'rejected';
  if (value === 'PAUSED') return 'paused';
  if (value === 'DISABLED' || value === 'DELETED') return 'disabled';
  return null;
}

export type TemplateSyncPatch = {
  name: string;
  languageCode: string;
  status: TemplateStatus;
  metaTemplateId: string | null;
  rejectionReason: string | null;
  lastSyncedAt: string;
};

function normalizeLang(code: string): string {
  const lower = code.toLowerCase().replace('_', '-');
  if (lower.startsWith('en')) return 'en';
  return lower;
}

/** Parse Graph GET /{waba-id}/message_templates response into registry patches. */
export function parseMetaTemplateSync(
  nodes: MetaTemplateNode[],
  now = new Date(),
): TemplateSyncPatch[] {
  const syncedAt = now.toISOString();
  const patches: TemplateSyncPatch[] = [];
  for (const node of nodes) {
    if (!node.name) continue;
    const status = mapMetaStatus(node.status);
    if (!status) continue;
    patches.push({
      name: node.name,
      languageCode: normalizeLang(node.language ?? 'en'),
      status,
      metaTemplateId: node.id ?? null,
      rejectionReason: node.rejected_reason ?? null,
      lastSyncedAt: syncedAt,
    });
  }
  return patches;
}

export function applySyncPatches(
  registry: WhatsAppTemplateRecord[],
  patches: TemplateSyncPatch[],
): WhatsAppTemplateRecord[] {
  return registry.map((row) => {
    const patch = patches.find(
      (item) =>
        item.name === row.name &&
        normalizeLang(item.languageCode) === normalizeLang(row.languageCode),
    );
    if (!patch) return row;
    return {
      ...row,
      status: patch.status,
      metaTemplateId: patch.metaTemplateId,
      rejectionReason: patch.rejectionReason,
      lastSyncedAt: patch.lastSyncedAt,
    };
  });
}

/** After repeated Meta template errors, disable the template. */
export function shouldDisableAfterTemplateErrors(
  consecutiveErrors: number,
  threshold = 3,
): boolean {
  return consecutiveErrors >= threshold;
}
