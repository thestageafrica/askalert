'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type UIEvent,
} from 'react';
import { maskContactDetails } from '@askalert/channels';
import { Button, Input, ScrollArea, cn } from '@askalert/ui';
import {
  authorLabel,
  dayKey,
  formatCountdown,
  filterDeskThreads,
  fillCannedVariables,
  formatWaiting,
  freeformWindowRemainingMs,
  isRetrySafe,
  mapFailReason,
  mergeMessagesById,
  type DeskQueueFilter,
} from '../../lib/whatsapp-desk';
import {
  assignWhatsAppThread,
  deskPoll,
  listCannedReplies,
  loadApprovedTemplates,
  loadThreadMessages,
  loadWhatsAppOpsSummary,
  markWhatsAppThreadRead,
  noteWhatsAppThread,
  replyWhatsAppThread,
  resolveWhatsAppThread,
  setWhatsAppTags,
  takeoverWhatsAppThread,
  type CannedReplyRow,
  type LiveWhatsAppMessage,
  type LiveWhatsAppThread,
  type WhatsAppHealthSnapshot,
} from '../../lib/whatsapp-live';
import { useAdminAuth } from '../../lib/admin-auth';
import { useAdminStore } from '../../lib/admin-store';
import { chatSoundEvents, playAdminSound, rememberOwnAdminAction } from '../../lib/admin-sounds';
import { loadThreadMedia, mediaByMessageId, sendWhatsAppMedia, type DeskMediaItem } from '../../lib/whatsapp-media';
import { MessageMediaBlock } from '../../components/whatsapp-media-view';
import { StatusBadge } from '../../components/admin-ui';
import type { Tone } from '../../lib/status-tone';

const NEAR_BOTTOM_PX = 80;

const QUEUE_FILTERS: Array<{ id: DeskQueueFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'mine', label: 'Mine' },
  { id: 'unassigned', label: 'Unassigned' },
  { id: 'needs_human', label: 'Needs human' },
  { id: 'bot_active', label: 'Bot active' },
  { id: 'vendor', label: 'Vendor' },
  { id: 'resolved', label: 'Resolved' },
];

function syncThreadUrl(threadId: string | null) {
  const url = new URL(window.location.href);
  if (threadId) url.searchParams.set('thread', threadId);
  else url.searchParams.delete('thread');
  window.history.replaceState({}, '', `${url.pathname}${url.search}`);
}

function trimPreview(value: string | null | undefined, max = 72): string {
  const text = (value ?? '').trim();
  if (!text) return 'No messages yet';
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

function deskStatusLabel(status: string): string {
  return status.replaceAll('_', ' ');
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

export default function LiveWhatsAppPage() {
  const { role } = useAdminStore();
  const { ready: authReady, user } = useAdminAuth();
  const readOnly = role === 'read_only';
  const adminId = user?.id ?? null;

  const [threads, setThreads] = useState<LiveWhatsAppThread[]>([]);
  const [messages, setMessages] = useState<LiveWhatsAppMessage[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messageCursor, setMessageCursor] = useState(0);
  const [threadCursor, setThreadCursor] = useState(0);
  const [queueFilter, setQueueFilter] = useState<DeskQueueFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [ops, setOps] = useState<WhatsAppHealthSnapshot | null>(null);
  const [templates, setTemplates] = useState<Array<{ id: string; name: string; body: string }>>(
    [],
  );
  const [cannedReplies, setCannedReplies] = useState<CannedReplyRow[]>([]);
  const [reply, setReply] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const [tagsDraft, setTagsDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [hasEarlier, setHasEarlier] = useState(true);
  const [showNewPill, setShowNewPill] = useState(false);
  const [confirmTakeover, setConfirmTakeover] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [mobileContextOpen, setMobileContextOpen] = useState(false);
  const [showCanned, setShowCanned] = useState(false);
  const [mediaByMessage, setMediaByMessage] = useState<Record<string, DeskMediaItem[]>>({});
  const fileRef = useRef<HTMLInputElement | null>(null);

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const nearBottomRef = useRef(true);
  const selectedIdRef = useRef<string | null>(null);
  const messageCursorRef = useRef(0);
  const threadCursorRef = useRef(0);
  const backoffRef = useRef(0);
  const deepLinkDoneRef = useRef(false);
  const sendReplyRef = useRef<(opts: { takeOver: boolean }) => Promise<void>>(async () => {});
  const inboundSeenRef = useRef<Map<string, string | null> | null>(null);

  selectedIdRef.current = selectedId;
  messageCursorRef.current = messageCursor;
  threadCursorRef.current = threadCursor;

  const selected = useMemo(
    () => threads.find((thread) => thread.id === selectedId) ?? null,
    [threads, selectedId],
  );

  const filtered = useMemo(
    () =>
      filterDeskThreads(threads, queueFilter, {
        adminId,
        query: searchQuery,
      }),
    [threads, queueFilter, adminId, searchQuery],
  );

  useEffect(() => {
    if (!selectedId) {
      setMediaByMessage({});
      return;
    }
    let cancelled = false;
    void loadThreadMedia(selectedId).then((result) => {
      if (cancelled) return;
      setMediaByMessage(mediaByMessageId(result.media));
    });
    return () => {
      cancelled = true;
    };
  }, [selectedId, messageCursor]);

  const windowMs = freeformWindowRemainingMs(
    selected?.lastInboundAt ?? selected?.identityLastInboundAt,
    nowTick,
  );
  const windowOpen = windowMs > 0;

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    nearBottomRef.current = true;
    setShowNewPill(false);
  }, []);

  const onScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    nearBottomRef.current = distance <= NEAR_BOTTOM_PX;
    if (nearBottomRef.current) setShowNewPill(false);
  }, []);

  const markReadForThread = useCallback(
    async (threadId: string, msgs: LiveWhatsAppMessage[]) => {
      const maxSeq = msgs.reduce((max, row) => Math.max(max, row.seq), 0);
      const result = await markWhatsAppThreadRead({
        threadId,
        lastReadSeq: maxSeq > 0 ? maxSeq : null,
      });
      if (result.ok) {
        setThreads((prev) =>
          prev.map((t) =>
            t.id === threadId ? { ...t, unreadCount: 0, lastReadSeq: maxSeq } : t,
          ),
        );
      }
    },
    [],
  );

  const openThread = useCallback(
    async (threadId: string) => {
      setSelectedId(threadId);
      syncThreadUrl(threadId);
      setReply('');
      setFlash(null);
      setConfirmTakeover(false);
      setHasEarlier(true);
      setMobileContextOpen(false);
      const row = threads.find((t) => t.id === threadId);
      setTagsDraft((row?.tags ?? []).join(', '));

      const result = await loadThreadMessages({ threadId, limit: 50 });
      if (result.error) {
        setLoadError(result.error);
        setMessages([]);
        return;
      }
      setLoadError(null);
      setMessages(result.messages);
      setHasEarlier(result.messages.length >= 50);
      const maxSeq = result.messages.reduce((max, row) => Math.max(max, row.seq), 0);
      setMessageCursor(maxSeq);
      messageCursorRef.current = maxSeq;
      void markReadForThread(threadId, result.messages);
      requestAnimationFrame(() => scrollToBottom(false));
    },
    [markReadForThread, scrollToBottom, threads],
  );

  const clearSelection = useCallback(() => {
    setSelectedId(null);
    syncThreadUrl(null);
    setMessages([]);
    setReply('');
    setMobileContextOpen(false);
  }, []);

  const bootstrap = useCallback(async () => {
    const [poll, summary, approved, canned] = await Promise.all([
      deskPoll({
        sinceMessageSeq: 0,
        sinceThreadSeq: 0,
        threadId: null,
        refreshThreadList: true,
      }),
      loadWhatsAppOpsSummary(),
      loadApprovedTemplates(),
      listCannedReplies(),
    ]);
    setOps(summary);
    setTemplates(approved);
    setCannedReplies(canned.replies);
    if (!poll.ok) {
      setLoadError(poll.error);
      return;
    }
    setLoadError(null);
    setThreads(poll.threads);
    inboundSeenRef.current = new Map(poll.threads.map((thread) => [thread.id, thread.lastInboundAt]));
    setMessageCursor(poll.messageCursor);
    setThreadCursor(poll.threadCursor);
  }, []);

  useEffect(() => {
    if (!authReady || !user) return;
    void bootstrap();
  }, [authReady, user, bootstrap]);

  useEffect(() => {
    if (!authReady || !user || deepLinkDoneRef.current) return;
    deepLinkDoneRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const threadId = params.get('thread');
    if (threadId) void openThread(threadId);
  }, [authReady, user, openThread]);

  useEffect(() => {
    if (!selected) return;
    setTagsDraft(selected.tags.join(', '));
  }, [selected?.id, selected?.tags]);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!authReady || !user) return;

    let cancelled = false;
    let timer: number | null = null;

    const schedule = (ms: number) => {
      if (timer != null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void tick();
      }, ms);
    };

    const tick = async () => {
      if (cancelled) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        schedule(15000);
        return;
      }
      const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      const openId = selectedIdRef.current;
      const baseMs = hidden ? 30000 : openId ? 2000 : 8000;
      const delay = baseMs + backoffRef.current;

      const poll = await deskPoll({
        sinceMessageSeq: messageCursorRef.current,
        sinceThreadSeq: threadCursorRef.current,
        threadId: openId,
        refreshThreadList: true,
      });

      if (!poll.ok) {
        backoffRef.current = Math.min(30000, Math.max(2000, backoffRef.current * 2 || 2000));
        setLoadError(poll.error);
        schedule(delay);
        return;
      }

      backoffRef.current = 0;
      setLoadError(null);
      const previousInbound = inboundSeenRef.current;
      if (previousInbound) {
        const events = chatSoundEvents({
          previous: previousInbound,
          threads: poll.threads,
          now: Date.now(),
          hidden: document.visibilityState === 'hidden',
          focusedThreadId: selectedIdRef.current,
          focusedAtBottom: nearBottomRef.current,
        });
        for (const eventId of events) {
          playAdminSound('chat', { eventId });
        }
      }
      inboundSeenRef.current = new Map(
        poll.threads.map((thread) => [thread.id, thread.lastInboundAt]),
      );
      setThreads(poll.threads);
      setThreadCursor(poll.threadCursor);
      setMessageCursor((prev) => Math.max(prev, poll.messageCursor));

      if (openId) {
        // Always reload the open transcript so status + history stay complete.
        const refreshed = await loadThreadMessages({ threadId: openId, limit: 80 });
        const incoming =
          !refreshed.error && refreshed.messages.length > 0
            ? refreshed.messages
            : poll.messages;
        if (incoming.length > 0) {
          setMessages((prev) => {
            const beforeLen = prev.length;
            const merged = mergeMessagesById(prev, incoming);
            const maxSeq = merged.reduce(
              (max, row) => Math.max(max, row.seq),
              messageCursorRef.current,
            );
            messageCursorRef.current = maxSeq;
            setMessageCursor(maxSeq);
            const grew = merged.length > beforeLen;
            const changed =
              grew ||
              merged.some((row) => {
                const old = prev.find((p) => p.id === row.id);
                return !old || old.status !== row.status || old.body !== row.body;
              });
            if (changed) {
              if (nearBottomRef.current) {
                requestAnimationFrame(() => scrollToBottom(true));
              } else if (grew) {
                setShowNewPill(true);
              }
            }
            return merged;
          });
        }
        // Media can land after the message row (download/transcribe). Refresh every poll.
        const media = await loadThreadMedia(openId);
        if (!media.error) {
          setMediaByMessage(mediaByMessageId(media.media));
        }
      }

      schedule(baseMs);
    };

    schedule(1200);
    const onVis = () => {
      if (document.visibilityState === 'visible') void tick();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      if (timer != null) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [authReady, user, scrollToBottom]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target)) return;

      if (event.key === 'j' || event.key === 'k') {
        if (filtered.length === 0) return;
        const idx = filtered.findIndex((t) => t.id === selectedId);
        const nextIdx =
          event.key === 'j'
            ? Math.min(filtered.length - 1, idx < 0 ? 0 : idx + 1)
            : Math.max(0, idx < 0 ? 0 : idx - 1);
        const next = filtered[nextIdx];
        if (next && next.id !== selectedId) void openThread(next.id);
        event.preventDefault();
        return;
      }

      if (event.key === 'r' && selectedId) {
        composerRef.current?.focus();
        event.preventDefault();
        return;
      }

      if (event.key === 'Escape' && selectedId) {
        const mobile =
          typeof window !== 'undefined' &&
          window.matchMedia('(max-width: 1023px)').matches;
        if (mobile) {
          clearSelection();
          event.preventDefault();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clearSelection, filtered, openThread, selectedId]);

  async function loadEarlier() {
    if (!selectedId || loadingEarlier || messages.length === 0) return;
    const el = scrollerRef.current;
    const prevHeight = el?.scrollHeight ?? 0;
    const prevTop = el?.scrollTop ?? 0;
    setLoadingEarlier(true);
    const oldest = messages[0]?.seq ?? null;
    const result = await loadThreadMessages({
      threadId: selectedId,
      limit: 50,
      beforeSeq: oldest,
    });
    setLoadingEarlier(false);
    if (result.error) {
      setFlash(result.error);
      return;
    }
    if (result.messages.length === 0) {
      setHasEarlier(false);
      return;
    }
    setMessages((prev) => {
      const map = new Map(prev.map((m) => [m.id, m]));
      for (const row of result.messages) map.set(row.id, row);
      return Array.from(map.values()).sort((a, b) => a.seq - b.seq);
    });
    requestAnimationFrame(() => {
      if (!el) return;
      el.scrollTop = el.scrollHeight - prevHeight + prevTop;
    });
  }

  async function sendReply(opts: { takeOver: boolean }) {
    if (!selected || readOnly) return;
    const raw = reply.trim().slice(0, 4096);
    if (!raw) return;
    if (!windowOpen) {
      setFlash('Free-form replies are closed. Pick an approved template.');
      return;
    }

    if (opts.takeOver && !selected.humanControlled && !confirmTakeover) {
      setConfirmTakeover(true);
      setFlash('Confirm: take over this thread and send your reply.');
      return;
    }

    const mask = maskContactDetails(raw);
    const body = mask.text;
    if (mask.masked) {
      setFlash('Contact details were masked before send.');
    }

    rememberOwnAdminAction(selected.id);
    setBusy(true);
    const result = opts.takeOver || !selected.humanControlled
      ? await takeoverWhatsAppThread({
          threadId: selected.id,
          controlled: true,
          replyBody: body,
        })
      : await replyWhatsAppThread({ threadId: selected.id, body });
    setBusy(false);

    if (!result.ok) {
      setFlash(result.error ?? 'Send failed');
      return;
    }

    setReply('');
    setConfirmTakeover(false);
    setFlash('Reply queued.');
    const refreshed = await loadThreadMessages({ threadId: selected.id, limit: 50 });
    if (!refreshed.error) {
      setMessages(refreshed.messages);
      const maxSeq = refreshed.messages.reduce((max, row) => Math.max(max, row.seq), 0);
      setMessageCursor(maxSeq);
      void markReadForThread(selected.id, refreshed.messages);
      requestAnimationFrame(() => scrollToBottom(true));
    }
    const poll = await deskPoll({
      sinceMessageSeq: 0,
      refreshThreadList: true,
      threadId: null,
    });
    if (poll.ok) {
      setThreads(poll.threads);
      setThreadCursor(poll.threadCursor);
    }
  }

  sendReplyRef.current = sendReply;

  async function onResumeBot() {
    if (!selected || readOnly) return;
    rememberOwnAdminAction(selected.id);
    setBusy(true);
    const result = await takeoverWhatsAppThread({
      threadId: selected.id,
      controlled: false,
    });
    setBusy(false);
    setFlash(result.ok ? 'Bot resumed.' : result.error ?? 'Failed');
    await openThread(selected.id);
    const poll = await deskPoll({
      sinceMessageSeq: messageCursorRef.current,
      refreshThreadList: true,
      threadId: selected.id,
    });
    if (poll.ok) setThreads(poll.threads);
  }

  async function onTakeOverOnly() {
    if (!selected || readOnly) return;
    rememberOwnAdminAction(selected.id);
    setBusy(true);
    const result = await takeoverWhatsAppThread({
      threadId: selected.id,
      controlled: true,
    });
    setBusy(false);
    setFlash(result.ok ? 'You have this thread.' : result.error ?? 'Failed');
    const poll = await deskPoll({
      sinceMessageSeq: messageCursorRef.current,
      refreshThreadList: true,
      threadId: selected.id,
    });
    if (poll.ok) setThreads(poll.threads);
  }

  async function onAssignToMe() {
    if (!selected || readOnly || !adminId) return;
    if (selected.assignedTo === adminId) return;
    rememberOwnAdminAction(selected.id);
    setBusy(true);
    const result = await assignWhatsAppThread({
      threadId: selected.id,
      assigneeId: adminId,
    });
    setBusy(false);
    setFlash(result.ok ? 'Assigned to you.' : result.error ?? 'Assign failed');
    if (result.ok) {
      setThreads((prev) =>
        prev.map((thread) =>
          thread.id === selected.id ? { ...thread, assignedTo: adminId } : thread,
        ),
      );
    }
    const poll = await deskPoll({ sinceMessageSeq: 0, refreshThreadList: true, threadId: null });
    if (poll.ok) setThreads(poll.threads);
  }

  async function onToggleResolve() {
    if (!selected || readOnly) return;
    rememberOwnAdminAction(selected.id);
    const reopen = selected.deskStatus === 'resolved';
    setBusy(true);
    const result = await resolveWhatsAppThread({
      threadId: selected.id,
      resolved: !reopen,
    });
    setBusy(false);
    setFlash(
      result.ok
        ? reopen
          ? 'Thread reopened.'
          : 'Thread resolved.'
        : result.error ?? 'Update failed',
    );
    const poll = await deskPoll({ sinceMessageSeq: 0, refreshThreadList: true, threadId: null });
    if (poll.ok) setThreads(poll.threads);
  }

  async function onSaveNote() {
    if (!selected || readOnly) return;
    const raw = noteDraft.trim().slice(0, 4096);
    if (!raw) return;
    const mask = maskContactDetails(raw);
    setBusy(true);
    const result = await noteWhatsAppThread({ threadId: selected.id, body: mask.text });
    setBusy(false);
    if (!result.ok) {
      setFlash(result.error ?? 'Note failed');
      return;
    }
    setNoteDraft('');
    setFlash(mask.masked ? 'Note saved. Contact details were masked.' : 'Note saved.');
    const refreshed = await loadThreadMessages({ threadId: selected.id, limit: 50 });
    if (!refreshed.error) {
      setMessages(refreshed.messages);
      requestAnimationFrame(() => scrollToBottom(true));
    }
  }

  async function onSaveTags() {
    if (!selected || readOnly) return;
    const tags = tagsDraft
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 20);
    setBusy(true);
    const result = await setWhatsAppTags({ threadId: selected.id, tags });
    setBusy(false);
    setFlash(result.ok ? 'Tags updated.' : result.error ?? 'Tags failed');
    const poll = await deskPoll({ sinceMessageSeq: 0, refreshThreadList: true, threadId: null });
    if (poll.ok) setThreads(poll.threads);
  }

  function applyCanned(canned: CannedReplyRow) {
    if (!selected) return;
    const filled = fillCannedVariables(canned.body, {
      name: selected.profileName ?? '',
      request_ref: selected.requestId,
    });
    setReply(filled.slice(0, 4096));
    setShowCanned(false);
    composerRef.current?.focus();
  }

  const transcriptItems = useMemo(() => {
    const items: Array<
      | { type: 'day'; key: string; label: string }
      | { type: 'msg'; key: string; message: LiveWhatsAppMessage }
    > = [];
    let lastDay = '';
    for (const msg of messages) {
      const label = dayKey(msg.createdAt);
      if (label !== lastDay) {
        items.push({ type: 'day', key: `day-${label}-${msg.seq}`, label });
        lastDay = label;
      }
      items.push({ type: 'msg', key: msg.id, message: msg });
    }
    return items;
  }, [messages]);

  const showQueueOnly = !selectedId;
  const showConversation = Boolean(selectedId);

  return (
    <div className="-mx-4 -my-4 flex min-h-[calc(100dvh-4.25rem)] max-w-none flex-1 flex-col gap-2 overflow-hidden px-3 py-2 sm:-mx-6 sm:-my-6 sm:px-4 sm:py-2 lg:-mx-8 lg:-my-8 lg:min-h-0 lg:px-5">
      <header className="shrink-0 rounded-2xl border border-border/60 bg-card px-3 py-2 sm:px-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-3">
            <span aria-hidden className="flex size-9 items-center justify-center rounded-xl bg-navy-950 text-orange-400">
              <SendIcon className="size-4" />
            </span>
            <div className="min-w-0">
              <h1 className="text-lg font-extrabold leading-tight text-foreground sm:text-xl">Live WhatsApp</h1>
              <p className="hidden text-xs text-muted-foreground sm:block">Every buyer and vendor conversation, with the bot and the team.</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="hidden items-center gap-1.5 lg:flex">
              <HealthChip label="Webhook" value={formatStamp(ops?.ops?.lastWebhookAt) ?? '—'} />
              <HealthChip label="Sent 24h" value={String(ops?.ops?.outboxSent24h ?? '—')} />
              <HealthChip label="Failed" value={String(ops?.ops?.outboxFailed24h ?? '—')} tone={Number(ops?.ops?.outboxFailed24h ?? 0) > 0 ? 'danger' : 'neutral'} />
              <HealthChip label="Dead" value={String(ops?.ops?.deadLetterCount ?? '—')} tone={Number(ops?.ops?.deadLetterCount ?? 0) > 0 ? 'danger' : 'neutral'} />
            </div>
            <Button type="button" variant="secondary" className="min-h-11" onClick={() => void bootstrap()}>
              Refresh
            </Button>
          </div>
        </div>
      </header>

      {loadError ? (
        <p className="rounded-2xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm font-medium text-navy-950">
          {loadError}
        </p>
      ) : null}
      {flash ? (
        <p className="rounded-2xl border border-orange-500/25 bg-orange-500/10 px-4 py-3 text-sm font-medium text-navy-950 dark:text-surface">
          {flash}
        </p>
      ) : null}

      <div className="grid min-h-0 flex-1 grid-rows-1 gap-3 lg:grid-cols-[17rem_minmax(0,1fr)_18rem]">
        <aside
          className={cn(
            'flex h-full min-h-0 flex-col overflow-hidden rounded-[1.5rem] border border-border/70 bg-card',
            showQueueOnly ? 'flex' : 'hidden lg:flex',
          )}
        >
          <div className="space-y-2.5 border-b border-border/60 p-3">
            <div className="flex items-baseline justify-between px-0.5">
              <p className="text-sm font-extrabold">Conversations</p>
              <p className="text-xs text-muted-foreground">{filtered.length} shown</p>
            </div>
            <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5" role="tablist" aria-label="Queue">
              {QUEUE_FILTERS.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  role="tab"
                  aria-selected={queueFilter === chip.id}
                  onClick={() => setQueueFilter(chip.id)}
                  className={cn(
                    'min-h-11 shrink-0 rounded-full border px-3.5 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500',
                    queueFilter === chip.id
                      ? 'border-orange-400/40 bg-orange-500 text-navy-900'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground',
                  )}
                >
                  {chip.label}
                </button>
              ))}
            </div>
            <Input
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search name, reference, message…"
              className="min-h-11"
              aria-label="Search threads"
            />
          </div>
          <ScrollArea axis="y" className="min-h-0 flex-1 p-2">
            <ul className="space-y-1.5">
              {filtered.map((thread) => {
                const active = selectedId === thread.id;
                const isMine = Boolean(adminId && thread.assignedTo === adminId);
                const isVendor = thread.partyRole === 'vendor' || thread.tags.some((tag) => tag.toLowerCase() === 'vendor');
                const label = thread.profileName || `Contact ··${thread.phoneLast4}`;
                const urgent = thread.unreadCount > 0 && thread.waitingMs > 30 * 60_000;
                return (
                  <li key={thread.id}>
                    <button
                      type="button"
                      onClick={() => void openThread(thread.id)}
                      aria-current={active ? 'true' : undefined}
                      className={cn(
                        'flex min-h-11 w-full gap-3 rounded-2xl border p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500',
                        active ? 'border-orange-500/60 bg-orange-500/[0.08]' : 'border-transparent hover:border-border hover:bg-surface-subtle',
                      )}
                    >
                      <ContactAvatar name={label} vendor={isVendor} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className={cn('truncate text-sm', thread.unreadCount > 0 ? 'font-extrabold' : 'font-bold')}>{label}</span>
                          <span className="shrink-0 text-[11px] font-semibold tabular-nums text-muted-foreground">
                            {formatRelativeClock(thread.lastMessageAt) ?? formatWaiting(thread.waitingMs)}
                          </span>
                        </span>
                        <span className="flex items-center justify-between gap-2">
                          <span className={cn('mt-0.5 line-clamp-1 text-xs leading-snug', thread.unreadCount > 0 ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
                            {trimPreview(thread.lastMessagePreview)}
                          </span>
                          {thread.unreadCount > 0 ? (
                            <span className="min-h-5 min-w-5 shrink-0 rounded-full bg-orange-500 px-1.5 text-center text-[10px] font-extrabold leading-5 text-navy-950">
                              {thread.unreadCount > 99 ? '99+' : thread.unreadCount}
                            </span>
                          ) : null}
                        </span>
                        <span className="mt-1.5 flex flex-wrap items-center gap-1">
                          <StatusBadge tone={deskTone(thread.deskStatus)}>{deskStatusLabel(thread.deskStatus)}</StatusBadge>
                          {isVendor ? <StatusBadge tone="accent">Vendor</StatusBadge> : null}
                          {urgent ? <StatusBadge tone="danger">Waiting {formatWaiting(thread.waitingMs)}</StatusBadge> : null}
                          {thread.assignedTo ? <StatusBadge tone={isMine ? 'success' : 'neutral'}>{isMine ? 'Yours' : 'Assigned'}</StatusBadge> : null}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
              {filtered.length === 0 ? (
                <li className="px-3 py-10 text-center text-sm text-muted-foreground">Nothing matches this filter.</li>
              ) : null}
            </ul>
          </ScrollArea>
        </aside>

        <section
          className={cn(
            'relative flex h-full min-h-0 flex-col overflow-hidden rounded-[1.5rem] border border-border/70 bg-card',
            showConversation ? 'flex' : 'hidden lg:flex',
          )}
        >
          {!selected ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
              <span aria-hidden className="flex size-14 items-center justify-center rounded-2xl bg-card-muted text-muted-foreground">
                <SendIcon className="size-6" />
              </span>
              <p className="text-base font-extrabold">Pick a conversation</p>
              <p className="max-w-xs text-sm text-muted-foreground">Choose one from the list to read it and reply. The bot keeps answering until you take over.</p>
            </div>
          ) : (
            <>
              <div className="shrink-0 space-y-2.5 border-b border-border/60 px-4 py-3 sm:px-5">
                <BackButton className="lg:hidden" onClick={clearSelection} />
                <div className="flex flex-wrap items-center gap-3">
                  <ContactAvatar
                    name={selected.profileName || `Contact ··${selected.phoneLast4}`}
                    vendor={selected.partyRole === 'vendor'}
                    size="lg"
                  />
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-lg font-extrabold leading-tight text-foreground">
                      {selected.profileName || `Contact ··${selected.phoneLast4}`}
                    </h2>
                    <p className="text-xs text-muted-foreground">
                      ··{selected.phoneLast4} · {selected.partyRole === 'vendor' ? 'Vendor' : 'Buyer'} · step {selected.captureStep ?? '—'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge tone={deskTone(selected.deskStatus)}>{deskStatusLabel(selected.deskStatus)}</StatusBadge>
                    <StatusBadge tone={windowOpen ? 'success' : 'warning'}>
                      {windowOpen ? `Reply window ${formatCountdown(windowMs)}` : 'Window closed'}
                    </StatusBadge>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={cn(
                      'inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 text-xs font-bold',
                      selected.humanControlled ? 'bg-orange-500/15 text-orange-text' : 'bg-navy-950 text-orange-400',
                    )}
                  >
                    <span aria-hidden className="size-1.5 rounded-full bg-current" />
                    {selected.humanControlled ? 'A person is replying' : 'The bot is replying'}
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-9 px-3 text-xs"
                    disabled={busy || readOnly || Boolean(adminId && selected.assignedTo === adminId)}
                    onClick={() => void onAssignToMe()}
                  >
                    {adminId && selected.assignedTo === adminId ? 'Assigned to you' : 'Assign to me'}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-9 px-3 text-xs"
                    disabled={busy || readOnly}
                    onClick={() => void onToggleResolve()}
                  >
                    {selected.deskStatus === 'resolved' ? 'Reopen' : 'Resolve'}
                  </Button>
                  <button
                    type="button"
                    className="min-h-11 text-xs font-bold text-orange-text lg:hidden"
                    onClick={() => setMobileContextOpen((open) => !open)}
                  >
                    {mobileContextOpen ? 'Hide details' : 'Details'}
                  </button>
                </div>
              </div>

              {mobileContextOpen ? (
                <div className="max-h-[40%] shrink-0 overflow-y-auto border-b border-border/60 lg:hidden">
                  <MobileContextPanel
                    selected={selected}
                    adminId={adminId}
                    windowOpen={windowOpen}
                    windowMs={windowMs}
                    tagsDraft={tagsDraft}
                    setTagsDraft={setTagsDraft}
                    noteDraft={noteDraft}
                    setNoteDraft={setNoteDraft}
                    busy={busy}
                    readOnly={readOnly}
                    onAssignToMe={() => void onAssignToMe()}
                    onToggleResolve={() => void onToggleResolve()}
                    onTakeOverOnly={() => void onTakeOverOnly()}
                    onResumeBot={() => void onResumeBot()}
                    onSaveNote={() => void onSaveNote()}
                    onSaveTags={() => void onSaveTags()}
                  />
                </div>
              ) : null}

              <ScrollArea
                axis="y"
                ref={scrollerRef}
                onScroll={onScroll}
                className="min-h-0 flex-1 space-y-3 px-4 py-3 sm:px-5"
                aria-live="polite"
              >
                {hasEarlier ? (
                  <div className="flex justify-center">
                    <Button
                      type="button"
                      variant="ghost"
                      className="min-h-11"
                      disabled={loadingEarlier}
                      onClick={() => void loadEarlier()}
                    >
                      {loadingEarlier ? 'Loading…' : 'Load earlier messages'}
                    </Button>
                  </div>
                ) : null}

                {transcriptItems.map((item) =>
                  item.type === 'day' ? (
                    <div key={item.key} className="flex justify-center py-1">
                      <span className="rounded-full border border-border/70 bg-card px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground shadow-sm">
                        {item.label}
                      </span>
                    </div>
                  ) : (
                    <MessageBubble
                      key={item.key}
                      message={item.message}
                      media={mediaByMessage[item.message.id] ?? []}
                      onDark={item.message.senderRole === 'bot' || item.message.senderRole === 'agent'}
                    />
                  ),
                )}

                {messages.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No messages in this thread yet.</p>
                ) : null}
              </ScrollArea>

              {showNewPill ? (
                <button
                  type="button"
                  onClick={() => scrollToBottom(true)}
                  className="absolute bottom-[min(42%,18rem)] left-1/2 z-10 min-h-11 -translate-x-1/2 rounded-full bg-navy-950 px-4 text-sm font-bold text-orange-400 shadow-lg"
                >
                  New messages
                </button>
              ) : null}

              <div className="shrink-0 border-t border-border/60 bg-card px-3 py-2 sm:px-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <p className="text-xs font-semibold text-muted-foreground">
                    {windowOpen
                      ? `You can write freely for ${formatCountdown(windowMs)}`
                      : 'The 24-hour window is closed. Send an approved template instead.'}
                    {readOnly ? ' · read-only' : ''}
                  </p>
                  {windowOpen ? (
                    <>
                      <button
                        type="button"
                        className="min-h-11 text-xs font-bold text-orange-text disabled:opacity-50"
                        disabled={readOnly || cannedReplies.length === 0}
                        onClick={() => setShowCanned((open) => !open)}
                      >
                        {showCanned ? 'Hide canned' : 'Canned'}
                      </button>
                      <button
                        type="button"
                        className="min-h-11 text-xs font-bold text-orange-text disabled:opacity-50"
                        disabled={busy || readOnly || !selected.humanControlled}
                        onClick={() => fileRef.current?.click()}
                      >
                        Attach
                      </button>
                      <input
                        ref={fileRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,application/pdf,.docx"
                        className="hidden"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = '';
                          if (!file || !selected) return;
                          void (async () => {
                            setBusy(true);
                            const result = await sendWhatsAppMedia({
                              threadId: selected.id,
                              file,
                              caption: reply.trim(),
                            });
                            setBusy(false);
                            if (!result.ok) {
                              setFlash(result.error ?? 'Could not send that file.');
                              return;
                            }
                            setReply('');
                            setFlash('File queued.');
                            const refreshed = await loadThreadMessages({
                              threadId: selected.id,
                              limit: 50,
                            });
                            if (!refreshed.error) setMessages(refreshed.messages);
                            const media = await loadThreadMedia(selected.id);
                            setMediaByMessage(mediaByMessageId(media.media));
                          })();
                        }}
                      />
                      {selected.humanControlled ? (
                        <button
                          type="button"
                          className="min-h-11 text-xs font-bold text-muted-foreground hover:text-foreground disabled:opacity-50"
                          disabled={busy || readOnly}
                          onClick={() => void onResumeBot()}
                        >
                          Resume bot
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="min-h-11 text-xs font-bold text-muted-foreground hover:text-foreground disabled:opacity-50"
                          disabled={busy || readOnly}
                          onClick={() => void onTakeOverOnly()}
                        >
                          Take over
                        </button>
                      )}
                    </>
                  ) : null}
                </div>

                {windowOpen ? (
                  <>
                    {showCanned ? (
                      <ul className="mt-1.5 max-h-20 space-y-1 overflow-auto rounded-xl border border-border/70 bg-surface-subtle p-1.5">
                        {cannedReplies.map((row) => (
                          <li key={row.id}>
                            <button
                              type="button"
                              className="min-h-11 w-full rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-card"
                              onClick={() => applyCanned(row)}
                            >
                              <span className="font-bold text-foreground">{row.title}</span>
                              <span className="mt-0.5 block text-xs text-muted-foreground line-clamp-1">
                                {row.body}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <div className="relative mt-1.5">
                      <textarea
                        ref={composerRef}
                        value={reply}
                        onChange={(event) => setReply(event.target.value.slice(0, 4096))}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                            event.preventDefault();
                            void sendReply({
                              takeOver: !selected.humanControlled || confirmTakeover,
                            });
                          }
                        }}
                        rows={2}
                        disabled={busy || readOnly}
                        placeholder={
                          confirmTakeover
                            ? 'Confirm take over, then send…'
                            : selected.humanControlled
                              ? 'Write the message the buyer should receive…'
                              : 'Take over & send — write your reply…'
                        }
                        className="max-h-24 min-h-[2.75rem] w-full resize-y rounded-2xl border border-border bg-surface py-2 pl-3 pr-14 text-sm outline-none ring-orange-500/30 focus:ring-2"
                      />
                      <button
                        type="button"
                        aria-label={
                          selected.humanControlled
                            ? confirmTakeover
                              ? 'Confirm take over and send'
                              : 'Send'
                            : confirmTakeover
                              ? 'Confirm take over and send'
                              : 'Take over and send'
                        }
                        disabled={busy || readOnly || !reply.trim()}
                        onClick={() =>
                          void sendReply({
                            takeOver: !selected.humanControlled || confirmTakeover,
                          })
                        }
                        className="absolute bottom-2 right-2 flex size-11 items-center justify-center rounded-full bg-orange-500 text-navy-950 shadow-sm transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <SendIcon className="size-5" />
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="mt-2 max-h-32 space-y-2 overflow-y-auto">
                    {templates.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        No approved templates yet. Finish Meta approval and sync.
                      </p>
                    ) : (
                      templates.map((template) => (
                        <div
                          key={template.id}
                          className="rounded-2xl border border-border/70 bg-surface-subtle px-3 py-2"
                        >
                          <p className="text-sm font-bold text-foreground">{template.name}</p>
                          <p className="mt-1 text-xs text-muted-foreground line-clamp-2">
                            {template.body}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </section>

        <aside
          className={cn(
            'aa-scroll hidden h-full min-h-0 flex-col overflow-auto rounded-[1.5rem] border border-border/70 bg-card lg:flex',
          )}
        >
          {selected ? (
            <ContextPane
              selected={selected}
              adminId={adminId}
              windowOpen={windowOpen}
              windowMs={windowMs}
              tagsDraft={tagsDraft}
              setTagsDraft={setTagsDraft}
              noteDraft={noteDraft}
              setNoteDraft={setNoteDraft}
              busy={busy}
              readOnly={readOnly}
              onAssignToMe={() => void onAssignToMe()}
              onToggleResolve={() => void onToggleResolve()}
              onTakeOverOnly={() => void onTakeOverOnly()}
              onResumeBot={() => void onResumeBot()}
              onSaveNote={() => void onSaveNote()}
              onSaveTags={() => void onSaveTags()}
            />
          ) : (
            <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">
              Context shows when a thread is open.
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function BackButton({
  className,
  onClick,
}: {
  className?: string;
  onClick: () => void;
}) {
  return (
    <Button type="button" variant="secondary" className={cn('min-h-11', className)} onClick={onClick}>
      ← Back to queue
    </Button>
  );
}

function MobileContextPanel(props: ContextPaneProps) {
  return (
    <div className="border-b border-border/60 px-4 py-3 lg:hidden">
      <ContextPane {...props} compact />
    </div>
  );
}

type ContextPaneProps = {
  selected: LiveWhatsAppThread;
  adminId: string | null;
  windowOpen: boolean;
  windowMs: number;
  tagsDraft: string;
  setTagsDraft: (value: string) => void;
  noteDraft: string;
  setNoteDraft: (value: string) => void;
  busy: boolean;
  readOnly: boolean;
  onAssignToMe: () => void;
  onToggleResolve: () => void;
  onTakeOverOnly: () => void;
  onResumeBot: () => void;
  onSaveNote: () => void;
  onSaveTags: () => void;
  compact?: boolean;
};

function ContextPane({
  selected,
  adminId,
  windowOpen,
  windowMs,
  tagsDraft,
  setTagsDraft,
  noteDraft,
  setNoteDraft,
  busy,
  readOnly,
  onAssignToMe,
  onToggleResolve,
  onTakeOverOnly,
  onResumeBot,
  onSaveNote,
  onSaveTags,
  compact = false,
}: ContextPaneProps) {
  const resolved = selected.deskStatus === 'resolved';
  const assignedToMe = Boolean(adminId && selected.assignedTo === adminId);
  const assignedOther = Boolean(selected.assignedTo && !assignedToMe);
  return (
    <div className={cn('space-y-4 p-4', compact && 'p-0')}>
      <div>
        <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Buyer</p>
        <p className="mt-1 text-sm font-extrabold text-foreground">
          ··{selected.phoneLast4}
          {selected.profileName ? ` · ${selected.profileName}` : ''}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Step {selected.captureStep ?? '—'}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Request <span className="font-semibold text-foreground">{selected.requestId || '—'}</span>
        </p>
      </div>

      <dl className="divide-y divide-border/50 rounded-2xl border border-border/60 bg-surface-subtle/50 px-3 text-xs">
        {[
          ['Reply window', windowOpen ? formatCountdown(windowMs) : 'Closed'],
          ['Desk', deskStatusLabel(selected.deskStatus)],
          ['Assigned to', assignedToMe ? 'You' : assignedOther ? 'Another admin' : 'Nobody yet'],
          ['Tags', selected.tags.length > 0 ? selected.tags.join(', ') : 'None'],
        ].map(([label, value]) => (
          <div key={label} className="flex items-center justify-between gap-3 py-2.5">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right font-bold text-foreground">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="flex flex-col gap-2">
        <Button
          type="button"
          className="min-h-11 w-full"
          variant={assignedToMe ? 'secondary' : 'primary'}
          disabled={busy || readOnly || assignedToMe}
          onClick={onAssignToMe}
        >
          {assignedToMe ? 'Assigned' : assignedOther ? 'Reassign to me' : 'Assign to me'}
        </Button>
        <Button
          type="button"
          variant="secondary"
          className="min-h-11 w-full"
          disabled={busy || readOnly}
          onClick={onToggleResolve}
        >
          {resolved ? 'Reopen' : 'Resolve'}
        </Button>
        {selected.humanControlled ? (
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 w-full"
            disabled={busy || readOnly}
            onClick={onResumeBot}
          >
            Resume bot
          </Button>
        ) : (
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 w-full"
            disabled={busy || readOnly}
            onClick={onTakeOverOnly}
          >
            Take over
          </Button>
        )}
      </div>

      <div>
        <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
          Internal note
        </p>
        <textarea
          value={noteDraft}
          onChange={(event) => setNoteDraft(event.target.value.slice(0, 4096))}
          rows={3}
          disabled={busy || readOnly}
          placeholder="Visible to admins only…"
          className="mt-2 min-h-[5.5rem] w-full resize-y rounded-2xl border border-border bg-surface px-3 py-3 text-sm outline-none ring-orange-500/30 focus:ring-2"
        />
        <Button
          type="button"
          variant="secondary"
          className="mt-2 min-h-11 w-full"
          disabled={busy || readOnly || !noteDraft.trim()}
          onClick={onSaveNote}
        >
          Save note
        </Button>
      </div>

      <div>
        <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Tags</p>
        <Input
          value={tagsDraft}
          onChange={(event) => setTagsDraft(event.target.value)}
          placeholder="urgent, vip, follow-up"
          className="mt-2 min-h-11"
          disabled={busy || readOnly}
        />
        <Button
          type="button"
          variant="secondary"
          className="mt-2 min-h-11 w-full"
          disabled={busy || readOnly}
          onClick={onSaveTags}
        >
          Save tags
        </Button>
      </div>
    </div>
  );
}

function shouldShowMessageBody(message: LiveWhatsAppMessage, media: DeskMediaItem[]): boolean {
  if (!message.body) return false;
  if (media.length > 0) {
    const placeholder =
      message.body === '[voice note]' ||
      message.body === 'Photo' ||
      message.body === 'Document' ||
      message.body === 'Video';
    if (placeholder) return false;
  }
  if (
    media.length === 0 &&
    (message.kind === 'audio' ||
      message.kind === 'image' ||
      message.kind === 'document' ||
      message.kind === 'video') &&
    (message.body === '[voice note]' ||
      message.body === 'Photo' ||
      message.body === 'Document' ||
      message.body === 'Video')
  ) {
    return false;
  }
  return true;
}

function MessageBubble({
  message,
  media,
  onDark = false,
}: {
  message: LiveWhatsAppMessage;
  media: DeskMediaItem[];
  onDark?: boolean;
}) {
  const inbound = message.senderRole === 'buyer' || message.senderRole === 'vendor';
  const isBot = message.senderRole === 'bot' || message.senderRole === 'agent';
  const isSystem = message.senderRole === 'system' || message.kind === 'system';
  const isNote = Boolean(message.isInternal) || message.kind === 'note';

  if (isSystem) {
    return (
      <p className="mx-auto max-w-[90%] rounded-full bg-card-muted/80 px-3 py-1 text-center text-[11px] font-semibold text-muted-foreground">
        {message.body}
        <span className="ml-2 opacity-70">{formatStamp(message.createdAt)}</span>
      </p>
    );
  }

  if (isNote) {
    return (
      <div className="mx-auto max-w-[92%] rounded-2xl border border-dashed border-warning/60 bg-warning/10 px-3.5 py-2.5 text-sm leading-relaxed text-foreground">
        <span className="mb-1 flex items-center justify-between gap-3 text-[10px] font-bold uppercase tracking-wide text-warning">
          <span>Internal note · team only</span>
          <span className="text-muted-foreground">{formatStamp(message.createdAt)}</span>
        </span>
        <p className="whitespace-pre-line break-words">{message.body}</p>
      </div>
    );
  }

  return (
    <div className={cn('flex', inbound ? 'justify-start' : 'justify-end')}>
      <div
        className={cn(
          'max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed shadow-sm sm:max-w-[75%]',
          inbound
            ? 'rounded-tl-md border border-border/70 bg-card-muted text-foreground'
            : isBot
              ? 'rounded-tr-md bg-navy-950 text-surface'
              : 'rounded-tr-md border border-orange-500/30 bg-orange-500/15 text-foreground',
        )}
      >
        <span className="mb-1 flex items-center justify-between gap-4 text-[10px] font-bold uppercase tracking-wide opacity-70">
          <span>{authorLabel(message.senderRole)}</span>
          <span>{formatStamp(message.createdAt)}</span>
        </span>
        {shouldShowMessageBody(message, media) ? <p className="whitespace-pre-line break-words">{message.body}</p> : null}
        {media.length > 0 ? (
          <MessageMediaBlock items={media} onDark={onDark} />
        ) : message.kind === 'audio' ? (
          <p className={cn('text-xs font-semibold', onDark ? 'text-orange-300' : 'text-orange-text')}>
            Voice note received. Preparing playback…
          </p>
        ) : message.kind === 'image' || message.kind === 'document' || message.kind === 'video' ? (
          <p className={cn('text-xs font-semibold', onDark ? 'text-orange-300' : 'text-orange-text')}>
            Media placeholder — file not stored yet.
          </p>
        ) : null}
        {!inbound ? (
          <p
            className={cn(
              'mt-1 text-[10px] font-semibold uppercase tracking-wide',
              message.status === 'failed' ? 'text-danger' : 'opacity-70',
            )}
          >
            {statusLabel(message)}
            {message.errorCode || message.failReason
              ? ` · ${mapFailReason(message.errorCode) || message.failReason}`
              : ''}
            {isRetrySafe(message.errorCode, message.retryable) ? ' · retryable' : ''}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function statusLabel(message: LiveWhatsAppMessage): string {
  switch (message.status) {
    case 'queued':
      return 'Queued';
    case 'sending':
      return 'Sending';
    case 'sent':
      return 'Sent';
    case 'delivered':
      return 'Delivered';
    case 'read':
      return 'Read';
    case 'failed':
      return 'Failed';
    case 'skipped':
      return 'Skipped';
    case 'shadow':
      return 'Shadow';
    default:
      return message.status;
  }
}

function HealthChip({ label, value, tone = 'neutral' }: { label: string; value: string; tone?: Tone }) {
  return (
    <div
      className={cn(
        'flex items-center gap-2 rounded-full border px-3 py-1.5',
        tone === 'danger' ? 'border-danger/40 bg-danger/10' : 'border-border/60 bg-surface-subtle/60',
      )}
    >
      <span className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{label}</span>
      <span className={cn('text-xs font-extrabold tabular-nums', tone === 'danger' ? 'text-danger' : 'text-foreground')}>{value}</span>
    </div>
  );
}

function deskTone(status: string): Tone {
  const v = status.toLowerCase();
  if (v.includes('resolved') || v.includes('closed')) return 'success';
  if (v.includes('human') || v.includes('need') || v.includes('wait') || v.includes('handoff')) return 'warning';
  if (v.includes('assigned') || v.includes('open') || v.includes('active')) return 'accent';
  return 'neutral';
}

function ContactAvatar({ name, vendor = false, size = 'md' }: { name: string; vendor?: boolean; size?: 'md' | 'lg' }) {
  const initial = (name.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 1) || '?').toUpperCase();
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full font-extrabold',
        size === 'lg' ? 'size-12 text-lg' : 'size-10 text-sm',
        vendor ? 'bg-orange-500 text-navy-900' : 'bg-navy-950 text-orange-400',
      )}
    >
      {initial}
    </span>
  );
}

function formatStamp(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 19);
  return date.toLocaleString('en-NG', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatRelativeClock(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const diffMs = Date.now() - date.getTime();
  if (diffMs < 60_000) return 'now';
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return date.toLocaleDateString('en-NG', { month: 'short', day: 'numeric' });
}

function SendIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden
      className={className}
    >
      <path d="M3.4 20.6 21 12 3.4 3.4l-.05 6.6L14.5 12 3.35 14l.05 6.6Z" />
    </svg>
  );
}