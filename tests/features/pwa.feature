@user @routes @pwa
Feature: Progressive Web App Support
    As a user
    I want DiviTracker to behave like an installable Progressive Web App
    So that I can install it on my device and access cached views offline

    Background:
        Given the application is configured for testing

    Scenario: Web app manifest serves complete installability metadata
        When I request "/manifest.webmanifest"
        Then the response status code should be 200
        And the response content type should contain "application/manifest+json"
        And the response header "Cache-Control" should contain "no-cache"
        And the manifest should contain required PWA metadata fields
        And the manifest icons should separate "any" and "maskable" purposes
        And all manifest icons and screenshots should resolve with valid PNG dimensions
        And maskable icons and apple touch icon should be opaque

    Scenario: Web app manifest shortcuts point to valid routes
        When I request "/manifest.webmanifest"
        Then the response status code should be 200
        And all manifest shortcut URLs and distinct 192x192 PNG icons should return status 200

    Scenario: Unrendered service worker template under static path is blocked
        When I request "/static/sw.js"
        Then the response status code should be 404

    Scenario: Flash-bearing HTML responses bypass caching while clean pages remain cacheable
        When I submit a new investment and follow the redirect to the dashboard
        Then the response status code should be 200
        And the response header "Cache-Control" should contain "private"
        And the response header "Cache-Control" should contain "no-store"
        When I request "/"
        Then the response status code should be 200
        And the response header "Cache-Control" should not contain "no-store"

    Scenario: Service worker is served cleanly with root scope and deterministic content
        When I request "/sw.js" twice
        Then both service worker responses should return status 200
        And the response content type should contain "application/javascript"
        And the response header "Cache-Control" should contain "no-cache"
        And the response header "Cache-Control" should contain "no-store"
        And the response header "Service-Worker-Allowed" should contain "/"
        And both service worker responses should be identical
        And the service worker should contain no unreplaced placeholders
        And all precached service worker URLs should return status 200

    Scenario: Offline fallback page renders accessible markup
        When I request "/offline"
        Then the response status code should be 200
        And the response body should contain 'data-pwa-offline-page'
        And the response body should contain 'data-action="reload"'
        And the response body should not contain 'onclick='
        And the response body should contain 'href="/"'

    Scenario: Application shell wires PWA metadata, UI controls, and versioned assets
        When I request "/"
        Then the response status code should be 200
        And the response body should contain '<link rel="manifest" href="/manifest.webmanifest">'
        And the response body should contain 'rel="apple-touch-icon"'
        And the response body should contain 'name="theme-color" content="#09251C"'
        And the response body should contain 'name="mobile-web-app-capable" content="yes"'
        And the response body should contain 'name="apple-mobile-web-app-capable" content="yes"'
        And the response body should contain 'id="pwa-install-btn"'
        And the response body should contain 'id="pwa-offline-banner"'
        And the response body should contain 'id="pwa-update-toast"'
        And the response body should contain 'href_matches": "/offline"'
        And the response body should contain 'href_matches": "/sw.js"'
        And the response body should contain 'href_matches": "/manifest.webmanifest"'
        And the versioned style and pwa script URLs should match the service worker precache list

    Scenario: PWA endpoints include default security headers
        When I request "/manifest.webmanifest"
        Then the response status code should be 200
        And the response should include default PWA security headers
        When I request "/sw.js"
        Then the response status code should be 200
        And the response should include default PWA security headers
        When I request "/offline"
        Then the response status code should be 200
        And the response should include default PWA security headers

    Scenario: Asset and cache versioning helpers are deterministic and handle missing files
        When I compute PWA asset and cache versions for the project and an empty directory
        Then project versions should be deterministic across calls
        And empty directory versions should fall back cleanly to the base version

    Scenario: Rendering a service worker without required placeholders raises an error
        When I render a service worker missing the cache version placeholder
        Then a RuntimeError should be raised mentioning "__CACHE_VERSION__"
        When I render a service worker missing the precache URLs placeholder
        Then a RuntimeError should be raised mentioning "__PRECACHE_URLS__"
