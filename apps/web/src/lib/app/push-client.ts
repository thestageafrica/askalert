'use client';

import { webBrowserClient, webSupabaseEnabled } from '../supabase-browser';
import { deviceLabel, thisDeviceId } from '../notifications/devices';
import { syncPushRegistration, type PushSyncResult } from './push-sync';

type RpcClient = {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
};

export type PushPermissionState =
  | 'unsupported'
  | 'blocked'
  | 'default'
  | 'enabled'
  | 'ios_needs_homescreen';

function isIosSafari(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const ua = navigator.userAgent;
  const iOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const webkit = /WebKit/.test(ua);
  const otherBrowser = /CriOS|Chrome|FxiOS|EdgiOS/.test(ua);
  return iOS && webkit && !otherBrowser;
}

function isStandaloneDisplay(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    ('standalone' in navigator &&
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone))
  );
}

export function getPushPermissionState(): PushPermissionState {
  if (typeof window === 'undefined') {
    return 'unsupported';
  }
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    if (isIosSafari() && !isStandaloneDisplay()) {
      return 'ios_needs_homescreen';
    }
    return 'unsupported';
  }
  if (isIosSafari() && !isStandaloneDisplay()) {
    return 'ios_needs_homescreen';
  }
  if (Notification.permission === 'denied') {
    return 'blocked';
  }
  if (Notification.permission === 'granted') {
    return 'enabled';
  }
  return 'default';
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

export async function subscribeToPush(): Promise<
  | { ok: true; subscription: PushSubscriptionJSON }
  | { ok: false; state: PushPermissionState; error?: string }
> {
  const state = getPushPermissionState();
  if (state === 'unsupported' || state === 'ios_needs_homescreen' || state === 'blocked') {
    return { ok: false, state };
  }

  const permission =
    Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
  if (permission !== 'granted') {
    return { ok: false, state: permission === 'denied' ? 'blocked' : 'default' };
  }

  return registerThisDevice();
}

/**
 * Subscribes this browser (if it has no subscription) and saves it for the signed-in account. Never asks for permission: the
 * callers have already checked it. Used by the Turn on buttons and by the quiet re-register.
 */
async function registerThisDevice(): Promise<
  | { ok: true; subscription: PushSubscriptionJSON }
  | { ok: false; state: PushPermissionState; error?: string }
> {
  const registration = await navigator.serviceWorker.ready;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!publicKey) {
    return {
      ok: false,
      state: 'unsupported',
      error: 'Push public key is missing on this build.',
    };
  }

  const existing = await registration.pushManager.getSubscription();
  const subscription =
    existing ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
    }));

  const json = subscription.toJSON();
  const saved = await savePushSubscription(json);
  if (!saved.ok) {
    return { ok: false, state: 'default', error: saved.error };
  }

  return { ok: true, subscription: json };
}

/**
 * On app start, after sign-in, and when the service worker reports a changed subscription: if permission is already granted
 * and the person's push switch is on, make sure this browser's subscription is saved for this account. Silent: no prompt, no
 * message, nothing stored in the browser, nothing logged. See push-sync.ts for the rules.
 */
export async function ensurePushRegistered(): Promise<PushSyncResult> {
  if (typeof window === 'undefined' || !webSupabaseEnabled()) return 'skipped_no_permission';
  const client = webBrowserClient();
  if (!client) return 'skipped_no_permission';
  const rpc = client as unknown as RpcClient;
  return syncPushRegistration({
    permission: () => {
      const state = getPushPermissionState();
      if (state === 'enabled') return 'granted';
      if (state === 'blocked') return 'denied';
      return state === 'default' ? 'default' : 'unsupported';
    },
    prefOn: async () => {
      // Either mode's push switch being on is enough: a subscription belongs to the account, not to a mode.
      for (const mode of ['buyer', 'vendor']) {
        const { data, error } = await rpc.rpc('get_notification_prefs', { p_mode: mode });
        if (!error && data && typeof data === 'object' && (data as { push?: unknown }).push === true) return true;
      }
      return false;
    },
    currentEndpoint: async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return (await registration?.pushManager.getSubscription())?.endpoint ?? null;
    },
    savedEndpoints: async () => {
      const { data, error } = await (client as unknown as {
        from: (t: string) => { select: (c: string) => Promise<{ data: Array<{ endpoint?: unknown; device_id?: unknown }> | null; error: unknown }> };
      })
        .from('push_subscriptions')
        .select('endpoint, device_id');
      if (error || !Array.isArray(data)) return null;
      // A row saved before this browser had an id does not count, so it is saved again and gets one.
      const id = thisDeviceId();
      return data.flatMap((row) => (typeof row.endpoint === 'string' && (id === null || row.device_id === id) ? [row.endpoint] : []));
    },
    registerThisDevice: async () => (await registerThisDevice()).ok,
  });
}

/** The service worker posts this when the browser changes or drops the push subscription. Returns the cleanup. */
export const PUSH_RESYNC_MESSAGE = 'askalert-push-resync';
export function listenForPushResync(onResync: () => void): () => void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return () => undefined;
  const handler = (event: MessageEvent) => {
    if ((event.data as { type?: unknown } | null)?.type === PUSH_RESYNC_MESSAGE) onResync();
  };
  navigator.serviceWorker.addEventListener('message', handler);
  return () => navigator.serviceWorker.removeEventListener('message', handler);
}

async function savePushSubscription(
  subscription: PushSubscriptionJSON,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!subscription.endpoint || !subscription.keys?.p256dh || !subscription.keys?.auth) {
    return { ok: false, error: 'Incomplete push subscription from the browser.' };
  }

  if (!webSupabaseEnabled()) {
    // Local mock mode: keep permission on, but server push cannot target this device.
    return { ok: true };
  }

  const client = webBrowserClient();
  if (!client) {
    return { ok: false, error: 'Supabase is not configured in this build.' };
  }

  const { data: userData, error: userError } = await client.auth.getUser();
  if (userError || !userData.user?.id) {
    return { ok: false, error: 'Sign in to enable push on this device.' };
  }

  // The database saves it for this account, and moves it here if another account on this browser had it.
  const { error } = await (client as unknown as RpcClient).rpc('save_push_subscription', {
    p_endpoint: subscription.endpoint,
    p_keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
    p_device_label: deviceLabel(navigator.userAgent),
    p_origin_host: window.location.host,
    p_device_id: thisDeviceId(),
  });

  if (error) {
    return { ok: false, error: 'Could not turn on notifications. Please try again.' };
  }
  return { ok: true };
}

/**
 * On sign-out, while still signed in: remove this browser's subscription from the account that is leaving, so the next
 * person on this browser does not get that account's notifications. Never throws, never logs the endpoint.
 */
export async function detachPushSubscription(): Promise<void> {
  try {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !webSupabaseEnabled()) {
      return;
    }
    const client = webBrowserClient();
    if (!client) return;
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription?.endpoint) return;
    await (client as unknown as RpcClient).rpc('remove_push_subscription', { p_endpoint: subscription.endpoint });
  } catch {
    // Signing out must never wait on this.
  }
}

export function pushStateLabel(state: PushPermissionState): string {
  switch (state) {
    case 'enabled':
      return 'Enabled';
    case 'blocked':
      return 'Blocked in browser settings';
    case 'unsupported':
      return 'Not supported on this browser';
    case 'ios_needs_homescreen':
      return 'Add to Home Screen first';
    default:
      return 'Off';
  }
}
