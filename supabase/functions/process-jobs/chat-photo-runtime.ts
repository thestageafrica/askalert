/** Takes out of storage the photos that were deleted or are past keeping. Never logs paths. */
type PurgeClient = {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  storage: { from: (bucket: string) => { remove: (paths: string[]) => Promise<{ error: unknown }> } };
};

async function purge(client: PurgeClient, bucket: string, list: string, mark: string): Promise<{ claimed: number; removed: number }> {
  const claimed = await client.rpc(list, { p_limit: 40 });
  const rows = !claimed.error && Array.isArray(claimed.data) ? (claimed.data as { id: string; storage_path: string }[]) : [];
  if (rows.length === 0) return { claimed: 0, removed: 0 };
  const { error } = await client.storage.from(bucket).remove(rows.map((r) => r.storage_path));
  if (error) return { claimed: rows.length, removed: 0 };
  await client.rpc(mark, { p_ids: rows.map((r) => r.id) });
  return { claimed: rows.length, removed: rows.length };
}

export const purgeRemovedChatPhotos = (client: PurgeClient) =>
  purge(client, 'chat-media', 'service_chat_photos_to_purge', 'service_mark_chat_photos_purged');

/** Work photos: removed ones, those of a deleted account, refused ones after a week, and uploads that never finished. */
export const purgeRemovedWorkPhotos = (client: PurgeClient) =>
  purge(client, 'vendor-portfolio', 'service_portfolio_to_purge', 'service_mark_portfolio_purged');

/** Ivy Club pictures: removed ones, refused ones after a week, and uploads that never finished. */
export const purgeRemovedClubImages = (client: PurgeClient) =>
  purge(client, 'club-media', 'service_club_images_to_purge', 'service_mark_club_images_purged');
