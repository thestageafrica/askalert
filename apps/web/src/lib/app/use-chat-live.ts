'use client';

import { useEffect, useState } from 'react';
import { webBrowserClient } from '../supabase-browser';
import { isUuid } from './conversation-remote';

/**
 * Live chat updates: prefer Supabase Realtime when configured, else poll.
 * Mock store still owns local demo messages; this hook only bumps a revision
 * so the UI can refresh when remote rows change.
 */
/** `chatId` is a hub conversation uuid (/app/chat/open) or a legacy mock thread id. */
export function useChatLive(chatId: string | undefined): number {
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!chatId) {
      return;
    }

    const client = webBrowserClient();
    const hubConversation = isUuid(chatId);
    if (!client) {
      const poll = window.setInterval(() => {
        setRevision((value) => value + 1);
      }, 8_000);
      return () => window.clearInterval(poll);
    }

    const filter = hubConversation
      ? `conversation_id=eq.${chatId}`
      : `thread_id=eq.${chatId}`;

    const channel = client
      .channel(`messages:${chatId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'messages',
          filter,
        },
        () => setRevision((value) => value + 1),
      )
      .subscribe();

    // The live line does the work. This catches what it missed, and only while the chat is in view.
    const look = () => {
      if (document.visibilityState === 'visible') setRevision((value) => value + 1);
    };
    const poll = window.setInterval(look, 15_000);
    document.addEventListener('visibilitychange', look);

    return () => {
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', look);
      void client.removeChannel(channel);
    };
  }, [chatId]);

  return revision;
}
