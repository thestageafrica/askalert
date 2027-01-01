'use client';

/**
 * Installing AskAlert from the browser, for the public site. The browser's install offer (beforeinstallprompt, Chrome and Android)
 * is caught once and shared, so the Get the app button and the pull-up use the same one. The device remembers only when "Not now"
 * was pressed and how many times (no personal data): 14 days the first time, 30 days after that.
 */
import { useEffect, useState } from 'react';

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
export type InstallWay = 'prompt' | 'ios' | 'none' | 'installed';

const SNOOZE_KEY = 'askalert.site.installSnooze';
const DAY = 86_400_000;
let caught: InstallEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    caught = event as InstallEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    caught = null;
    notify();
  });
}

export function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
}

export function isIosSafari(): boolean {
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return ios && /WebKit/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
}

export function installWay(): InstallWay {
  if (isStandalone()) return 'installed';
  if (caught) return 'prompt';
  return isIosSafari() ? 'ios' : 'none';
}

export function useInstallWay(): InstallWay {
  const [way, setWay] = useState<InstallWay>('none');
  useEffect(() => {
    const sync = () => setWay(installWay());
    sync();
    listeners.add(sync);
    return () => {
      listeners.delete(sync);
    };
  }, []);
  return way;
}

/** Opens the browser's own install window. True when the visitor accepted. */
export async function promptInstall(): Promise<boolean> {
  const event = caught;
  if (!event) return false;
  await event.prompt();
  const { outcome } = await event.userChoice;
  caught = null;
  notify();
  return outcome === 'accepted';
}

type Snooze = { until: number; count: number };
function readSnooze(): Snooze {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(SNOOZE_KEY) ?? 'null') as Partial<Snooze> | null;
    return { until: Number(parsed?.until) || 0, count: Number(parsed?.count) || 0 };
  } catch {
    return { until: 0, count: 0 };
  }
}

export function snoozed(now = Date.now()): boolean {
  return readSnooze().until > now;
}

/** "Not now": 14 days the first time, 30 days every time after. */
export function snooze(now = Date.now()): void {
  const { count } = readSnooze();
  try {
    window.localStorage.setItem(SNOOZE_KEY, JSON.stringify({ until: now + (count === 0 ? 14 : 30) * DAY, count: count + 1 }));
  } catch {
    // Private mode: the sheet may come back next visit. Nothing else to do.
  }
}

/** The site's own event for "the install sheet opened or closed", so the WhatsApp button can step aside. */
export const INSTALL_SHEET_EVENT = 'askalert:install-sheet';
export const OPEN_INSTALL_EVENT = 'askalert:open-install';
