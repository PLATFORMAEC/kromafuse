/*
 * Service worker for the web build: offline app shell + automatic updates.
 *
 * - The build (scripts/build-web.js) replaces the BUILD line below with the real version and the list of every
 *   file in dist-web. The version includes a hash of all those files, so ANY change to the site produces a new
 *   sw.js, which the browser detects on its next update check (page load, tab focus, or every 30 minutes).
 * - A new worker installs into its own cache next to the old one, takes over at once and deletes the old cache.
 *   An open page with nothing open or running reloads into the new version; otherwise it shows
 *   "A new version is available — Reload", so work is never lost to an update.
 * - It only ever answers requests for this site's own files, from the cache, falling back to the network.
 *   It never fetches anything from another origin, and it never sees photos: they are read from the user's disk
 *   by the page and never requested over HTTP.
 */
'use strict';
const BUILD = { version: 'dev', assets: [] }; // replaced by build-web.js
const PREFIX = `studio-shell:${self.registration.scope}:`;
const CACHE = PREFIX + BUILD.version;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // bypass the HTTP cache so a new version never mixes in stale files
    await cache.addAll(BUILD.assets.map((u) => new Request(u, { cache: 'reload' })));
    // Take over at once, never wait. Waiting for "Reload" meant a fresh visit (a link from platform-aec.com) kept
    // opening the cached old build. Open pages decide for themselves (platform-web.js): reload if nothing is
    // unsaved, otherwise show "A new version is available — Reload".
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // not ours (there are none: the CSP allows only 'self')
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // Hosts like Netlify rewrite links to "pretty" URLs (/privacy for privacy.html), so try the .html name too.
    const pretty = url.pathname !== '/' && !/\.[a-z0-9]+$/i.test(url.pathname) ? url.pathname.replace(/\/$/, '') + '.html' : null;
    const hit = (await cache.match(req, { ignoreSearch: true })) || (pretty && (await cache.match(pretty)));
    if (hit) return hit;
    try { return await fetch(req); } catch (e) {
      // Offline: only the app itself (the site root) falls back to the cached index page; other pages fail normally.
      if (req.mode === 'navigate' && (url.pathname === '/' || url.pathname.endsWith('/index.html'))) return cache.match('./index.html');
      throw e;
    }
  })());
});
