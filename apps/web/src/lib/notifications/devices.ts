import { z } from 'zod';
import type { AskAlertSupabase } from '@askalert/db';

/** The browser and operating-system class, from the user agent. No version, model or address is kept. */
export function deviceLabel(userAgent: string): string {
  const browser = /Edg(e|A|iOS)?\//.test(userAgent)
    ? 'Edge'
    : /OPR\/|Opera/.test(userAgent)
      ? 'Opera'
      : /SamsungBrowser/.test(userAgent)
        ? 'Samsung Internet'
        : /Firefox\/|FxiOS/.test(userAgent)
          ? 'Firefox'
          : /Chrome\/|CriOS/.test(userAgent)
            ? 'Chrome'
            : /Safari\//.test(userAgent)
              ? 'Safari'
              : 'Browser';
  const system = /iPhone|iPod/.test(userAgent)
    ? 'iPhone'
    : /iPad/.test(userAgent)
      ? 'iPad'
      : /Android/.test(userAgent)
        ? 'Android'
        : /CrOS/.test(userAgent)
          ? 'ChromeOS'
          : /Windows/.test(userAgent)
            ? 'Windows'
            : /Macintosh|Mac OS X/.test(userAgent)
              ? 'macOS'
              : /Linux/.test(userAgent)
                ? 'Linux'
                : 'device';
  return `${browser} on ${system}`;
}

export type DeviceIdEnv = {
  host: string;
  readStore: () => string | null;
  writeStore: (value: string) => void;
  readCookie: () => string;
  writeCookie: (value: string) => void;
  random: () => string;
};

const ID = /^[0-9a-f-]{36}$/i;
const COOKIE = 'askalert_device';

/**
 * A random id for this browser, made here and derived from nothing about the device. It is also kept in a cookie for the whole
 * domain, so www and the bare domain agree and a new registration replaces the old one.
 */
export function browserDeviceId(env: DeviceIdEnv): string {
  const fromCookie = new RegExp(`(?:^|; )${COOKIE}=([0-9a-fA-F-]{36})(?:;|$)`).exec(env.readCookie())?.[1];
  const stored = env.readStore();
  const id = fromCookie ?? (stored && ID.test(stored) ? stored : env.random());
  env.writeStore(id);
  const shared = env.host === 'askalert.com' || env.host.endsWith('.askalert.com') ? '; Domain=askalert.com' : '';
  env.writeCookie(`${COOKIE}=${id}; Path=/; Max-Age=34560000; SameSite=Lax; Secure${shared}`);
  return id;
}

/** This browser's id, or null outside a browser. Storage that is blocked only means the id is not remembered. */
export function thisDeviceId(): string | null {
  if (typeof window === 'undefined' || typeof crypto?.randomUUID !== 'function') return null;
  const safe = <T>(read: () => T, fallback: T): T => {
    try {
      return read();
    } catch {
      return fallback;
    }
  };
  return browserDeviceId({
    host: window.location.hostname,
    readStore: () => safe(() => window.localStorage.getItem('askalert.device_id'), null),
    writeStore: (value) => safe(() => window.localStorage.setItem('askalert.device_id', value), undefined),
    readCookie: () => safe(() => document.cookie, ''),
    writeCookie: (value) => safe(() => void (document.cookie = value), undefined),
    random: () => crypto.randomUUID(),
  });
}

const deviceSchema = z.object({
  id: z.string(),
  label: z.string().nullable(),
  origin: z.string().nullable(),
  created_at: z.string(),
  last_success_at: z.string().nullable(),
  this_device: z.boolean(),
});
export type PushDevice = z.infer<typeof deviceSchema>;
export type DeviceOutcome = 'sent' | 'failed' | 'removed';

export const deviceResultText = (outcome: DeviceOutcome): string =>
  outcome === 'sent' ? 'Test sent' : outcome === 'failed' ? 'Test failed' : 'Removed: no longer registered';

type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }> };
const rpc = (client: AskAlertSupabase) => client as unknown as Rpc;

/** The person's own registrations. No endpoint or key comes back. Null when it could not be read. */
export async function loadPushDevices(client: AskAlertSupabase): Promise<PushDevice[] | null> {
  try {
    const { data, error } = await rpc(client).rpc('list_my_push_devices', { p_device_id: thisDeviceId() });
    const parsed = z.array(deviceSchema).safeParse(data);
    return !error && parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function removePushDevice(client: AskAlertSupabase, id: string): Promise<boolean> {
  const { error } = await rpc(client).rpc('remove_my_push_device', { p_id: id });
  return !error;
}

export async function removeOtherPushDevices(client: AskAlertSupabase): Promise<boolean> {
  const { data, error } = await rpc(client).rpc('remove_my_other_push_devices', { p_device_id: thisDeviceId() });
  return !error && (data as { ok?: unknown } | null)?.ok === true;
}
