'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { hubListConversations, type HubConversationItem } from './conversation-remote';
import { webSupabaseEnabled } from '../supabase-browser';

export type { HubConversationItem };

export function useConversations(mode: 'buyer' | 'vendor'): {
  conversations: HubConversationItem[];
  loading: boolean;
  refresh: () => void;
} {
  const [conversations, setConversations] = useState<HubConversationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const cancelRef = useRef(false);

  useEffect(() => {
    if (!webSupabaseEnabled()) {
      setLoading(false);
      return;
    }
    cancelRef.current = false;
    setLoading(true);
    void hubListConversations(mode).then((result) => {
      if (cancelRef.current) return;
      if ('conversations' in result) {
        setConversations(result.conversations);
      }
      setLoading(false);
    });
    return () => {
      cancelRef.current = true;
    };
  }, [mode, tick]);

  // Stable reference — safe to include in useEffect dependency arrays.
  const refresh = useCallback(() => setTick((n) => n + 1), []);

  return { conversations, loading, refresh };
}
