/* Smart Sewer Management System — service worker
 *
 * RULES (safety-relevant):
 *  1. The worker caches ONLY the application shell and static assets.
 *  2. Sensor data, tank levels, valve feedback and commands are NEVER cached
 *     here. They travel over Firebase (WebSocket / cross-origin) and are held
 *     in memory by the app, which marks them stale as soon as they age.
 *  3. Cross-origin requests and /api/* are always network-only.
 */
const VERSION = "v1";
const SHELL_CACHE = `ssms-shell-${VERSION}`;
const STATIC_CACHE = `ssms-static-${VERSION}`;
const PRECACHE = ["/offline.html", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => ![SHELL_CACHE, STATIC_CACHE].includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;       // Firebase, map tiles, etc.
  if (url.pathname.startsWith("/api/")) return;          // never cache API responses

  // Page navigations: network first, fall back to cached shell, then offline page.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(SHELL_CACHE).then((c) => c.put(req, copy));
          return res;
        })
        .catch(async () => (await caches.match(req)) || (await caches.match("/offline.html")))
    );
    return;
  }

  // Hashed build assets: cache first.
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(STATIC_CACHE).then((c) => c.put(req, copy));
        return res;
      }))
    );
    return;
  }

  // Icons, manifest, images: stale-while-revalidate.
  if (/\.(png|svg|ico|webmanifest|woff2?)$/.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then((hit) => {
        const net = fetch(req).then((res) => {
          const copy = res.clone();
          caches.open(STATIC_CACHE).then((c) => c.put(req, copy));
          return res;
        }).catch(() => hit);
        return hit || net;
      })
    );
  }
});

/* Push notifications (Firebase Cloud Messaging data messages). */
self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (_) {}
  const d = data.data || data;
  const title = d.title || "Smart Sewer alert";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: d.body || "Open the app for details.",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      tag: d.alertId || "ssms",
      data: { url: d.url || "/alerts" },
      requireInteraction: d.severity === "critical",
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || "/alerts";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) if ("focus" in c) { c.navigate(target); return c.focus(); }
      return self.clients.openWindow(target);
    })
  );
});
