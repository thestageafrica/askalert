'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { hubListConversations, type HubConversationItem } from './conversation-remote';
import { webSupabaseEnabled } from '../supabase-browser';

export type { HubConversationItem };

export function useConversations(mode: 'buyer' | 'vendor'): {
  conversations: HubConversationItem[];
  loading: boolean;
  /** The last try did not work. Rows from before are kept. */
  failed: boolean;
  refresh: () => void;
} {
  const [conversations, setConversations] = useState<HubConversationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const cancelRef = useRef(false);

  useEffect(() => {
    if (!webSupabaseEnabled()) {
      setLoading(false);
      return;
    }
    cancelRef.current = false;
    void hubListConversations(mode).then((result) => {
      if (cancelRef.current) return;
      if ('conversations' in result) {
        setConversations(result.conversations);
      }
      setFailed('error' in result);
      setLoading(false);
    });
    return () => {
      cancelRef.current = true;
    };
  }, [mode, tick]);

  // Stable reference — safe to include in useEffect dependency arrays.
  const refresh = useCallback(() => setTick((n) => n + 1), []);

  return { conversations, loading, failed, refresh };
}
