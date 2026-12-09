/**
 * Service worker (cache-purging, network-only).
 *
 * IMPORTANT: Legacy fss-v1 served all same-origin pages and third-party scripts cache-first
 * with no invalidation, AND Nginx previously cached /sw.js for 30 days. Returning mobile
 * users stayed trapped on pre-fix ALATPay checkout bundles that redirected to
 * web.alatpay.ng/embed ("Setup configuration not found. This page cannot be used directly.").
 *
 * This worker (fss-v3):
 *   - takes control immediately (skipWaiting + clients.claim)
 *   - deletes EVERY existing CacheStorage bucket on install and activate
 *   - NEVER intercepts or caches any fetch requests (no fetch listener)
 *   - remains registered solely so PushNotificationManager / PWA install continue to work
 */
const SW_VERSION = "fss-v3";

async function purgeAllCaches() {
  const keys = await caches.keys();
  await Promise.all(keys.map((k) => caches.delete(k)));
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(purgeAllCaches().catch(() => {}));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    purgeAllCaches()
      .catch(() => {})
      .then(() => self.clients.claim())
  );
});

self.addEventListener("sync", (event) => {
  if (event.tag === "assignment-queue") {
    event.waitUntil(
      Promise.resolve().then(() => console.log("Sync assignment queue", SW_VERSION))
    );
  }
});
