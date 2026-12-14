// pi remote's service worker. One job: the page opens even when the network drops, instead of the browser's
// (or Android's) error page. The page then shows that it is offline and reconnects by itself.
//
// - Pages: network first, so a new version is used as soon as it is online; the last good copy when offline.
// - /_next/static: these file names change with every build, so a cached copy is always right.
// - Everything else (/api, /p/ previews, uploads, the event stream) is never touched.
const CACHE = "pi-remote-shell-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/p/")) return;

  if (url.pathname.startsWith("/_next/static/")) {
    e.respondWith(caches.open(CACHE).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone());
      return res;
    }));
    return;
  }

  if (req.mode === "navigate" && url.pathname === "/") { // the app itself, not downloads or other files
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      try {
        // Give a hanging network 8 s, then fall back to the saved page.
        const res = await Promise.race([fetch(req), new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 8000))]);
        if (res.ok && (res.headers.get("content-type") || "").includes("text/html")) c.put("/", res.clone());
        return res;
      } catch (err) {
        const hit = await c.match("/");
        if (hit) return hit;
        throw err;
      }
    })());
  }
});
