"use strict";

const PREFIX = "geosphere:" + self.registration.scope + ":";
const CACHE_NAME = PREFIX + "v2";
const MANIFEST_URL = "asset-manifest.json";

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const response = await fetch(MANIFEST_URL, { cache: "no-cache" });
    if (!response.ok) throw new Error(`Asset manifest: HTTP ${response.status}`);
    const manifest = await response.json();
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(manifest.assets.map(asset => new URL(asset, self.registration.scope).href));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(event.request, { ignoreSearch: true });
    if (cached) return cached;
    try {
      const response = await fetch(event.request);
      if (response.ok) (await caches.open(CACHE_NAME)).put(event.request, response.clone());
      return response;
    } catch (error) {
      if (event.request.mode === "navigate") return cache.match(new URL("index.html", self.registration.scope).href);
      throw error;
    }
  })());
});
