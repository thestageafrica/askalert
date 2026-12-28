/** Takes out of storage the chat photos their sender deleted or that are past keeping. Never logs paths. */
type PurgeClient = {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  storage: { from: (bucket: string) => { remove: (paths: string[]) => Promise<{ error: unknown }> } };
};

export async function purgeRemovedChatPhotos(client: PurgeClient): Promise<{ claimed: number; removed: number }> {
  const claimed = await client.rpc('service_chat_photos_to_purge', { p_limit: 40 });
  const rows = !claimed.error && Array.isArray(claimed.data) ? (claimed.data as { id: string; storage_path: string }[]) : [];
  if (rows.length === 0) return { claimed: 0, removed: 0 };
  const { error } = await client.storage.from('chat-media').remove(rows.map((r) => r.storage_path));
  if (error) return { claimed: rows.length, removed: 0 };
  await client.rpc('service_mark_chat_photos_purged', { p_ids: rows.map((r) => r.id) });
  return { claimed: rows.length, removed: rows.length };
}
