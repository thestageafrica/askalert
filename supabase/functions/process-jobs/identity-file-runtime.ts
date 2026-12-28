/** Takes vendor identity files out of storage once their time is up. Returns counts only: never log a path or a name. */
type DeleteClient = {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  storage: { from: (bucket: string) => { remove: (paths: string[]) => Promise<{ error: unknown }> } };
};

export async function deleteOldIdentityFiles(client: DeleteClient): Promise<{ ok: boolean; due: number; deleted: number }> {
  const due = await client.rpc('service_identity_files_to_delete', { p_limit: 40 });
  if (due.error || !Array.isArray(due.data)) return { ok: false, due: 0, deleted: 0 };
  const files = due.data as { id: string; storage_path: string }[];
  if (files.length === 0) return { ok: true, due: 0, deleted: 0 };
  // The record changes only after the files are gone, so a failure here is tried again on the next run.
  const { error } = await client.storage.from('vendor-documents').remove(files.map((file) => file.storage_path));
  if (error) return { ok: false, due: files.length, deleted: 0 };
  const done = await client.rpc('service_identity_files_deleted', { p_ids: files.map((file) => file.id) });
  return { ok: !done.error, due: files.length, deleted: done.error ? 0 : Number(done.data) };
}
