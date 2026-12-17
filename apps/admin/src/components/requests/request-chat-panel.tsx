'use client';

import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { Button, cn } from '@askalert/ui';
import { adminRpc } from '../../lib/admin-rpc';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { useAdminStore } from '../../lib/admin-store';
import { formatWhen } from '../../lib/request-admin';
import { EmptyState, Panel } from '../admin-ui';
import { AdminChatPhotos } from '../support/admin-chat-photos';
import { photosSchema, showsText } from '../../lib/chat-photos';

const listSchema = z.array(
  z.object({
    id: z.string(),
    role: z.string(),
    body: z.string().nullish().transform((v) => v ?? ''),
    created_at: z.string(),
    photos: photosSchema,
  }),
);
type Line = z.infer<typeof listSchema>[number];

const WHO: Record<string, string> = { buyer: 'Buyer', admin: 'AskAlert team', agent: 'AskAlert assistant', bot: 'AskAlert assistant', system: 'AskAlert' };

/** The chat with the buyer about this request, so a reply is read where the message was sent from. */
export function RequestChatPanel({ requestId }: { requestId: string }) {
  const { role } = useAdminStore();
  const allowed = role === 'super_admin' || role === 'operations' || role === 'support';
  const [lines, setLines] = useState<Line[] | null | undefined>(undefined);

  const load = useCallback(async () => {
    const db = adminBrowserClient();
    if (!db) return;
    const { data, error } = await adminRpc(db, 'admin_request_chat', { p_request_id: requestId });
    const parsed = listSchema.safeParse(data);
    setLines(!error && parsed.success ? parsed.data : null);
  }, [requestId]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  if (!allowed) return null;
  return (
    <Panel
      title="Chat with the buyer"
      description="Messages from the team and the buyer's replies in the app. Send a message from the actions on this page."
      actions={
        <Button type="button" variant="secondary" onClick={() => void load()}>
          Refresh
        </Button>
      }
    >
      {lines === undefined ? (
        <div className="h-20 animate-pulse rounded-xl bg-card-muted" aria-busy="true" />
      ) : lines === null ? (
        <p className="text-sm text-muted-foreground">The chat could not be loaded.</p>
      ) : lines.length === 0 ? (
        <EmptyState title="No messages yet" description="When the team or the buyer writes in the app, it shows here." />
      ) : (
        <ol className="max-h-[28rem] space-y-3 overflow-y-auto pr-1">
          {lines.map((m) => {
            const mine = m.role === 'admin';
            return (
              <li key={m.id} className={cn('flex flex-col', mine ? 'items-end' : 'items-start')}>
                <p className="mb-1 px-1 text-[11px] font-bold text-muted-foreground">
                  {WHO[m.role] ?? m.role} · {formatWhen(m.created_at)}
                </p>
                <p
                  className={cn(
                    'max-w-[85%] whitespace-pre-line break-words rounded-2xl px-3.5 py-2.5 text-sm',
                    mine ? 'rounded-tr-md border border-orange-500/25 bg-orange-500/12' : 'rounded-tl-md border border-border/60 bg-card-muted',
                  )}
                >
                  {showsText(m.body, m.photos) ? m.body : null}
                  <AdminChatPhotos photos={m.photos} />
                </p>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}
