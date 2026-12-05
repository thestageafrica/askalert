'use client';

import { useCallback, useEffect, useState } from 'react';
import { webSupabaseEnabled } from '../supabase-browser';
import {
  ensureBuyerVendorConversation,
  fetchConversationMessages,
  markConversationRead,
  sendConversationMessage,
  type HubMessage,
} from './conversation-remote';

export function useConversationHub(input: {
  requestId?: string;
  vendorProfileId?: string;
  revision: number;
}): {
  ready: boolean;
  conversationId: string | null;
  hubMessages: HubMessage[];
  sendHubMessage: (body: string) => Promise<{ ok: boolean; filtered?: boolean }>;
} {
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [hubMessages, setHubMessages] = useState<HubMessage[]>([]);
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async (id: string) => {
    const result = await fetchConversationMessages(id, 0);
    if ('messages' in result) {
      setHubMessages(result.messages);
      const maxSeq = result.messages.reduce((max, row) => Math.max(max, row.seq), 0);
      if (maxSeq > 0) {
        void markConversationRead(id, maxSeq);
      }
    }
  }, []);

  useEffect(() => {
    if (!webSupabaseEnabled() || !input.requestId || !input.vendorProfileId) {
      setReady(false);
      setConversationId(null);
      return;
    }

    let cancelled = false;
    void (async () => {
      const ensured = await ensureBuyerVendorConversation(input.requestId!, input.vendorProfileId!);
      if (cancelled || 'error' in ensured) {
        setReady(false);
        return;
      }
      setConversationId(ensured.conversationId);
      setReady(true);
      await refresh(ensured.conversationId);
    })();

    return () => {
      cancelled = true;
    };
  }, [input.requestId, input.vendorProfileId, refresh]);

  useEffect(() => {
    if (!conversationId || !ready) {
      return;
    }
    void refresh(conversationId);
  }, [conversationId, ready, input.revision, refresh]);

  const sendHubMessage = useCallback(
    async (body: string) => {
      if (!conversationId) {
        return { ok: false };
      }
      const result = await sendConversationMessage(conversationId, body);
      if (result.ok) {
        await refresh(conversationId);
      }
      return result;
    },
    [conversationId, refresh],
  );

  return { ready, conversationId, hubMessages, sendHubMessage };
}