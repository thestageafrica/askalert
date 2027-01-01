export const SOUND_MIN_GAP_MS = 1500;
export const SOUND_CHANNEL = 'askalert-admin-sounds';
export const SOUND_CLAIM_TTL_MS = 5000;
export const OWN_ACTION_TTL_MS = 20_000;

const UNLOCK_KEY = 'askalert.admin.sound.unlocked';
const DISMISS_KEY = 'askalert.admin.sound.dismissed';
const PREFS_KEY = 'askalert.admin.sound.prefs';
const LAST_PLAYED_KEY = 'askalert.admin.sound.lastPlayedAt';
const CLAIM_KEY = 'askalert.admin.sound.claim';
const OWN_ACTIONS_KEY = 'askalert.admin.ownActions';

const SOURCES = {
  general: '/sound/general-notification.mp3',
  chat: '/sound/chat-notification.mp3',
  security: '/sound/security-alert.mp3',
} as const;

export type SoundKind = keyof typeof SOURCES;

export type SoundPrefs = {
  enabled: boolean;
  volume: number;
  playWhenHidden: boolean;
};

export type SoundDecision = 'play' | 'skip';

export type SoundDecisionInput = {
  enabled: boolean;
  unlocked: boolean;
  playWhenHidden: boolean;
  hidden: boolean;
  now: number;
  lastPlayedAt: number;
  ownAction: boolean;
  alreadyClaimed: boolean;
};

export function decideSoundPlayback(input: SoundDecisionInput): SoundDecision {
  if (!input.enabled || !input.unlocked) return 'skip';
  if (input.hidden && !input.playWhenHidden) return 'skip';
  if (input.ownAction || input.alreadyClaimed) return 'skip';
  if (input.now - input.lastPlayedAt < SOUND_MIN_GAP_MS) return 'skip';
  return 'play';
}

export type SoundLockStore = {
  get(key: string): string | null;
  set(key: string, value: string): void;
};

/** First tab to write the event id wins. A later tab with the same id skips. */
export function tryClaimSoundEvent(
  store: SoundLockStore,
  eventId: string,
  now: number,
  ttlMs = SOUND_CLAIM_TTL_MS,
): boolean {
  const raw = store.get(CLAIM_KEY);
  if (raw) {
    const sep = raw.lastIndexOf('|');
    const id = sep === -1 ? raw : raw.slice(0, sep);
    const at = Number(sep === -1 ? '0' : raw.slice(sep + 1));
    if (id === eventId && now - at < ttlMs) return false;
  }
  const token = `${eventId}|${now}`;
  store.set(CLAIM_KEY, token);
  return store.get(CLAIM_KEY) === token;
}

export function isOwnRecentAction(
  actions: readonly { entityId: string; at: number }[],
  entityId: string | null,
  now: number,
  ttlMs = OWN_ACTION_TTL_MS,
): boolean {
  if (!entityId) return false;
  return actions.some((action) => action.entityId === entityId && now - action.at >= 0 && now - action.at < ttlMs);
}

export type ChatSoundThread = {
  id: string;
  lastInboundAt: string | null;
};

/**
 * Chat sound when a thread gets a newer inbound, unless the admin is looking
 * at that thread at the bottom of an open tab.
 */
export function chatSoundEvents(input: {
  previous: ReadonlyMap<string, string | null>;
  threads: readonly ChatSoundThread[];
  now: number;
  hidden: boolean;
  focusedThreadId: string | null;
  focusedAtBottom: boolean;
  recentWindowMs?: number;
}): string[] {
  const recentWindowMs = input.recentWindowMs ?? 2 * 60 * 1000;
  const events: string[] = [];
  for (const thread of input.threads) {
    const inboundAt = thread.lastInboundAt;
    if (!inboundAt) continue;
    const inboundMs = Date.parse(inboundAt);
    if (!Number.isFinite(inboundMs)) continue;
    const known = input.previous.has(thread.id);
    const prevAt = input.previous.get(thread.id) ?? null;
    const prevMs = prevAt ? Date.parse(prevAt) : Number.NaN;
    const changed = known
      ? inboundAt !== prevAt && (prevAt == null || (Number.isFinite(prevMs) && inboundMs > prevMs))
      : inboundMs >= input.now - recentWindowMs;
    if (!changed) continue;
    const looking =
      !input.hidden &&
      input.focusedThreadId === thread.id &&
      input.focusedAtBottom;
    if (looking) continue;
    events.push(`in:${thread.id}:${inboundAt}`);
  }
  return events;
}

export function defaultSoundPrefs(): SoundPrefs {
  return { enabled: true, volume: 0.7, playWhenHidden: true };
}

export function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return 0.7;
  return Math.min(1, Math.max(0, Math.round(value * 100) / 100));
}

function localStore(): Storage | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage;
}

function sessionStore(): Storage | null {
  if (typeof window === 'undefined') return null;
  return window.sessionStorage;
}

export function readSoundPrefs(): SoundPrefs {
  const fallback = defaultSoundPrefs();
  const store = localStore();
  if (!store) return fallback;
  const raw = store.getItem(PREFS_KEY);
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as Partial<SoundPrefs>;
    return {
      enabled: parsed.enabled !== false,
      volume: clampVolume(typeof parsed.volume === 'number' ? parsed.volume : fallback.volume),
      playWhenHidden: parsed.playWhenHidden !== false,
    };
  } catch {
    return fallback;
  }
}

export function writeSoundPrefs(prefs: SoundPrefs): void {
  const store = localStore();
  if (!store) return;
  const next: SoundPrefs = {
    enabled: prefs.enabled,
    volume: clampVolume(prefs.volume),
    playWhenHidden: prefs.playWhenHidden,
  };
  store.setItem(PREFS_KEY, JSON.stringify(next));
}

export function soundUnlocked(): boolean {
  return localStore()?.getItem(UNLOCK_KEY) === '1';
}

export function soundPromptDismissed(): boolean {
  return localStore()?.getItem(DISMISS_KEY) === '1';
}

export function dismissSoundPrompt(): void {
  localStore()?.setItem(DISMISS_KEY, '1');
}

function readLastPlayedAt(): number {
  const raw = localStore()?.getItem(LAST_PLAYED_KEY);
  const value = raw ? Number(raw) : 0;
  return Number.isFinite(value) ? value : 0;
}

function writeLastPlayedAt(now: number): void {
  localStore()?.setItem(LAST_PLAYED_KEY, String(now));
}

export function readOwnActions(): { entityId: string; at: number }[] {
  const raw = sessionStore()?.getItem(OWN_ACTIONS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => {
      if (typeof item !== 'object' || item == null) return [];
      const entityId = 'entityId' in item ? item.entityId : null;
      const at = 'at' in item ? item.at : null;
      if (typeof entityId !== 'string' || typeof at !== 'number') return [];
      return [{ entityId, at }];
    });
  } catch {
    return [];
  }
}

export function rememberOwnAdminAction(entityId: string): void {
  const store = sessionStore();
  if (!store || !entityId) return;
  const now = Date.now();
  const next = readOwnActions().filter((action) => now - action.at < OWN_ACTION_TTL_MS);
  next.push({ entityId, at: now });
  store.setItem(OWN_ACTIONS_KEY, JSON.stringify(next));
}

const heard = new Set<string>();
let channel: BroadcastChannel | null = null;
let generalAudio: HTMLAudioElement | null = null;
let chatAudio: HTMLAudioElement | null = null;
let securityAudio: HTMLAudioElement | null = null;

function browserLock(): SoundLockStore {
  return {
    get(key) {
      return localStore()?.getItem(key) ?? null;
    },
    set(key, value) {
      localStore()?.setItem(key, value);
    },
  };
}

function bus(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    channel = new BroadcastChannel(SOUND_CHANNEL);
    channel.onmessage = (event: MessageEvent<unknown>) => {
      const data = event.data;
      if (typeof data !== 'object' || data == null || !('eventId' in data)) return;
      const eventId = data.eventId;
      if (typeof eventId === 'string') heard.add(eventId);
    };
  }
  return channel;
}

function audioFor(kind: SoundKind): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null;
  if (kind === 'general') {
    if (!generalAudio) generalAudio = new Audio(SOURCES.general);
    return generalAudio;
  }
  if (kind === 'security') {
    if (!securityAudio) securityAudio = new Audio(SOURCES.security);
    return securityAudio;
  }
  if (!chatAudio) chatAudio = new Audio(SOURCES.chat);
  return chatAudio;
}

/** Call from a click so the browser allows later playback. */
export function unlockAdminSounds(): void {
  const store = localStore();
  store?.setItem(UNLOCK_KEY, '1');
  store?.removeItem(DISMISS_KEY);
  const audio = audioFor('general');
  if (!audio) return;
  audio.volume = readSoundPrefs().volume;
  const played = audio.play();
  void played
    .then(() => {
      audio.pause();
      audio.currentTime = 0;
    })
    .catch(() => {
      // The click still records the choice. The next gesture can retry playback.
    });
}

/** The security alert has its own on/off and volume (kept on the account), plays over other sounds, and in one tab only. */
export function playSecuritySound(eventId: string, volume: number): void {
  if (!soundUnlocked() || heard.has(eventId)) return;
  heard.add(eventId);
  if (!tryClaimSoundEvent(browserLock(), eventId, Date.now())) return;
  bus()?.postMessage({ eventId });
  const audio = audioFor('security');
  if (!audio) return;
  audio.volume = clampVolume(volume);
  audio.currentTime = 0;
  void audio.play().catch(() => undefined);
}

function showDesktopNotification(title: string, body: string): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const safeTitle = title.trim().slice(0, 80) || 'AskAlert Admin';
  const safeBody = body.trim().slice(0, 140);
  try {
    new Notification(safeTitle, { body: safeBody });
  } catch {
    // Some browsers block the Notification constructor without a user gesture.
  }
}

export function requestDesktopAlerts(): void {
  if (typeof Notification === 'undefined') return;
  if (Notification.permission === 'default') {
    void Notification.requestPermission();
  }
}

export function playAdminSound(
  kind: SoundKind,
  input: { eventId: string; entityId?: string | null; title?: string; body?: string },
): void {
  if (!input.eventId) return;
  const prefs = readSoundPrefs();
  const now = Date.now();
  const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
  const ownAction = isOwnRecentAction(readOwnActions(), input.entityId ?? null, now);
  const alreadyClaimed = heard.has(input.eventId);
  const decision = decideSoundPlayback({
    enabled: prefs.enabled,
    unlocked: soundUnlocked(),
    playWhenHidden: prefs.playWhenHidden,
    hidden,
    now,
    lastPlayedAt: readLastPlayedAt(),
    ownAction,
    alreadyClaimed,
  });
  if (decision !== 'play') return;

  const claimed = tryClaimSoundEvent(browserLock(), input.eventId, now);
  if (!claimed) {
    heard.add(input.eventId);
    return;
  }
  heard.add(input.eventId);
  bus()?.postMessage({ eventId: input.eventId });
  writeLastPlayedAt(now);

  const audio = audioFor(kind);
  if (audio) {
    audio.volume = prefs.volume;
    audio.currentTime = 0;
    void audio.play().catch(() => {
      // Autoplay can still fail if this tab never received a gesture.
    });
  }

  if (hidden && prefs.playWhenHidden && input.title) {
    showDesktopNotification(input.title, input.body ?? '');
  }
}
