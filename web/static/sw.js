// A new worker takes over at once. Pages keep the files they started with, and reload themselves
// when nobody is in the middle of something (see `updates` in app.js).
const generation = "rgo-shell-BUILD_ID";
const shell = ["/", "/app.css", "/boot.js", "/app.js", "/input.js", "/fling.js", "/scroll.js", "/files.js", "/render.js", "/window.js",
  "/abi.js", "/trap.js", "/app.wasm", "/serif.ttf", "/manifest.webmanifest",
  "/icon.png", "/icon-192.png", "/maskable.png", "/apple-touch-icon.png"];
async function fetchShell(path) {
  // Revalidate the page's HTTP cache. A 304 reuses its response body.
  const response=await fetch(path,{cache:"no-cache"});
  if (!response.ok || "rgo-shell-"+response.headers.get("X-Rgo-Build")!==generation) {
    throw Error("Shell changed during download");
  }
  return response;
}
self.addEventListener("install", event => { self.skipWaiting(); event.waitUntil(
  caches.open(generation).then(cache => Promise.all(shell.map(async path=>
    cache.put(path,await fetchShell(path))
  )))
); });
self.addEventListener("activate", event => event.waitUntil((async () => {
  for (const key of await caches.keys()) {
    if (key.startsWith("rgo-shell-") && key !== generation) await caches.delete(key);
  }
  await self.clients.claim();
})()));
self.addEventListener("fetch", event => {
  const request = event.request, url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || !shell.includes(url.pathname)) return;
  event.respondWith(caches.open(generation).then(async cache => {
    const saved=await cache.match(url.pathname);
    if (saved) return saved;
    const response=await fetchShell(url.pathname);
    await cache.put(url.pathname,response.clone()).catch(()=>{});
    return response;
  }));
});
