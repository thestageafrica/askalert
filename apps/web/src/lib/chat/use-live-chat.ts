'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { loadChatCost, type ChatCosts } from '../app/chat-media-cost';
import { sendChatPhoto } from '../app/chat-photo';
import { fetchChatPage, hubMarkRead, markConversationRead, sendConversationMessage, type HubMessage } from '../app/conversation-remote';
import { useChatLive } from '../app/use-chat-live';
import { addOlder, mergeNewest, toOutgoing, type Outgoing } from './chat-flow';

export type LiveChat = {
  status: 'loading' | 'ready' | 'failed';
  messages: HubMessage[];
  more: boolean;
  loadingOlder: boolean;
  loadOlder: () => Promise<void>;
  reload: () => Promise<void>;
  /** Messages on their way, or not sent. They live in memory only and are gone when the chat is closed. */
  outgoing: Outgoing<File>[];
  send: (text: string, photos: readonly File[]) => void;
  retry: (id: string) => void;
  discard: (id: string) => void;
  /** True after a message in which contact details were hidden. */
  masked: boolean;
  cost: ChatCosts | null;
  refreshCost: () => void;
  revision: number;
};

let made = 0;
const newId = () => `out-${(made += 1)}`;

/** One open chat, the same for buyers and vendors: pages of messages, sending, and what the next message costs. */
export function useLiveChat(conversationId: string, mode: 'buyer' | 'vendor', onSent: () => void): LiveChat {
  const revision = useChatLive(conversationId);
  const [status, setStatus] = useState<LiveChat['status']>('loading');
  const [messages, setMessages] = useState<HubMessage[]>([]);
  const [more, setMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [outgoing, setOutgoing] = useState<Outgoing<File>[]>([]);
  const [masked, setMasked] = useState(false);
  const [cost, setCost] = useState<ChatCosts | null>(null);
  const loaded = useRef<HubMessage[]>([]);
  const alive = useRef(true);
  const queue = useRef<Promise<void>>(Promise.resolve());

  const show = (next: HubMessage[]) => {
    loaded.current = next;
    setMessages(next);
  };

  const reload = useCallback(async () => {
    const page = await fetchChatPage(conversationId, null);
    if (!alive.current) return;
    if ('error' in page) {
      setStatus((now) => (now === 'ready' ? now : 'failed'));
      return;
    }
    const first = loaded.current.length === 0;
    const merged = mergeNewest(loaded.current, page.messages);
    show(merged.messages);
    if (first || merged.gap) setMore(page.more);
    setStatus('ready');
    const last = page.messages[page.messages.length - 1];
    if (last) {
      void markConversationRead(conversationId, last.seq);
      void hubMarkRead(conversationId, mode);
    }
  }, [conversationId, mode]);

  const loadOlder = useCallback(async () => {
    const first = loaded.current[0];
    if (!first) return;
    setLoadingOlder(true);
    const page = await fetchChatPage(conversationId, first.seq);
    if (!alive.current) return;
    if ('messages' in page) {
      show(addOlder(loaded.current, page.messages));
      setMore(page.more);
    }
    setLoadingOlder(false);
  }, [conversationId]);

  const refreshCost = useCallback(() => {
    void loadChatCost(mode).then((next) => alive.current && setCost(next));
  }, [mode]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    void reload();
  }, [reload, revision]);
  useEffect(() => refreshCost(), [refreshCost]);

  // A photo is checked after it is sent. Look again until that is done.
  const checking = messages.some((m) => m.photos.some((p) => p.status === 'scanning') && Date.now() - Date.parse(m.created_at) < 10 * 60 * 1000);
  useEffect(() => {
    if (!checking) return;
    const timer = setTimeout(() => void reload(), 4000);
    return () => clearTimeout(timer);
  }, [checking, messages, reload]);

  const deliver = useCallback(async (item: Outgoing<File>) => {
    const result = item.photo
      ? await sendChatPhoto({ conversationId, file: item.photo, caption: item.text })
      : await sendConversationMessage(conversationId, item.text);
    if (result.ok) {
      onSent();
      await reload();
      if ('filtered' in result) setMasked(Boolean(result.filtered));
      setOutgoing((now) => now.filter((o) => o.id !== item.id));
    } else {
      setOutgoing((now) => now.map((o) => (o.id === item.id
        ? { ...o, state: 'failed', problem: result.error ?? 'It did not send. Try again.', upgrade: Boolean(result.planBlocked) } : o)));
    }
    refreshCost();
  }, [conversationId, onSent, refreshCost, reload]);

  // One at a time, so messages arrive in the order they were written.
  const enqueue = useCallback((items: Outgoing<File>[]) => {
    for (const item of items) queue.current = queue.current.then(() => deliver(item)).catch(() => undefined);
  }, [deliver]);

  const send = useCallback((text: string, photos: readonly File[]) => {
    const items = toOutgoing(text.trim(), photos, newId);
    setMasked(false);
    setOutgoing((now) => [...now, ...items]);
    enqueue(items);
  }, [enqueue]);

  const retry = useCallback((id: string) => {
    const item = outgoing.find((o) => o.id === id);
    if (!item) return;
    setOutgoing((now) => now.map((o) => (o.id === id ? { ...o, state: 'sending', problem: null, upgrade: false } : o)));
    enqueue([item]);
  }, [enqueue, outgoing]);

  const discard = useCallback((id: string) => setOutgoing((now) => now.filter((o) => o.id !== id)), []);

  return { status, messages, more, loadingOlder, loadOlder, reload, outgoing, send, retry, discard, masked, cost, refreshCost, revision };
}
