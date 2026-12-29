import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const SW_TEMPLATE = fs.readFileSync(path.join(REPO_ROOT, 'static', 'sw.js'), 'utf8');
const PWA_JS_SOURCE = fs.readFileSync(path.join(REPO_ROOT, 'static', 'pwa.js'), 'utf8');
const ORIGIN = 'https://divitracker.test';

function createMemoryCaches({ failPutFor = () => false } = {}) {
    const stores = new Map();

    function getStore(name) {
        if (!stores.has(name)) {
            stores.set(name, new Map());
        }
        return stores.get(name);
    }

    function keyUrl(request) {
        return typeof request === 'string' ? new URL(request, ORIGIN).href : request.url;
    }

    const caches = {
        async open(name) {
            const store = getStore(name);
            return {
                async put(request, response) {
                    const url = keyUrl(request);
                    if (failPutFor(name, url)) {
                        const err = new Error('QuotaExceededError');
                        err.name = 'QuotaExceededError';
                        throw err;
                    }
                    store.set(url, response);
                },
                async match(request) {
                    const url = keyUrl(request);
                    return store.get(url);
                },
                async delete(request) {
                    const url = keyUrl(request);
                    return store.delete(url);
                },
                async keys() {
                    return Array.from(store.keys(), (url) => ({ url }));
                },
            };
        },
        async keys() {
            return Array.from(stores.keys());
        },
        async delete(name) {
            return stores.delete(name);
        },
    };

    return { caches, stores };
}

function makeResponse(body, { status = 200, type = 'basic', redirected = false, headers = {} } = {}) {
    const normalized = new Headers(headers);
    const res = new Response(body, { status, headers: normalized });
    Object.defineProperty(res, 'type', { value: type, configurable: true });
    Object.defineProperty(res, 'redirected', { value: redirected, configurable: true });
    return res;
}

function createSwHarness({
    version = 'v2.4.0-test',
    precacheUrls = ['/offline', '/manifest.webmanifest', '/static/style.css?v=abc123', '/static/pwa.js?v=abc123', '/static/favicon.svg'],
    fetchImpl,
    failPutFor,
} = {}) {
    const listeners = new Map();
    const { caches, stores } = createMemoryCaches({ failPutFor });
    let skipWaitingCalled = false;
    let clientsClaimCalled = false;
    let preloadEnabled = false;

    const rendered = SW_TEMPLATE
        .replace("'__CACHE_VERSION__'", JSON.stringify(version))
        .replace('/* __PRECACHE_URLS__ */ []', JSON.stringify(precacheUrls));

    const selfObj = {
        location: { origin: ORIGIN },
        registration: {
            navigationPreload: {
                async enable() {
                    preloadEnabled = true;
                },
            },
        },
        addEventListener(type, fn) {
            listeners.set(type, fn);
        },
        skipWaiting() {
            skipWaitingCalled = true;
        },
        clients: {
            async claim() {
                clientsClaimCalled = true;
            },
        },
    };

    class SwRequest extends Request {
        constructor(input, init) {
            super(typeof input === 'string' ? new URL(input, ORIGIN).href : input, init);
        }
    }

    const context = {
        self: selfObj,
        caches,
        URL,
        Set,
        Headers,
        Request: SwRequest,
        Response,
        fetch: fetchImpl || (async () => makeResponse('ok', { headers: { 'Content-Type': 'text/plain' } })),
    };

    vm.runInNewContext(rendered, context, { filename: 'sw.js' });

    async function dispatchFetch(request, { preloadResponse = null } = {}) {
        const waitPromises = [];
        let responsePromise = null;
        const event = {
            request,
            preloadResponse,
            waitUntil(p) {
                waitPromises.push(Promise.resolve(p));
            },
            respondWith(p) {
                responsePromise = Promise.resolve(p);
            },
        };
        listeners.get('fetch')(event);
        const response = responsePromise ? await responsePromise : undefined;
        await Promise.allSettled(waitPromises);
        return { intercepted: responsePromise !== null, response };
    }

    async function dispatchLifecycle(name) {
        const waitPromises = [];
        listeners.get(name)({
            waitUntil(p) {
                waitPromises.push(Promise.resolve(p));
            },
        });
        await Promise.all(waitPromises);
    }

    async function dispatchMessage(data, origin = ORIGIN) {
        const waitPromises = [];
        listeners.get('message')({
            data,
            origin,
            waitUntil(p) {
                waitPromises.push(Promise.resolve(p));
            },
        });
        await Promise.all(waitPromises);
    }

    return {
        stores,
        staticCacheName: `divitracker-static-${version}`,
        pagesCacheName: `divitracker-pages-${version}`,
        dispatchFetch,
        dispatchLifecycle,
        dispatchMessage,
        wasSkipWaitingCalled: () => skipWaitingCalled,
        wasClientsClaimCalled: () => clientsClaimCalled,
        wasPreloadEnabled: () => preloadEnabled,
    };
}

test('sw.js handles cache.put QuotaExceededError without returning 503', async () => {
    const sw = createSwHarness({
        failPutFor: () => true,
        fetchImpl: async (req) => {
            const url = typeof req === 'string' ? req : req.url;
            if (url.endsWith('.woff')) {
                return makeResponse('font-bytes', { headers: { 'Content-Type': 'font/woff' } });
            }
            return makeResponse('css-bytes', { headers: { 'Content-Type': 'text/css' } });
        },
    });

    const fontRes = await sw.dispatchFetch(new Request(`${ORIGIN}/static/fonts/Freexima.woff`));
    assert.equal(fontRes.intercepted, true);
    assert.equal(fontRes.response.status, 200);
    assert.equal(await fontRes.response.text(), 'font-bytes');

    const cssRes = await sw.dispatchFetch(new Request(`${ORIGIN}/static/style.css?v=abc123`));
    assert.equal(cssRes.intercepted, true);
    assert.equal(cssRes.response.status, 200);
    assert.equal(await cssRes.response.text(), 'css-bytes');
});

test('sw.js bypasses POST, cross-origin, Range, /sw.js, /static/sw.js, and DB download', async () => {
    const sw = createSwHarness();
    const cases = [
        new Request(`${ORIGIN}/investments/new`, { method: 'POST' }),
        new Request('https://cdn.jsdelivr.net/npm/chart.js@4.6.2/dist/chart.umd.min.js'),
        new Request(`${ORIGIN}/static/style.css`, { headers: { Range: 'bytes=0-10' } }),
        new Request(`${ORIGIN}/sw.js`),
        new Request(`${ORIGIN}/static/sw.js`),
        new Request(`${ORIGIN}/settings/database/download`),
    ];
    for (const req of cases) {
        const result = await sw.dispatchFetch(req);
        assert.equal(result.intercepted, false, `Expected bypass for ${req.method} ${req.url}`);
    }
});

test('sw.js skips caching no-store HTML and ignores unrecognized static query strings', async () => {
    const sw = createSwHarness({
        fetchImpl: async (req) => {
            const url = new URL(typeof req === 'string' ? req : req.url);
            if (url.pathname === '/') {
                return makeResponse('<html>Flash</html>', {
                    headers: {
                        'Content-Type': 'text/html; charset=utf-8',
                        'Cache-Control': 'private, no-store',
                    },
                });
            }
            return makeResponse('<svg/>', { headers: { 'Content-Type': 'image/svg+xml' } });
        },
    });

    const navReq = new Request(`${ORIGIN}/`);
    Object.defineProperty(navReq, 'mode', { value: 'navigate' });
    await sw.dispatchFetch(navReq);
    assert.equal(sw.stores.get(sw.pagesCacheName)?.size ?? 0, 0);

    const weirdStatic = new Request(`${ORIGIN}/static/favicon.svg?bust=999`);
    const staticRes = await sw.dispatchFetch(weirdStatic);
    assert.equal(staticRes.response.status, 200);
    assert.equal(sw.stores.get(sw.staticCacheName)?.has(`${ORIGIN}/static/favicon.svg?bust=999`) ?? false, false);
});

test('sw.js protects root dashboard during PAGES_CACHE LRU eviction', async () => {
    let counter = 0;
    const sw = createSwHarness({
        fetchImpl: async (req) => {
            counter += 1;
            const url = new URL(typeof req === 'string' ? req : req.url);
            return makeResponse(`<html>${url.pathname}-${counter}</html>`, {
                headers: { 'Content-Type': 'text/html; charset=utf-8' },
            });
        },
    });

    const rootReq = new Request(`${ORIGIN}/`);
    Object.defineProperty(rootReq, 'mode', { value: 'navigate' });
    await sw.dispatchFetch(rootReq);

    for (let i = 1; i <= 30; i += 1) {
        const req = new Request(`${ORIGIN}/investments/${i}`);
        Object.defineProperty(req, 'mode', { value: 'navigate' });
        await sw.dispatchFetch(req);
    }

    const pageStore = sw.stores.get(sw.pagesCacheName);
    assert.equal(pageStore.size, 25);
    assert.equal(pageStore.has(`${ORIGIN}/`), true);
    assert.equal(pageStore.has(`${ORIGIN}/investments/1`), false);
    assert.equal(pageStore.has(`${ORIGIN}/investments/30`), true);
});

test('sw.js validates message origin and supports SKIP_WAITING and PRUNE_STALE_PAGES', async () => {
    const sw = createSwHarness({
        fetchImpl: async () =>
            makeResponse('<html>cached</html>', {
                headers: { 'Content-Type': 'text/html; charset=utf-8' },
            }),
    });

    const req = new Request(`${ORIGIN}/investments/1`);
    Object.defineProperty(req, 'mode', { value: 'navigate' });
    await sw.dispatchFetch(req);
    assert.equal(sw.stores.get(sw.pagesCacheName).size, 1);

    await sw.dispatchMessage({ type: 'SKIP_WAITING' }, 'https://evil.example');
    assert.equal(sw.wasSkipWaitingCalled(), false);
    await sw.dispatchMessage({ type: 'PRUNE_STALE_PAGES' }, 'https://evil.example');
    assert.equal(sw.stores.get(sw.pagesCacheName).size, 1);

    await sw.dispatchMessage({ type: 'PRUNE_STALE_PAGES' }, ORIGIN);
    assert.equal(sw.stores.get(sw.pagesCacheName).size, 0);

    await sw.dispatchMessage({ type: 'SKIP_WAITING' }, ORIGIN);
    assert.equal(sw.wasSkipWaitingCalled(), true);
});

test('sw.js serves 503 empty body for offline prefetch and /offline for uncached navigation', async () => {
    let online = true;
    const sw = createSwHarness({
        fetchImpl: async (req) => {
            if (!online) throw new Error('Network offline');
            const url = new URL(typeof req === 'string' ? req : req.url);
            if (url.pathname === '/offline') {
                return makeResponse('<html>Offline Page</html>', {
                    headers: { 'Content-Type': 'text/html; charset=utf-8' },
                });
            }
            return makeResponse('<html>ok</html>', {
                headers: { 'Content-Type': 'text/html; charset=utf-8' },
            });
        },
    });

    await sw.dispatchLifecycle('install');
    await sw.dispatchLifecycle('activate');
    assert.equal(sw.wasPreloadEnabled(), true);
    assert.equal(sw.wasClientsClaimCalled(), true);

    online = false;
    const prefetchReq = new Request(`${ORIGIN}/reports/yield-breakdown`, {
        headers: { 'Sec-Purpose': 'prefetch' },
    });
    Object.defineProperty(prefetchReq, 'mode', { value: 'navigate' });
    const prefetchRes = await sw.dispatchFetch(prefetchReq);
    assert.equal(prefetchRes.response.status, 503);
    assert.equal(await prefetchRes.response.text(), '');

    const formReq = new Request(`${ORIGIN}/investments/new`);
    Object.defineProperty(formReq, 'mode', { value: 'navigate' });
    const formRes = await sw.dispatchFetch(formReq);
    assert.equal(formRes.response.status, 200);
    assert.equal(await formRes.response.text(), '<html>Offline Page</html>');
});

function createPwaJsHarness({
    onLine = true,
    hasAlertSuccess = false,
    controller = null,
    waitingWorker = null,
    displayMode = 'browser',
    reducedMotion = false,
} = {}) {
    const windowListeners = new Map();
    const docListeners = new Map();
    const swListeners = new Map();
    const postedMessages = [];
    let reloadCount = 0;
    let lastScrollOptions = null;

    function makeElement(id, initialText = '') {
        const listeners = new Map();
        return {
            id,
            hidden: id !== 'offline-status',
            disabled: false,
            textContent: initialText,
            addEventListener(type, fn) {
                if (!listeners.has(type)) listeners.set(type, []);
                listeners.get(type).push(fn);
            },
            click() {
                for (const fn of listeners.get('click') || []) fn({ target: this });
            },
            scrollIntoView(opts) {
                lastScrollOptions = opts;
            },
            querySelectorAll() {
                return [];
            },
        };
    }

    const elements = {
        'pwa-install-btn': makeElement('pwa-install-btn'),
        'pwa-offline-banner': makeElement('pwa-offline-banner'),
        'pwa-offline-message': makeElement('pwa-offline-message', 'You are offline.'),
        'pwa-update-toast': makeElement('pwa-update-toast'),
        'pwa-update-reload': makeElement('pwa-update-reload'),
        'pwa-update-dismiss': makeElement('pwa-update-dismiss'),
        'offline-status': makeElement('offline-status', 'Offline'),
    };
    const classSet = new Set();

    const activeController = controller
        ? {
              postMessage(msg) {
                  postedMessages.push(msg);
              },
          }
        : null;

    const navigator = {
        onLine,
        standalone: false,
        serviceWorker: {
            controller: activeController,
            addEventListener(type, fn) {
                swListeners.set(type, fn);
            },
            async register() {
                return {
                    waiting: waitingWorker,
                    addEventListener() {},
                    async update() {},
                };
            },
        },
    };

    const document = {
        readyState: 'interactive',
        body: {
            classList: {
                toggle(name, force) {
                    if (force) classSet.add(name);
                    else classSet.delete(name);
                },
                add(name) {
                    classSet.add(name);
                },
            },
        },
        getElementById(id) {
            return elements[id] || null;
        },
        querySelector(selector) {
            if (selector === '.alert-success' && hasAlertSuccess) return {};
            return null;
        },
        addEventListener(type, fn, capture) {
            docListeners.set(`${type}:${Boolean(capture)}`, fn);
        },
    };

    const windowObj = {
        navigator,
        location: {
            href: `${ORIGIN}/`,
            reload() {
                reloadCount += 1;
            },
        },
        requestAnimationFrame(cb) {
            cb();
        },
        matchMedia(query) {
            const matches =
                (query === '(prefers-reduced-motion: reduce)' && reducedMotion) ||
                (query === '(display-mode: standalone)' && displayMode === 'standalone') ||
                (query === '(display-mode: minimal-ui)' && displayMode === 'minimal-ui');
            return { matches, addEventListener() {} };
        },
        addEventListener(type, fn) {
            windowListeners.set(type, fn);
        },
    };

    vm.runInNewContext(PWA_JS_SOURCE, {
        window: windowObj,
        document,
        navigator,
        setTimeout,
        Date,
        Boolean,
    });

    return {
        elements,
        windowListeners,
        docListeners,
        swListeners,
        postedMessages,
        classSet,
        getReloadCount: () => reloadCount,
        getLastScrollOptions: () => lastScrollOptions,
    };
}

test('pwa.js prunes stale pages synchronously on .alert-success before window.load', () => {
    const app = createPwaJsHarness({ hasAlertSuccess: true, controller: true });
    assert.deepEqual(JSON.parse(JSON.stringify(app.postedMessages)), [{ type: 'PRUNE_STALE_PAGES' }]);
});

test('pwa.js does not reload on initial controllerchange without user opt-in', () => {
    const app = createPwaJsHarness({ controller: false });
    app.swListeners.get('controllerchange')();
    assert.equal(app.getReloadCount(), 0);
});

test('pwa.js reloads directly when waiting worker is already redundant', async () => {
    const redundantWorker = { state: 'redundant', postMessage() {} };
    const app = createPwaJsHarness({ controller: true, waitingWorker: redundantWorker });
    await app.windowListeners.get('load')();
    await new Promise((r) => setTimeout(r, 0));

    assert.equal(app.elements['pwa-update-toast'].hidden, false);
    assert.equal(app.elements['pwa-update-reload'].disabled, false);
    app.elements['pwa-update-reload'].click();
    assert.equal(app.getReloadCount(), 1);
});

test('pwa.js offline POST guard blocks submit and honors prefers-reduced-motion', () => {
    const app = createPwaJsHarness({ onLine: false, reducedMotion: true });
    let prevented = false;
    let stopped = false;
    app.docListeners.get('submit:true')({
        target: {
            tagName: 'FORM',
            getAttribute(name) {
                return name === 'method' ? 'post' : null;
            },
        },
        submitter: null,
        preventDefault() {
            prevented = true;
        },
        stopImmediatePropagation() {
            stopped = true;
        },
    });
    assert.equal(prevented, true);
    assert.equal(stopped, true);
    assert.equal(app.elements['pwa-offline-banner'].hidden, false);
    assert.equal(app.elements['pwa-offline-message'].textContent, 'You are offline. Reconnect to save changes.');
    assert.deepEqual({ ...app.getLastScrollOptions() }, { behavior: 'auto', block: 'nearest' });
});

test('pwa.js hides install prompt when running in minimal-ui display mode', () => {
    const app = createPwaJsHarness({ displayMode: 'minimal-ui' });
    app.windowListeners.get('beforeinstallprompt')({
        preventDefault() {},
        async prompt() {},
        userChoice: Promise.resolve({ outcome: 'dismissed' }),
    });
    assert.equal(app.elements['pwa-install-btn'].hidden, true);
});
