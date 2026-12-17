'use client';

import { useCallback, useEffect, useState } from 'react';
import { webSupabaseEnabled } from '../supabase-browser';
import {
  ensureBuyerVendorConversation,
  fetchConversationMessages,
  isUuid,
  markConversationRead,
  sendConversationMessage,
  type HubMessage,
} from './conversation-remote';

export function useConversationHub(input: {
  conversationId?: string | null;
  requestId?: string;
  vendorProfileId?: string;
  revision: number;
}): {
  ready: boolean;
  conversationId: string | null;
  hubMessages: HubMessage[];
  sendHubMessage: (
    body: string,
  ) => Promise<{ ok: boolean; filtered?: boolean; error?: string; planBlocked?: boolean }>;
  /** Fetch the messages again, for example after a photo was sent. */
  refreshMessages: () => Promise<void>;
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
    if (!webSupabaseEnabled()) {
      setReady(false);
      setConversationId(null);
      return;
    }

    const directId =
      input.conversationId && isUuid(input.conversationId) ? input.conversationId : null;

    let cancelled = false;
    void (async () => {
      if (directId) {
        setConversationId(directId);
        setReady(true);
        await refresh(directId);
        return;
      }

      if (!input.requestId || !input.vendorProfileId) {
        setReady(false);
        setConversationId(null);
        return;
      }

      const ensured = await ensureBuyerVendorConversation(input.requestId, input.vendorProfileId);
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
  }, [input.conversationId, input.requestId, input.vendorProfileId, refresh]);

  useEffect(() => {
    if (!conversationId || !ready) {
      return;
    }
    void refresh(conversationId);
  }, [conversationId, ready, input.revision, refresh]);

  // A photo is checked for viruses after it is sent. Look again until the check is done.
  const photosChecking = hubMessages.some(
    (message) => message.photos.some((photo) => photo.status === 'scanning') && Date.now() - new Date(message.created_at).getTime() < 10 * 60 * 1000,
  );
  useEffect(() => {
    if (!conversationId || !ready || !photosChecking) {
      return;
    }
    const timer = setTimeout(() => void refresh(conversationId), 4000);
    return () => clearTimeout(timer);
  }, [conversationId, ready, photosChecking, hubMessages, refresh]);

  const sendHubMessage = useCallback(
    async (body: string) => {
      if (!conversationId) {
        return { ok: false, error: 'no_conversation' };
      }
      const result = await sendConversationMessage(conversationId, body);
      if (result.ok) {
        await refresh(conversationId);
      }
      return result;
    },
    [conversationId, refresh],
  );

  const refreshMessages = useCallback(async () => {
    if (conversationId) {
      await refresh(conversationId);
    }
  }, [conversationId, refresh]);

  return { ready, conversationId, hubMessages, sendHubMessage, refreshMessages };
}
