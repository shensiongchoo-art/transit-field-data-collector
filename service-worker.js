const CACHE_PREFIX = "transit-field-data-collector-";
const CACHE_VERSION = "v2";
const STATIC_CACHE = `${CACHE_PREFIX}${CACHE_VERSION}`;

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./manifest.webmanifest",
  "./service-worker.js",
  "./assets/icon.svg",
  "./assets/maskable-icon.svg",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./assets/maskable-512.png",
  "./stations-seed.json",
  "./rail-reference.json",
  "./src/app.js",
  "./src/db.js",
  "./src/geolocation.js",
  "./src/export.js",
  "./src/reference-data.js"
];

// Documentation is useful offline, but a missing guide must not stop the
// capture shell itself from installing.
const OPTIONAL_ASSETS = [
  "./README.md",
  "./FIELD-METHODOLOGY.md",
  "./setup.md",
  "./user-guide.md"
];

const appUrl = (path) => new URL(path, self.registration.scope).href;

async function cacheAsset(cache, path) {
  const url = appUrl(path);

  try {
    const response = await fetch(url, { cache: "reload" });
    if (response.ok) {
      await cache.put(url, response);
    }
  } catch (error) {
    // Installation is intentionally best-effort. Requests can be cached later
    // by the runtime handler when an optional resource becomes available.
    console.info(`[service worker] Could not pre-cache ${path}`, error);
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then(async (cache) => {
        await Promise.all(CORE_ASSETS.map((path) => cacheAsset(cache, path)));
        const missing = [];
        for (const path of CORE_ASSETS) {
          if (!await cache.match(appUrl(path))) missing.push(path);
        }
        if (missing.length) throw new Error(`Core offline assets missing: ${missing.join(", ")}`);
        await Promise.allSettled(OPTIONAL_ASSETS.map((path) => cacheAsset(cache, path)));
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith(CACHE_PREFIX) && name !== STATIC_CACHE)
            .map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
  );
});

async function cacheSuccessfulResponse(request, response) {
  if (!response || !response.ok || response.type === "opaque") {
    return response;
  }

  const cache = await caches.open(STATIC_CACHE);
  await cache.put(request, response.clone());
  return response;
}

async function navigationResponse(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }

  try {
    const response = await fetch(request);
    if (response.ok) {
      return await cacheSuccessfulResponse(request, response);
    }

    return (
      (await cache.match(appUrl("./index.html"))) ||
      (await cache.match(appUrl("./"))) ||
      response
    );
  } catch (error) {
    return (
      (await cache.match(appUrl("./index.html"))) ||
      (await cache.match(appUrl("./"))) ||
      Response.error()
    );
  }
}

async function staticResponse(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }

  try {
    const response = await fetch(request);
    return await cacheSuccessfulResponse(request, response);
  } catch (error) {
    return Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") {
    return;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(navigationResponse(request));
    return;
  }

  event.respondWith(staticResponse(request));
});
