/**
 * Service worker (offline support).
 *
 * IMPORTANT: Previous versions (fss-v1) served ALL same-origin pages cache-first with no
 * invalidation. Returning users kept loading stale HTML/RSC payloads that referenced old
 * JS bundles (e.g. the pre-fix ALATPay checkout, which redirected to web.alatpay.ng/embed and
 * failed with "Setup configuration not found"). This version:
 *   - bumps the cache name and deletes every old cache on activate
 *   - takes control immediately (skipWaiting + clients.claim)
 *   - NEVER intercepts cross-origin requests (payment gateways, CDNs, analytics)
 *   - NEVER intercepts /api, /_next, RSC payloads, payment/checkout pages or non-GET requests
 *   - uses NETWORK-FIRST for page navigations, falling back to cache only when offline
 */
const CACHE_NAME = "fss-v2";
const OFFLINE_FALLBACK_URLS = ["/"];

// Paths that must always come straight from the network.
const BYPASS_PATH_PREFIXES = [
  "/api/",
  "/_next/",
  "/finance",
  "/admission",
  "/applicant",
  "/student/courses/registration",
  "/payment",
  "/checkout",
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(OFFLINE_FALLBACK_URLS))
      .catch(() => {})
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function shouldBypass(request) {
  if (request.method !== "GET") return true;

  const url = new URL(request.url);
  // Never touch third-party requests (ALATPay, Remita, Paystack, CDNs...)
  if (url.origin !== self.location.origin) return true;

  // React Server Component / Next.js data requests
  if (url.searchParams.has("_rsc")) return true;
  if (request.headers.get("RSC") || request.headers.get("Next-Router-State-Tree")) return true;

  if (BYPASS_PATH_PREFIXES.some((p) => url.pathname.startsWith(p))) return true;

  return false;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (shouldBypass(request)) return;

  // Only page navigations are handled: network-first, cache as offline fallback.
  if (request.mode !== "navigate") return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok && response.type === "basic") {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(() =>
        caches.match(request).then((cached) => cached || caches.match("/"))
      )
  );
});

self.addEventListener("sync", (event) => {
  if (event.tag === "assignment-queue") {
    event.waitUntil(
      // In real app, read IndexedDB queue and POST to /api/assignments/submit
      Promise.resolve().then(() => console.log("Sync assignment queue"))
    );
  }
});
