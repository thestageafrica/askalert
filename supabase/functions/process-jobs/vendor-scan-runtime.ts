/**
 * Glue for the scan_vendor_document job (Prompt 70).
 * The rules live in packages/db/src/vendor-document-scan.ts and are bundled into
 * vendor-scan-bundle.js (node scripts/bundle-vendor-scan.mjs).
 * Never log file names, paths or file contents here.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { callVendorScanner, runVendorDocumentScan, scanWithColdStart } from './vendor-scan-bundle.js';

type JobClient = ReturnType<typeof createClient>;

type ScanOutcome = { state: string; reason?: string; why?: string };

const BUCKET = 'vendor-documents';

export async function runScanVendorDocumentJob(
  client: JobClient,
  documentId: string,
  attempt: { number: number; max: number },
): Promise<ScanOutcome> {
  const deps = {
    async loadDocument(id: string) {
      const { data, error } = await client
        .from('vendor_documents')
        .select('id, status, bytes, storage_path')
        .eq('id', id)
        .maybeSingle();
      if (error) throw new Error('document_lookup_failed');
      if (!data) return null;
      return {
        id: String(data.id),
        status: String(data.status),
        bytes: Number(data.bytes),
        storagePath: String(data.storage_path),
      };
    },

    // The address is in app_runtime_config. The token is only a function secret.
    async loadEndpoint() {
      // An admin can switch the scanner off; files then go to a person.
      const { data: settings, error: settingsError } = await client
        .from('visit_photo_settings')
        .select('scanner_enabled')
        .eq('id', 'default')
        .maybeSingle();
      if (settingsError) throw new Error('config_lookup_failed');
      if ((settings as { scanner_enabled?: unknown } | null)?.scanner_enabled === false) return null;
      const token = (Deno.env.get('VENDOR_SCANNER_TOKEN') ?? '').trim();
      if (!token) return null;
      const { data, error } = await client
        .from('app_runtime_config')
        .select('value')
        .eq('key', 'vendor_scanner_url')
        .maybeSingle();
      if (error) throw new Error('config_lookup_failed');
      const url = String(data?.value ?? '').trim();
      return url ? { url, token } : null;
    },

    async markScanning(id: string) {
      const { error } = await client.rpc('record_vendor_document_scan', {
        p_document_id: id,
        p_outcome: 'scanning',
        p_detail: null,
      });
      if (error) throw new Error('mark_scanning_failed');
    },

    async download(storagePath: string) {
      const { data, error } = await client.storage.from(BUCKET).download(storagePath);
      if (error || !data) return null;
      return new Uint8Array(await data.arrayBuffer());
    },

    scan(endpoint: { url: string; token: string }, bytes: Uint8Array) {
      return scanWithColdStart({
        scan: (timeoutMs: number) => callVendorScanner({ endpoint, bytes, fetchFn: fetch, timeoutMs }),
        sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
        now: () => Date.now(),
      });
    },

    async recordResult(id: string, outcome: 'clean' | 'rejected', detail: Record<string, unknown>) {
      const { error } = await client.rpc('record_vendor_document_scan', {
        p_document_id: id,
        p_outcome: outcome,
        p_detail: detail,
      });
      if (error) throw new Error('record_scan_failed');
    },

    async recordNotScanned(id: string, reason: string) {
      const { error } = await client.rpc('record_vendor_document_not_scanned', {
        p_document_id: id,
        p_reason: reason,
      });
      if (error) throw new Error('record_not_scanned_failed');
    },

    now: () => new Date(),
  };

  return (await runVendorDocumentScan(deps, documentId, attempt)) as ScanOutcome;
}
