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

export type MetaTemplatePage = {
  data?: MetaTemplateNode[];
  paging?: { next?: string };
};

/** Meta pages its template list; a sync that reads only the first page silently misses the rest. */
export const MAX_META_TEMPLATE_PAGES = 20;

/**
 * Reads every page of the template list. `first` is the first request; later pages follow paging.next, but only on the Graph host,
 * so a changed address in a reply can never send the access token to another site. Returns what it read and whether it stopped early.
 */
export async function collectMetaTemplates(
  fetchPage: (url: string) => Promise<MetaTemplatePage>,
  firstUrl: string,
): Promise<{ nodes: MetaTemplateNode[]; pages: number; complete: boolean }> {
  const nodes: MetaTemplateNode[] = [];
  let url: string | undefined = firstUrl;
  let pages = 0;
  while (url && pages < MAX_META_TEMPLATE_PAGES) {
    const page = await fetchPage(url);
    pages += 1;
    nodes.push(...(page.data ?? []));
    const next = page.paging?.next;
    url = next && /^https:\/\/graph\.facebook\.com\//.test(next) ? next : undefined;
  }
  return { nodes, pages, complete: !url };
}

/** Names Meta has that the registry has no row for (any language). Names only. */
export function unregisteredTemplateNames(
  patches: Pick<TemplateSyncPatch, 'name' | 'languageCode'>[],
  registry: Pick<WhatsAppTemplateRecord, 'name' | 'languageCode'>[],
): string[] {
  const known = new Set(registry.map((r) => `${r.name}|${normalizeLang(r.languageCode)}`));
  const out = new Set<string>();
  for (const p of patches) {
    if (!known.has(`${p.name}|${normalizeLang(p.languageCode)}`)) out.add(p.name);
  }
  return [...out].sort();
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
