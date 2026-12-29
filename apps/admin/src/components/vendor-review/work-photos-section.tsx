'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { z } from 'zod';
import { adminRpc } from '../../lib/admin-rpc';
import { useAdminStore } from '../../lib/admin-store';
import { can } from '../../lib/permissions';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { MediaThumb } from '../support/admin-chat-photos';

const photosSchema = z.array(z.object({ id: z.string(), thumb: z.string().nullable(), caption: z.string(), status: z.string(), hidden: z.boolean() }));
type Photo = z.infer<typeof photosSchema>[number];

/** The vendor's work photos. Taking one down needs a reason, which the audit log keeps. */
export function WorkPhotosSection({ vendorId }: { vendorId: string }) {
  const { role } = useAdminStore();
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [asking, setAsking] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const allowed = can(role, 'admin_vendor_portfolio');

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client || !allowed) return;
    const { data, error } = await adminRpc(client, 'admin_vendor_portfolio', { p_vendor: vendorId });
    const parsed = photosSchema.safeParse(data);
    if (!error && parsed.success) setPhotos(parsed.data);
    else setProblem('The work photos did not load.');
  }, [vendorId, allowed]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!allowed || (photos.length === 0 && !problem)) return null;
  const remove = async (id: string) => {
    const client = adminBrowserClient();
    if (!client) return;
    const { error } = await adminRpc(client, 'admin_portfolio_remove', { p_image: id, p_reason: reason.trim() });
    setProblem(error ? 'That did not work. Give a reason of at least 5 characters and try again.' : null);
    if (error) return;
    setAsking(null);
    setReason('');
    await load();
  };
  return (
    <section className="space-y-3 rounded-2xl border border-border bg-card p-5">
      <h2 className="text-lg font-extrabold">Work photos</h2>
      {problem ? <p role="alert" className="text-sm text-danger">{problem}</p> : null}
      <ul className="flex flex-wrap gap-4">
        {photos.map((p) => (
          <li key={p.id} className="w-40 space-y-1">
            <MediaThumb kind="image" thumb={p.thumb} bucket="vendor-portfolio" />
            <p className="break-words text-xs text-muted-foreground">{p.caption || 'No caption'}. {p.status !== 'clean' ? 'Being checked' : p.hidden ? 'Hidden by the vendor' : 'Shown to buyers'}.</p>
            {asking === p.id ? (
              <>
                <Input label="Why remove it?" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
                <Button type="button" className="min-h-11" disabled={reason.trim().length < 5} onClick={() => void remove(p.id)}>Remove for good</Button>
              </>
            ) : <Button type="button" variant="secondary" className="min-h-11" onClick={() => { setAsking(p.id); setReason(''); }}>Remove</Button>}
          </li>
        ))}
      </ul>
    </section>
  );
}
