(function () {
    'use strict';

    const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000;
    const installBtn = document.getElementById('pwa-install-btn');
    const offlineBanner = document.getElementById('pwa-offline-banner');
    const offlineMessageEl = document.getElementById('pwa-offline-message');
    const updateToast = document.getElementById('pwa-update-toast');
    const updateReloadBtn = document.getElementById('pwa-update-reload');
    const updateDismissBtn = document.getElementById('pwa-update-dismiss');
    const offlinePage = document.querySelector('[data-pwa-offline-page]');
    const offlineStatusEl = document.getElementById('offline-status');

    const defaultOfflineMessage = offlineMessageEl
        ? offlineMessageEl.textContent
        : 'You are offline. Showing cached data where available.';

    let deferredInstallPrompt = null;
    let waitingWorker = null;
    let userRequestedUpdate = false;
    let isReloading = false;
    let lastUpdateCheck = 0;

    function isStandaloneMode() {
        const standaloneMatch =
            window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
        const minimalUiMatch =
            window.matchMedia && window.matchMedia('(display-mode: minimal-ui)').matches;
        return Boolean(standaloneMatch || minimalUiMatch || window.navigator.standalone === true);
    }

    function prefersReducedMotion() {
        return Boolean(
            window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
        );
    }

    function scheduleFrame(callback) {
        if (typeof window.requestAnimationFrame === 'function') {
            window.requestAnimationFrame(callback);
        } else {
            setTimeout(callback, 0);
        }
    }

    function setOfflineBannerVisible(visible, message) {
        if (!offlineBanner) return;
        const nextText = typeof message === 'string' ? message : defaultOfflineMessage;
        if (!visible) {
            offlineBanner.hidden = true;
            if (offlineMessageEl) {
                offlineMessageEl.textContent = '';
            }
            return;
        }
        // Unhide and clear before writing so screen readers reliably announce live-region updates.
        offlineBanner.hidden = false;
        if (offlineMessageEl) {
            offlineMessageEl.textContent = '';
            scheduleFrame(function () {
                if (!offlineBanner.hidden) {
                    offlineMessageEl.textContent = nextText;
                }
            });
        }
    }

    window.showOfflineNotice = function (message) {
        document.body.classList.add('is-offline');
        setOfflineBannerVisible(true, message || defaultOfflineMessage);
        if (offlineBanner && typeof offlineBanner.scrollIntoView === 'function') {
            offlineBanner.scrollIntoView({
                behavior: prefersReducedMotion() ? 'auto' : 'smooth',
                block: 'nearest',
            });
        }
    };

    function syncConnectivityUI() {
        const offline = navigator.onLine === false;
        document.body.classList.toggle('is-offline', offline);
        setOfflineBannerVisible(offline, defaultOfflineMessage);
    }

    function hideInstallButton() {
        if (installBtn) {
            installBtn.hidden = true;
            installBtn.disabled = false;
        }
    }

    function showUpdateToast(worker) {
        if (!worker || !updateToast) return;
        waitingWorker = worker;
        if (updateReloadBtn) {
            updateReloadBtn.disabled = false;
        }
        updateToast.hidden = false;
    }

    function hideUpdateToast() {
        if (updateToast) {
            updateToast.hidden = true;
        }
    }

    function wireInstallPrompt() {
        if (isStandaloneMode()) {
            hideInstallButton();
        }

        if (window.matchMedia) {
            const onModeChange = function (event) {
                if (event.matches) {
                    deferredInstallPrompt = null;
                    hideInstallButton();
                }
            };
            ['(display-mode: standalone)', '(display-mode: minimal-ui)'].forEach(function (query) {
                const mq = window.matchMedia(query);
                if (mq && typeof mq.addEventListener === 'function') {
                    mq.addEventListener('change', onModeChange);
                }
            });
        }

        window.addEventListener('beforeinstallprompt', function (event) {
            event.preventDefault();
            if (isStandaloneMode()) return;
            deferredInstallPrompt = event;
            if (installBtn) {
                installBtn.hidden = false;
                installBtn.disabled = false;
            }
        });

        if (installBtn) {
            installBtn.addEventListener('click', async function () {
                if (!deferredInstallPrompt) return;
                const promptEvent = deferredInstallPrompt;
                deferredInstallPrompt = null;
                installBtn.disabled = true;
                try {
                    await promptEvent.prompt();
                    await promptEvent.userChoice;
                } catch (_err) {
                    // User dismissed or browser aborted the install prompt.
                } finally {
                    hideInstallButton();
                }
            });
        }

        window.addEventListener('appinstalled', function () {
            deferredInstallPrompt = null;
            hideInstallButton();
        });
    }

    function wireOfflineControls() {
        syncConnectivityUI();

        window.addEventListener('online', function () {
            syncConnectivityUI();
            if (offlinePage) {
                if (offlineStatusEl) {
                    offlineStatusEl.textContent = 'Connection restored — reloading…';
                }
                window.location.reload();
            }
        });

        window.addEventListener('offline', function () {
            syncConnectivityUI();
        });

        if (offlinePage) {
            offlinePage.querySelectorAll('[data-action="reload"]').forEach(function (button) {
                button.addEventListener('click', function () {
                    window.location.reload();
                });
            });
        }

        // Prevent offline POST submissions before base.html's optimistic skeleton listener runs.
        document.addEventListener(
            'submit',
            function (event) {
                const form = event.target;
                if (!form || form.tagName !== 'FORM') return;
                const submitter = event.submitter;
                const rawMethod =
                    (submitter && submitter.getAttribute && submitter.getAttribute('formmethod')) ||
                    form.getAttribute('method') ||
                    'get';
                if (rawMethod.toLowerCase() !== 'post') return;
                if (navigator.onLine !== false) return;

                event.preventDefault();
                event.stopImmediatePropagation();
                window.showOfflineNotice('You are offline. Reconnect to save changes.');
            },
            true
        );
    }

    function wireServiceWorker() {
        if (!('serviceWorker' in navigator)) return;

        let hadController = Boolean(navigator.serviceWorker.controller);

        // Prune stale cached pages immediately (before alerts auto-dismiss or window.load finishes).
        if (document.querySelector('.alert-success') && navigator.serviceWorker.controller) {
            navigator.serviceWorker.controller.postMessage({ type: 'PRUNE_STALE_PAGES' });
        }

        if (updateReloadBtn) {
            updateReloadBtn.addEventListener('click', function () {
                if (!waitingWorker) {
                    hideUpdateToast();
                    return;
                }
                if (waitingWorker.state === 'redundant' || waitingWorker.state === 'activated') {
                    if (!isReloading) {
                        isReloading = true;
                        window.location.reload();
                    }
                    return;
                }
                if (navigator.serviceWorker.controller) {
                    hadController = true;
                }
                userRequestedUpdate = true;
                updateReloadBtn.disabled = true;
                waitingWorker.postMessage({ type: 'SKIP_WAITING' });
            });
        }

        if (updateDismissBtn) {
            updateDismissBtn.addEventListener('click', hideUpdateToast);
        }

        navigator.serviceWorker.addEventListener('controllerchange', function () {
            if (!hadController || !userRequestedUpdate || isReloading) return;
            isReloading = true;
            window.location.reload();
        });

        const register = async function () {
            let registration;
            try {
                registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
            } catch (_err) {
                return;
            }

            lastUpdateCheck = Date.now();

            if (registration.waiting && hadController) {
                showUpdateToast(registration.waiting);
            }

            registration.addEventListener('updatefound', function () {
                const installing = registration.installing;
                if (!installing) return;
                installing.addEventListener('statechange', function () {
                    if (
                        installing.state === 'installed' &&
                        navigator.serviceWorker.controller
                    ) {
                        showUpdateToast(installing);
                    }
                });
            });

            document.addEventListener('visibilitychange', function () {
                if (document.visibilityState !== 'visible') return;
                const now = Date.now();
                if (now - lastUpdateCheck < UPDATE_CHECK_INTERVAL_MS) return;
                lastUpdateCheck = now;
                registration.update().catch(function () {});
            });
        };

        if (document.readyState === 'complete') {
            register();
        } else {
            window.addEventListener('load', register, { once: true });
        }
    }

    wireInstallPrompt();
    wireOfflineControls();
    wireServiceWorker();
})();
