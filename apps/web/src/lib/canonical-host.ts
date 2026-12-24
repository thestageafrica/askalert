/**
 * One origin for the app. www and the bare domain are two origins to a browser: separate sign-ins, service workers and push
 * registrations, so one phone can end up registered twice. A visit on the other one is sent to the canonical host before any
 * app code runs. Only that twin is redirected: preview deployments and local development are left alone.
 */
export function canonicalRedirect(href: string, siteUrl: string): string | null {
  const url = new URL(href);
  const site = new URL(siteUrl);
  const twin = site.hostname.startsWith('www.') ? site.hostname.slice(4) : `www.${site.hostname}`;
  if (url.hostname !== twin) return null;
  return `${site.origin}${url.pathname}${url.search}${url.hash}`;
}

/**
 * The same rule as an inline script for the document head, so it runs before sign-in or push registration. Before leaving,
 * it drops this origin's push subscription and service worker: otherwise they would keep receiving after the redirect.
 * It never waits more than two seconds for that.
 */
export function canonicalGuardScript(siteUrl: string): string {
  const site = new URL(siteUrl);
  const twin = site.hostname.startsWith('www.') ? site.hostname.slice(4) : `www.${site.hostname}`;
  return `(function(){
if (location.hostname !== ${JSON.stringify(twin)}) return;
var u = new URL(location.href), gone = false;
function go(){ if (gone) return; gone = true; location.replace(${JSON.stringify(site.origin)} + u.pathname + u.search + u.hash); }
setTimeout(go, 2000);
if (!navigator.serviceWorker) return go();
// Its worker goes, so nothing else would ever delete what it cached.
if (window.indexedDB) indexedDB.deleteDatabase('serwist-expiration');
var cleared = window.caches ? caches.keys().then(function (names) {
  return Promise.all(names.map(function (n) { return caches.delete(n); }));
}).catch(function () {}) : Promise.resolve();
navigator.serviceWorker.getRegistrations().then(function (regs) {
  return Promise.all([cleared].concat(regs.map(function (r) {
    return r.pushManager.getSubscription().then(function (s) { return s && s.unsubscribe(); }).then(function () { return r.unregister(); });
  })));
}).then(go, go);
})();`;
}
