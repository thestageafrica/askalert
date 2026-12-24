/// <reference lib="esnext" />
/// <reference lib="webworker" />
import type { PrecacheEntry, SerwistGlobalConfig } from 'serwist';
import { Serwist } from 'serwist';
import { deleteUnknownCaches, handleRequest } from '../lib/sw/cache-policy';

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

// Serwist only precaches the build files. What else may be kept is decided in cache-policy.ts.
const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
});

// Registered before Serwist's own listener, so a request answered here is not offered to it too.
self.addEventListener('fetch', (event) => {
  // Serwist answers its own build files.
  if (serwist.getUrlsToPrecacheKeys().has(event.request.url)) return;
  const handled = handleRequest(event.request, {
    origin: self.location.origin,
    caches,
    fetch: async (request) => ((await event.preloadResponse) as Response | undefined) ?? fetch(request),
    precached: (path) => serwist.matchPrecache(path),
  });
  if (!handled) return;
  event.stopImmediatePropagation();
  event.respondWith(handled);
});

self.addEventListener('activate', (event) => {
  event.waitUntil(deleteUnknownCaches(caches));
  // Earlier versions recorded the address of every cached response here, Supabase queries included.
  indexedDB.deleteDatabase('serwist-expiration');
});

serwist.addEventListeners();

type PushData = {
  title?: string;
  icon?: string;
  badge?: string;
  body?: string;
  url?: string;
  notificationId?: string;
  mode?: string;
  /** Set on chat pushes: one notification per conversation. */
  tag?: string;
};

self.addEventListener('push', (event) => {
  let data: PushData = {};
  try {
    data = event.data ? (event.data.json() as PushData) : {};
  } catch {
    data = { body: event.data?.text() };
  }

  const title = data.title?.trim() || 'AskAlert';
  const body = data.body?.trim() || 'You have a new update';
  // Use the notification's url if it starts with / (safe path check).
  // Fall back to the notifications centre for the right mode.
  const mode = data.mode ?? (data.url?.startsWith('/vendor/') ? 'vendor' : 'buyer');
  const fallback = mode === 'vendor' ? '/vendor/notifications/' : '/app/notifications/';
  const url = data.url?.startsWith('/') ? data.url : fallback;

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      // renotify (only valid with a tag) makes the replacement alert again; without it a later message would arrive silently.
      ...(data.tag ? ({ tag: data.tag, renotify: true } as NotificationOptions) : {}),
      data: { url, notificationId: data.notificationId, mode },
      // badge is a white-on-transparent 96px mask (Android reads only its alpha).
      badge: data.badge?.startsWith('/') ? data.badge : '/icons/badge-96.png',
      icon: data.icon?.startsWith('/') ? data.icon : '/icons/icon-192.png',
    }),
  );
});

// The browser changed or dropped this device's push subscription (the push service rotated it). The service worker cannot
// save it: it has no sign-in. It tells every open page, and each signed-in page re-saves it (push-client.ts
// ensurePushRegistered). With no page open, the app-start check does it the next time the app opens.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        client.postMessage({ type: 'askalert-push-resync' });
      }
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = event.notification.data as { url?: string; mode?: string } | undefined;
  const mode = notifData?.mode ?? 'buyer';
  const fallback = mode === 'vendor' ? '/vendor/notifications/' : '/app/notifications/';
  const rawUrl = typeof notifData?.url === 'string' ? notifData.url : fallback;
  const target = new URL(rawUrl, self.location.origin).href;

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      for (const client of windows) {
        if ('focus' in client) {
          await client.focus();
          if ('navigate' in client) {
            await (client as WindowClient).navigate(target);
          }
          return;
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});
