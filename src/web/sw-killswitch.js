/*
 * EMERGENCY ONLY — not part of a normal build. If a deploy ever ships a broken service worker that traps visitors on a
 * bad cached version, publish THIS file as sw.js (see ARCHITECTURE §11, "Service worker emergency"). The browser fetches
 * sw.js itself, past any worker, and it is served no-cache, so every visitor picks this up on their next visit or
 * update check. It deletes this site's caches, unregisters itself and reloads open pages, which then load straight
 * from the network with no worker. Ship a fixed normal build afterwards; it registers a fresh worker.
 */
'use strict';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('studio-shell:')) await caches.delete(k);
    await self.registration.unregister();
    for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url);
  })());
});
