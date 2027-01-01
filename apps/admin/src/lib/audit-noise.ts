import { z } from 'zod';
import { adminRpc } from './admin-rpc';
import { adminBrowserClient } from './supabase-browser';
import { usageProblem } from './usage-settings';

const count = z.number().int().nonnegative();
const noiseSchema = z.object({ waves: count, waves_kept: count, runs: count, days: count, rows: count, bytes: count, frees: count });
export type AuditNoise = z.infer<typeof noiseSchema>;
const batchSchema = z.object({ waves: count, runs: count, busy: z.boolean(), run: z.string().nullable(), done: z.boolean() });
type Batch = z.infer<typeof batchSchema>;

/** The numbers before anything is removed. */
export async function readAuditNoise(): Promise<{ data: AuditNoise | null; error: string | null }> {
  const client = adminBrowserClient();
  if (!client) return { data: null, error: 'Sign in required.' };
  const res = await adminRpc(client, 'admin_audit_noise');
  const parsed = noiseSchema.safeParse(res.data);
  return parsed.success ? { data: parsed.data, error: null } : { data: null, error: 'Could not count the rows. Try again.' };
}

async function oneBatch(run: string | null, reason: string): Promise<Batch | string> {
  const client = adminBrowserClient();
  if (!client) return 'Sign in required.';
  const res = await adminRpc(client, 'admin_audit_noise_clean', { p_run: run, p_reason: reason });
  if (res.error) return usageProblem(res.error.message);
  const parsed = batchSchema.safeParse(res.data);
  return parsed.success ? parsed.data : 'The answer could not be read.';
}

/** Small batches, one after the other, until none is left. It stops at the first problem; what went already stays gone. */
export async function removeAuditNoise(reason: string, onProgress: (removed: number) => void, batch: typeof oneBatch = oneBatch): Promise<{ removed: number; error: string | null }> {
  let run: string | null = null;
  let removed = 0;
  for (let i = 0; i < 500; i += 1) {
    const res = await batch(run, reason);
    if (typeof res === 'string') return { removed, error: res };
    if (res.busy) return { removed, error: 'The nightly clean-up is working on the same rows. Try again in a few minutes.' };
    run = res.run;
    removed += res.waves + res.runs;
    onProgress(removed);
    if (res.done) return { removed, error: null };
  }
  return { removed, error: 'There is more to remove. Press the button again.' };
}
