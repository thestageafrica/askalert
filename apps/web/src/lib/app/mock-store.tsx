'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { maskContactDetails } from '@askalert/channels';
import { useAuth } from '../auth/auth-provider';
import { authClient } from '../auth/supabase-auth';
import {
  cancelRemoteBuyerRequest,
  createRemoteBuyerRequest,
  listRemoteBuyerRequests,
} from './buyer-remote';
import type {
  AccountSettings,
  AppRequest,
  ChatMedia,
  ChatMessage,
  ChatThread,
  InvolvementMode,
  Quote,
  RequestStatus,
} from './types';
import { webSupabaseEnabled } from '../supabase-browser';
import { browserSafeAccount } from '../privacy/browser-safe';

/** Chats and account settings only. Requests live in Supabase (Prompt 81). */
const DEFAULT_STORAGE_KEY = 'askalert.mock.v1';

type PersistedMock = {
  chats: ChatThread[];
  account: AccountSettings;
  notifyInterest: string[];
};

function readPersisted(storageKey: string): PersistedMock | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (!raw) {
      return null;
    }
    return JSON.parse(raw) as PersistedMock;
  } catch {
    return null;
  }
}

function writePersisted(storageKey: string, data: PersistedMock): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.sessionStorage.setItem(storageKey, JSON.stringify({ ...data, account: browserSafeAccount(data.account) }));
  } catch {
    // Ignore quota / private-mode failures.
  }
}

type SendChatResult = {
  message: ChatMessage;
  masked: boolean;
};

type MockStore = {
  ready: boolean;
  requests: AppRequest[];
  chats: ChatThread[];
  account: AccountSettings;
  notifyInterest: string[];
  /** Prompt 96: true while the seeded chat thread still feeds Messages. */
  usingMockFallback: boolean;
  latestRequest: AppRequest | null;
  getRequest: (id: string) => AppRequest | undefined;
  getChat: (id: string) => ChatThread | undefined;
  createRequest: (input: {
    categorySlug: string;
    categoryName: string;
    title: string;
    involvement: InvolvementMode;
    answers: Record<string, unknown>;
    payload?: AppRequest['payload'];
  }) => Promise<AppRequest>;
  refreshRequests: () => Promise<void>;
  setRequestStatus: (id: string, status: RequestStatus) => void;
  cancelRequest: (id: string, reason?: string) => Promise<void>;
  markBooked: (requestId: string, quote: Quote) => void;
  toggleAgentControl: (chatId: string) => void;
  sendChatMessage: (
    chatId: string,
    text: string,
    options?: { from?: ChatThread['messages'][number]['from']; media?: ChatMedia[] },
  ) => SendChatResult | null;
  markChatRead: (chatId: string) => void;
  addSavedReply: (text: string) => void;
  removeSavedReply: (text: string) => void;
  updateAccount: (patch: Partial<AccountSettings>) => void;
  addNotifyInterest: (slug: string) => void;
};

const MockStoreContext = createContext<MockStore | null>(null);

const defaultAccount: AccountSettings = {
  phone: '',
  notifyQuotes: true,
  notifyChat: true,
  notifyMarketing: false,
  language: 'en',
  savedReplies: [
    'Is Wi‑Fi included?',
    'Can you do a better rate?',
    'Send house rules',
    'I want to book',
  ],
};

function clock(): string {
  return new Date().toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' });
}

const VENDOR_REPLIES = [
  'Yes, that works on our side.',
  'I can hold it for two hours if you are ready to book.',
  'Wi‑Fi is included and self check-in is fine.',
  'Thanks — send the booking when you are ready.',
];

export function MockStoreProvider({
  children,
  storageKey = DEFAULT_STORAGE_KEY,
}: {
  children: ReactNode;
  /** Mode-scoped session key so buyer/vendor local prefs stay separate. */
  storageKey?: string;
}) {
  const [ready, setReady] = useState(false);
  const [requests, setRequests] = useState<AppRequest[]>([]);
  const [chats, setChats] = useState<ChatThread[]>([]);
  const { user, supabaseConfigured } = useAuth();
  const [account, setAccount] = useState<AccountSettings>(defaultAccount);
  const [notifyInterest, setNotifyInterest] = useState<string[]>([]);
  const vendorTimers = useRef<Record<string, number>>({});
  const supabaseOn = webSupabaseEnabled() && supabaseConfigured;
  const demoChatIdRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const saved = readPersisted(storageKey);
      if (supabaseOn) {
        // Live path: hub conversations only — clear seeded mock chats.
        setChats([]);
        setAccount(saved?.account ?? defaultAccount);
        setNotifyInterest(saved?.notifyInterest ?? []);
        writePersisted(storageKey, {
          chats: [],
          account: saved?.account ?? defaultAccount,
          notifyInterest: saved?.notifyInterest ?? [],
        });
        if (!cancelled) {
          setReady(true);
        }
        return;
      }

      const demo = await import('./buyer-chat-demo');
      if (cancelled) {
        return;
      }
      demoChatIdRef.current = demo.DEMO_CHAT_SEED.id;
      const seed = demo.DEMO_CHAT_SEED;
      if (saved) {
        setChats(saved.chats?.length ? saved.chats : [seed]);
        setAccount(saved.account ?? defaultAccount);
        setNotifyInterest(saved.notifyInterest ?? []);
      } else {
        setChats([seed]);
      }
      if (typeof window !== 'undefined') {
        try {
          const raw = window.sessionStorage.getItem(storageKey);
          if (raw) {
            const parsed = JSON.parse(raw) as { requests?: unknown };
            if (Array.isArray(parsed.requests)) {
              writePersisted(storageKey, {
                chats: saved?.chats?.length ? saved.chats : [seed],
                account: saved?.account ?? defaultAccount,
                notifyInterest: saved?.notifyInterest ?? [],
              });
            }
          }
        } catch {
          // Ignore.
        }
      }
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [storageKey, supabaseOn]);

  const refreshRequests = useCallback(async () => {
    const client = authClient();
    if (!supabaseConfigured || !client || !user) {
      setRequests([]);
      return;
    }
    const result = await listRemoteBuyerRequests(client);
    if (result.ok) {
      setRequests(result.requests);
    }
  }, [supabaseConfigured, user]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const client = authClient();
      if (!supabaseConfigured || !client || !user) {
        if (!cancelled) setRequests([]);
        return;
      }
      const result = await listRemoteBuyerRequests(client);
      if (!cancelled && result.ok) {
        setRequests(result.requests);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [supabaseConfigured, user]);

  useEffect(() => {
    if (!ready) {
      return;
    }
    writePersisted(storageKey, { chats, account, notifyInterest });
  }, [ready, chats, account, notifyInterest, storageKey]);

  const getRequest = useCallback(
    (id: string) => requests.find((request) => request.id === id),
    [requests],
  );

  const getChat = useCallback(
    (id: string) => chats.find((chat) => chat.id === id),
    [chats],
  );

  const scheduleVendorReply = useCallback((chatId: string) => {
    if (typeof window === 'undefined') {
      return;
    }
    if (process.env.NODE_ENV === 'production') {
      // Still allow demo simulation in static export preview.
    }
    window.clearTimeout(vendorTimers.current[chatId]);
    setChats((current) =>
      current.map((chat) => (chat.id === chatId ? { ...chat, typing: true } : chat)),
    );
    vendorTimers.current[chatId] = window.setTimeout(() => {
      const reply =
        VENDOR_REPLIES[Math.floor(Math.random() * VENDOR_REPLIES.length)] ??
        VENDOR_REPLIES[0]!;
      const at = clock();
      setChats((current) =>
        current.map((chat) =>
          chat.id === chatId
            ? {
                ...chat,
                typing: false,
                unreadCount: chat.unreadCount + 1,
                messages: [
                  ...chat.messages,
                  {
                    id: `${chatId}_vendor_${Date.now()}`,
                    from: 'vendor',
                    text: reply,
                    at,
                    deliveredAt: at,
                  },
                ],
              }
            : chat,
        ),
      );
    }, 900 + Math.floor(Math.random() * 900));
  }, []);

  const createRequest: MockStore['createRequest'] = useCallback(
    async (input) => {
      const client = authClient();
      if (!supabaseConfigured || !client || !user) {
        throw new Error('Sign in to send your ask.');
      }

      const areaSlug = input.payload?.location.locationSlug || 'lagos:lekki';
      const res = await createRemoteBuyerRequest(client, {
        categorySlug: input.categorySlug,
        categoryName: input.categoryName,
        title: input.title,
        areaSlug,
        involvement: input.involvement,
        answers: input.answers,
        payload: input.payload,
      });
      if (!res.ok) {
        throw new Error(res.error);
      }

      const at = clock();
      const chatId = `chat_${res.requestId}`;
      const request: AppRequest = {
        id: res.requestId,
        categorySlug: input.categorySlug,
        categoryName: input.categoryName,
        title: input.title,
        status: 'searching',
        involvement: input.involvement,
        answers: input.answers,
        payload: input.payload,
        createdAt: new Date().toISOString(),
        quotes: [],
        chatId,
      };
      const chat: ChatThread = {
        id: chatId,
        requestId: res.requestId,
        vendorAlias: 'AskAlert',
        missionTag: `${input.categoryName} · new ask`,
        agentInControl: input.involvement !== 'match',
        unreadCount: 0,
        messages: [
          {
            id: `${chatId}_m1`,
            from: 'agent',
            text: 'Got it. I’m asking verified vendors now.',
            at,
            deliveredAt: at,
            readAt: at,
          },
          {
            id: `${chatId}_m2`,
            from: 'system',
            text: 'Contact details are shared after payment.',
            at,
          },
        ],
      };

      setRequests((current) => [request, ...current.filter((item) => item.id !== request.id)]);
      setChats((current) => [chat, ...current.filter((item) => item.requestId !== request.id)]);
      return request;
    },
    [supabaseConfigured, user],
  );

  const setRequestStatus = useCallback((id: string, status: RequestStatus) => {
    setRequests((current) =>
      current.map((request) => (request.id === id ? { ...request, status } : request)),
    );
  }, []);

  const cancelRequest = useCallback(
    async (id: string, reason = '') => {
      const client = authClient();
      if (supabaseConfigured && client && user && /^[0-9a-f-]{36}$/i.test(id)) {
        await cancelRemoteBuyerRequest(client, id, reason);
      }
      setRequests((current) => current.filter((request) => request.id !== id));
    },
    [supabaseConfigured, user],
  );

  const markBooked = useCallback((requestId: string, quote: Quote) => {
    const at = clock();
    setRequests((current) =>
      current.map((request) =>
        request.id === requestId ? { ...request, status: 'booked' } : request,
      ),
    );
    setChats((current) =>
      current.map((chat) =>
        chat.requestId === requestId
          ? {
              ...chat,
              vendorAlias: quote.vendorAlias,
              messages: [
                ...chat.messages,
                {
                  id: `${chat.id}_booked`,
                  from: 'system',
                  text: `Booked with ${quote.vendorAlias}. Contact details unlock next.`,
                  at,
                },
              ],
            }
          : chat,
      ),
    );
  }, []);

  const toggleAgentControl = useCallback((chatId: string) => {
    setChats((current) =>
      current.map((chat) =>
        chat.id === chatId ? { ...chat, agentInControl: !chat.agentInControl } : chat,
      ),
    );
  }, []);

  const sendChatMessage: MockStore['sendChatMessage'] = useCallback(
    (chatId, text, options = {}) => {
      const from = options.from ?? 'buyer';
      const mask = from === 'buyer' || from === 'vendor' ? maskContactDetails(text) : {
        text,
        masked: false,
        reasons: [] as string[],
      };
      const at = clock();
      const message: ChatMessage = {
        id: `${chatId}_${Date.now()}`,
        from,
        text: mask.text,
        at,
        filtered: mask.masked,
        deliveredAt: at,
        media: options.media,
      };

      setChats((current) =>
        current.map((chat) =>
          chat.id === chatId
            ? {
                ...chat,
                messages: [...chat.messages, message],
              }
            : chat,
        ),
      );

      if (from === 'buyer') {
        window.setTimeout(() => {
          setChats((current) =>
            current.map((chat) =>
              chat.id === chatId
                ? {
                    ...chat,
                    messages: chat.messages.map((item) =>
                      item.id === message.id ? { ...item, readAt: clock() } : item,
                    ),
                  }
                : chat,
            ),
          );
        }, 700);
        scheduleVendorReply(chatId);
      }

      return { message, masked: mask.masked };
    },
    [scheduleVendorReply],
  );

  const markChatRead = useCallback((chatId: string) => {
    setChats((current) =>
      current.map((chat) =>
        chat.id === chatId
          ? {
              ...chat,
              unreadCount: 0,
              messages: chat.messages.map((message) =>
                message.from !== 'buyer' && !message.readAt
                  ? { ...message, readAt: clock(), deliveredAt: message.deliveredAt ?? clock() }
                  : message,
              ),
            }
          : chat,
      ),
    );
  }, []);

  const addSavedReply = useCallback((text: string) => {
    const trimmed = text.trim();
    if (!trimmed) {
      return;
    }
    setAccount((current) =>
      current.savedReplies.includes(trimmed)
        ? current
        : { ...current, savedReplies: [...current.savedReplies, trimmed].slice(0, 12) },
    );
  }, []);

  const removeSavedReply = useCallback((text: string) => {
    setAccount((current) => ({
      ...current,
      savedReplies: current.savedReplies.filter((item) => item !== text),
    }));
  }, []);

  const updateAccount = useCallback((patch: Partial<AccountSettings>) => {
    setAccount((current) => ({ ...current, ...patch }));
  }, []);

  const addNotifyInterest = useCallback((slug: string) => {
    setNotifyInterest((current) =>
      current.includes(slug) ? current : [...current, slug],
    );
  }, []);

  const usingMockFallback =
    !supabaseOn &&
    Boolean(demoChatIdRef.current) &&
    chats.some((chat) => chat.id === demoChatIdRef.current);

  const value = useMemo<MockStore>(
    () => ({
      ready,
      requests,
      chats,
      account,
      notifyInterest,
      usingMockFallback,
      latestRequest: requests[0] ?? null,
      getRequest,
      getChat,
      createRequest,
      refreshRequests,
      setRequestStatus,
      cancelRequest,
      markBooked,
      toggleAgentControl,
      sendChatMessage,
      markChatRead,
      addSavedReply,
      removeSavedReply,
      updateAccount,
      addNotifyInterest,
    }),
    [
      ready,
      requests,
      chats,
      account,
      notifyInterest,
      usingMockFallback,
      getRequest,
      getChat,
      createRequest,
      refreshRequests,
      setRequestStatus,
      cancelRequest,
      markBooked,
      toggleAgentControl,
      sendChatMessage,
      markChatRead,
      addSavedReply,
      removeSavedReply,
      updateAccount,
      addNotifyInterest,
    ],
  );

  return <MockStoreContext.Provider value={value}>{children}</MockStoreContext.Provider>;
}

export function useMockStore(): MockStore {
  const store = useContext(MockStoreContext);
  if (!store) {
    throw new Error('useMockStore must be used inside MockStoreProvider.');
  }
  return store;
}
