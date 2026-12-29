'use strict';

const CACHE_VERSION = '__CACHE_VERSION__';
const PRECACHE_URLS = /* __PRECACHE_URLS__ */ [];
const CACHE_PREFIX = 'divitracker-';
const STATIC_CACHE = CACHE_PREFIX + 'static-' + CACHE_VERSION;
const PAGES_CACHE = CACHE_PREFIX + 'pages-' + CACHE_VERSION;
const OFFLINE_URL = '/offline';
const MAX_CACHED_PAGES = 25;
const MAX_CACHED_STATIC = 60;

const PRECACHE_URL_SET = new Set(
    PRECACHE_URLS.map(function (entry) {
        return new URL(entry, self.location.origin).href;
    })
);
const PROTECTED_PAGE_URLS = new Set([new URL('/', self.location.origin).href]);

const CACHE_FIRST_PREFIXES = ['/static/fonts/', '/static/icons/', '/static/pwa/'];
const EXACT_STATIC_PATHS = new Set(['/manifest.webmanifest', '/favicon.ico']);
const CACHEABLE_PAGE_PATTERNS = [
    /^\/$/,
    /^\/year\/\d+$/,
    /^\/reports\/dividends-chart$/,
    /^\/reports\/yield-breakdown$/,
    /^\/investments\/\d+$/,
];
const FALLBACK_OFFLINE_HTML =
    '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1.0">' +
    '<title>Offline - DiviTracker</title></head>' +
    '<body style="background:#09251C;color:#F8EADC;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center;">' +
    '<main><h1>You&#39;re Offline</h1><p>Reconnect to view this page or save changes.</p></main>' +
    '</body></html>';

function isCacheablePagePath(pathname) {
    return CACHEABLE_PAGE_PATTERNS.some(function (pattern) {
        return pattern.test(pathname);
    });
}

function isCacheFirstAssetPath(pathname) {
    return CACHE_FIRST_PREFIXES.some(function (prefix) {
        return pathname.startsWith(prefix);
    });
}

function isStaleWhileRevalidateAssetPath(pathname) {
    return pathname.startsWith('/static/') || EXACT_STATIC_PATHS.has(pathname);
}

function canCacheStaticUrl(url) {
    return url.search === '' || PRECACHE_URL_SET.has(url.href);
}

function hasNoStoreDirective(response) {
    const cacheControl = (response.headers.get('Cache-Control') || '').toLowerCase();
    return cacheControl.split(',').some(function (directive) {
        return directive.trim() === 'no-store';
    });
}

function isCacheableResponse(response) {
    return Boolean(
        response &&
            response.ok &&
            response.type === 'basic' &&
            !response.redirected &&
            !hasNoStoreDirective(response)
    );
}

function isCacheableHtmlResponse(response) {
    if (!isCacheableResponse(response)) return false;
    const contentType = (response.headers.get('Content-Type') || '').toLowerCase();
    return contentType.includes('text/html');
}

function isPrefetchRequest(request) {
    const secPurpose = (request.headers.get('Sec-Purpose') || '').toLowerCase();
    const purpose = (request.headers.get('Purpose') || '').toLowerCase();
    return secPurpose.includes('prefetch') || purpose.includes('prefetch');
}

async function trimCache(cacheName, maxEntries, protectedUrls) {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;

    const protectedSet = protectedUrls || new Set();
    let remaining = keys.length;
    for (let i = 0; i < keys.length && remaining > maxEntries; i += 1) {
        if (protectedSet.has(keys[i].url)) continue;
        await cache.delete(keys[i]);
        remaining -= 1;
    }
}

async function cachePageResponse(request, response) {
    const cache = await caches.open(PAGES_CACHE);
    // Delete first so re-insertion refreshes LRU order.
    await cache.delete(request);
    await cache.put(request, response);
    await trimCache(PAGES_CACHE, MAX_CACHED_PAGES, PROTECTED_PAGE_URLS);
}

async function cacheStaticResponse(request, url, response) {
    if (!canCacheStaticUrl(url)) return;
    try {
        const cache = await caches.open(STATIC_CACHE);
        await cache.put(request, response);
        await trimCache(STATIC_CACHE, MAX_CACHED_STATIC, PRECACHE_URL_SET);
    } catch (_err) {
        // Ignore storage quota/cache write failures so valid network responses still succeed.
    }
}

async function precacheShell() {
    const cache = await caches.open(STATIC_CACHE);
    const fetchPromises = PRECACHE_URLS.map(async function (url) {
        const request = new Request(url, { cache: 'reload', credentials: 'same-origin' });
        const response = await fetch(request);
        if (!response.ok) {
            throw new Error('Failed to precache ' + url + ': HTTP ' + response.status);
        }
        await cache.put(url, response);
    });
    await Promise.all(fetchPromises);

    // Best-effort warm cache without credentials so install never consumes session flash messages.
    try {
        const rootRequest = new Request('/', { cache: 'no-cache', credentials: 'omit' });
        const rootResponse = await fetch(rootRequest);
        if (isCacheableHtmlResponse(rootResponse)) {
            await cachePageResponse(rootRequest, rootResponse);
        }
    } catch (_err) {
        // Ignore warm-cache failures so install succeeds whenever required shell assets cache.
    }
}

async function cleanupOldCaches() {
    const cacheNames = await caches.keys();
    await Promise.all(
        cacheNames
            .filter(function (name) {
                return name.startsWith(CACHE_PREFIX) && name !== STATIC_CACHE && name !== PAGES_CACHE;
            })
            .map(function (name) {
                return caches.delete(name);
            })
    );
}

async function enableNavigationPreload() {
    if (!self.registration || !self.registration.navigationPreload) return;
    try {
        await self.registration.navigationPreload.enable();
    } catch (_err) {
        // Navigation preload may be unavailable in some environments.
    }
}

async function pruneStalePages(rawKeepUrl) {
    let keepHref = null;
    if (typeof rawKeepUrl === 'string' && rawKeepUrl.length > 0) {
        try {
            const parsed = new URL(rawKeepUrl, self.location.origin);
            if (parsed.origin === self.location.origin) {
                parsed.hash = '';
                keepHref = parsed.href;
            }
        } catch (_err) {
            keepHref = null;
        }
    }

    const cache = await caches.open(PAGES_CACHE);
    const keys = await cache.keys();
    await Promise.all(
        keys
            .filter(function (req) {
                if (!keepHref) return true;
                try {
                    const reqUrl = new URL(req.url);
                    reqUrl.hash = '';
                    return reqUrl.href !== keepHref;
                } catch (_err) {
                    return true;
                }
            })
            .map(function (req) {
                return cache.delete(req);
            })
    );
}

async function handleNavigationRequest(event, request, url) {
    try {
        let networkResponse = null;
        if (event.preloadResponse) {
            try {
                networkResponse = await event.preloadResponse;
            } catch (_err) {
                networkResponse = null;
            }
        }
        if (!networkResponse) {
            networkResponse = await fetch(request);
        }

        if (isCacheablePagePath(url.pathname) && isCacheableHtmlResponse(networkResponse)) {
            const copy = networkResponse.clone();
            event.waitUntil(cachePageResponse(request, copy).catch(function () {}));
        }
        return networkResponse;
    } catch (_err) {
        if (isPrefetchRequest(request)) {
            return new Response('', { status: 503, statusText: 'Offline' });
        }

        if (isCacheablePagePath(url.pathname)) {
            const pagesCache = await caches.open(PAGES_CACHE);
            const cachedPage = await pagesCache.match(request);
            if (cachedPage) return cachedPage;
        }

        const staticCache = await caches.open(STATIC_CACHE);
        const offlinePage = await staticCache.match(OFFLINE_URL);
        if (offlinePage) return offlinePage;

        return new Response(FALLBACK_OFFLINE_HTML, {
            status: 503,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
    }
}

async function handleCacheFirst(request, url) {
    const cache = await caches.open(STATIC_CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;

    try {
        const networkResponse = await fetch(request);
        if (isCacheableResponse(networkResponse)) {
            await cacheStaticResponse(request, url, networkResponse.clone());
        }
        return networkResponse;
    } catch (_err) {
        return new Response('', { status: 503, statusText: 'Offline' });
    }
}

async function handleStaleWhileRevalidate(event, request, url) {
    const cache = await caches.open(STATIC_CACHE);
    const cached = await cache.match(request);

    const networkUpdate = fetch(request)
        .then(async function (networkResponse) {
            if (isCacheableResponse(networkResponse)) {
                await cacheStaticResponse(request, url, networkResponse.clone());
            }
            return networkResponse;
        })
        .catch(function () {
            return null;
        });

    if (cached) {
        event.waitUntil(networkUpdate);
        return cached;
    }

    const fresh = await networkUpdate;
    if (fresh) return fresh;
    return new Response('', { status: 503, statusText: 'Offline' });
}

self.addEventListener('install', function (event) {
    event.waitUntil(precacheShell());
});

self.addEventListener('activate', function (event) {
    event.waitUntil(
        (async function () {
            await cleanupOldCaches();
            await enableNavigationPreload();
            await self.clients.claim();
        })()
    );
});

self.addEventListener('message', function (event) {
    if (event.origin && event.origin !== self.location.origin) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;

    if (data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    } else if (data.type === 'PRUNE_STALE_PAGES') {
        event.waitUntil(pruneStalePages(data.keepUrl));
    }
});

self.addEventListener('fetch', function (event) {
    const request = event.request;
    if (request.method !== 'GET') return;
    if (request.headers.has('Range')) return;

    let url;
    try {
        url = new URL(request.url);
    } catch (_err) {
        return;
    }

    if (url.origin !== self.location.origin) return;
    if (url.pathname === '/sw.js' || url.pathname === '/static/sw.js') return;
    if (url.pathname === '/settings/database/download') return;

    if (request.mode === 'navigate') {
        event.respondWith(handleNavigationRequest(event, request, url));
        return;
    }

    if (isCacheFirstAssetPath(url.pathname)) {
        event.respondWith(handleCacheFirst(request, url));
        return;
    }

    if (isStaleWhileRevalidateAssetPath(url.pathname)) {
        event.respondWith(handleStaleWhileRevalidate(event, request, url));
    }
});
