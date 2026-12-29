// Let a new worker wait until all clients using the old ABI close.
const generation = "rgo-shell-BUILD_ID";
const shell = ["/", "/app.css", "/app.js", "/input.js", "/files.js", "/render.js", "/window.js",
  "/abi.js", "/trap.js", "/app.wasm", "/serif.ttf", "/manifest.webmanifest",
  "/icon.png", "/icon-192.png", "/maskable.png", "/apple-touch-icon.png"];
self.addEventListener("install", event => event.waitUntil(
  caches.open(generation).then(cache => Promise.all(shell.map(async path=>{
    // Revalidate the page's HTTP cache. A 304 reuses its response body.
    const response=await fetch(path,{cache:"no-cache"});
    if (!response.ok || "rgo-shell-"+response.headers.get("X-Rgo-Build")!==generation) {
      throw Error("Shell changed during installation");
    }
    await cache.put(path,response);
  })))
));
self.addEventListener("activate", event => event.waitUntil((async () => {
  for (const key of await caches.keys()) {
    if (key.startsWith("rgo-shell-") && key !== generation) await caches.delete(key);
  }
  await self.clients.claim();
})()));
self.addEventListener("fetch", event => {
  const request = event.request, url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || !shell.includes(url.pathname)) return;
  event.respondWith(caches.open(generation).then(async cache => (await cache.match(url.pathname)) || fetch(request)));
});
