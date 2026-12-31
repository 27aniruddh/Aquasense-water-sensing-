const CACHE_NAME = "aquasense-shell-v3";

self.addEventListener("install", event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE_NAME);
  const page = await fetch("/", {cache:"reload"});
  if (!page.ok) throw new Error("Sign in to install AquaSense");
  const html = await page.clone().text();
  const assets = Array.from(html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g), m => m[1]);
  if (!assets.length) throw new Error("Missing application assets");
  await cache.addAll([...assets, "/manifest.webmanifest", "/icon.svg"]);
  await cache.put("/", page);
  await self.skipWaiting();
})()));

self.addEventListener("activate", event => event.waitUntil((async () => {
  for (const key of await caches.keys()) {
    if (key.startsWith("aquasense-shell-") && key !== CACHE_NAME) await caches.delete(key);
  }
  await self.clients.claim();
})()));

self.addEventListener("fetch", event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  // Never cache access links, API data, or WebSocket traffic.
  const home = url.pathname === "/" || url.pathname === "/index.html";
  if (!home && !url.pathname.startsWith("/assets/") &&
      !["/manifest.webmanifest", "/icon.svg"].includes(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const saved = await cache.match(home ? "/" : req);
    if (saved && !home) return saved;
    try {
      const response = await fetch(req, {signal: AbortSignal.timeout(4000)});
      if (response.ok) {
        if (!home || (await response.clone().text()).includes("/assets/")) {
          await cache.put(home ? "/" : req, response.clone());
          return response;
        }
      }
      return saved || response;
    } catch {
      return saved || Response.error();
    }
  })());
});
