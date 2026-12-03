import type { GraphClientOptions } from '../http';

export async function uploadWhatsAppMedia(
  options: GraphClientOptions,
  input: { bytes: Uint8Array; mimeType: string; filename: string },
): Promise<{ ok: true; mediaId: string } | { ok: false; error: string }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const url = `https://graph.facebook.com/${options.graphVersion}/${options.phoneNumberId}/media`;
  const form = new FormData();
  form.set('messaging_product', 'whatsapp');
  form.set('type', input.mimeType);
  const copy = new Uint8Array(input.bytes.byteLength);
  copy.set(input.bytes);
  form.set('file', new Blob([copy.buffer], { type: input.mimeType }), input.filename);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 20_000);
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${options.accessToken}` },
      body: form,
      signal: controller.signal,
    });
    const body = (await response.json().catch(() => null)) as { id?: string } | null;
    if (!response.ok || !body?.id) return { ok: false, error: 'media_upload_failed' };
    return { ok: true, mediaId: body.id };
  } catch {
    return { ok: false, error: 'media_upload_failed' };
  } finally {
    clearTimeout(timer);
  }
}
