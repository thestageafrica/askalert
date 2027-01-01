/** Push notices for staff on this device (H25 D). The public key comes from the server, so no build setting is needed. */
import { z } from 'zod';
import { adminRpc } from './admin-rpc';
import { adminBrowserClient } from './supabase-browser';

export type PushState = 'ready' | 'on' | 'blocked' | 'iphone_install' | 'unsupported';
const replySchema = z.object({ ok: z.boolean(), code: z.string().optional(), key: z.string().optional() });

const WORDS: Record<string, string> = {
  keys_missing: 'The push keys are not set on the server yet. A super admin adds them once (see the deploy notes).', wait: 'Wait ten seconds, then try again.', no_device: 'No device is added yet. Turn push on for this one first.',
  refused: 'The push service did not take it. Turn push off and on again on that device.', blocked: 'This browser blocks notices from Admin. Allow them in its site settings, then try again.',
};
const wordsFor = (code: string | undefined) => WORDS[code ?? ''] ?? 'That did not work. Try again.';

export async function pushState(): Promise<PushState> {
  const iphone = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (iphone && !window.matchMedia('(display-mode: standalone)').matches) return 'iphone_install';
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  return (await currentSubscription()) ? 'on' : 'ready';
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration('/admin-sw.js').catch(() => undefined);
  return (await registration?.pushManager.getSubscription()) ?? null;
}
/** The end of this browser's own address, to find it in the list. */
export const myEndpointEnd = async (): Promise<string> => ((await currentSubscription())?.endpoint ?? '').slice(-16);

async function ask(action: 'key' | 'test'): Promise<z.infer<typeof replySchema>> {
  const client = adminBrowserClient();
  if (!client) return { ok: false };
  const { data, error } = await client.functions.invoke('admin-push', { body: { action } });
  const parsed = replySchema.safeParse(data);
  return error || !parsed.success ? { ok: false } : parsed.data;
}

function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const raw = atob((key + '='.repeat((4 - (key.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

const deviceLabel = (): string => {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : 'Safari';
  return `${browser} on ${/Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'Linux'}`;
};

export async function turnPushOn(): Promise<string | null> {
  const client = adminBrowserClient();
  if (!client) return wordsFor(undefined);
  // Asked first, while the tap still counts.
  if ((await Notification.requestPermission()) !== 'granted') return wordsFor('blocked');
  const reply = await ask('key');
  if (!reply.key) return wordsFor(reply.code);
  await navigator.serviceWorker.register('/admin-sw.js');
  const registration = await navigator.serviceWorker.ready;
  try {
    const subscription = (await registration.pushManager.getSubscription()) ?? (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(reply.key) }));
    const json = subscription.toJSON();
    const { error } = await adminRpc(client, 'admin_push_save', { p_endpoint: json.endpoint, p_keys: json.keys, p_label: deviceLabel() });
    return error ? wordsFor(undefined) : null;
  } catch {
    return 'This browser would not turn push on. Check that notices are allowed for it.';
  }
}

export async function removePushDevice(id: string, mine: boolean): Promise<void> {
  const client = adminBrowserClient();
  if (mine) await (await currentSubscription())?.unsubscribe();
  if (client) await adminRpc(client, 'admin_push_remove', { p_id: id });
}

export async function sendTestPush(): Promise<string | null> {
  const reply = await ask('test');
  return reply.ok ? null : wordsFor(reply.code);
}
