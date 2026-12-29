"""Progressive Web App (PWA) manifest, asset versioning, and service worker rendering."""

import hashlib
import json
import re
from pathlib import Path
from typing import Any

PWA_THEME_COLOR = "#09251C"
PWA_BACKGROUND_COLOR = "#09251C"
CACHE_VERSION_PLACEHOLDER = "'__CACHE_VERSION__'"
PRECACHE_URLS_PLACEHOLDER = "/* __PRECACHE_URLS__ */ []"

_ASSET_VERSION_FILES: tuple[str, ...] = ("style.css", "pwa.js")
_CACHE_VERSION_STATIC_FILES: tuple[str, ...] = (
    "sw.js",
    "style.css",
    "pwa.js",
    "favicon.svg",
    "icons/icon-192.png",
    "icons/icon-512.png",
    "icons/icon-maskable-192.png",
    "icons/icon-maskable-512.png",
    "icons/apple-touch-icon.png",
    "icons/shortcut-add-investment.png",
    "icons/shortcut-add-dividend.png",
    "icons/shortcut-graph.png",
    "icons/shortcut-settings.png",
)
_CACHE_VERSION_TEMPLATE_FILES: tuple[str, ...] = ("base.html", "offline.html")


def _shortcut_icon(filename: str) -> list[dict[str, str]]:
    """Build a manifest icon list entry for a 192x192 PNG shortcut icon."""
    return [
        {
            "src": f"/static/icons/{filename}",
            "sizes": "192x192",
            "type": "image/png",
        }
    ]


def build_web_manifest() -> dict[str, Any]:
    """
    Build the W3C Web App Manifest payload for DiviTracker.

    Returns:
        Dictionary representing the complete web app manifest.
    """
    return {
        "id": "/",
        "name": "DiviTracker — Dividend Income Tracker",
        "short_name": "DiviTracker",
        "description": (
            "Track and manage your dividend income, portfolio holdings, and annualized yields."
        ),
        "lang": "en",
        "dir": "ltr",
        "start_url": "/",
        "scope": "/",
        "display": "standalone",
        "display_override": ["standalone", "minimal-ui"],
        "orientation": "any",
        "background_color": PWA_BACKGROUND_COLOR,
        "theme_color": PWA_THEME_COLOR,
        "categories": ["finance", "productivity"],
        "icons": [
            {
                "src": "/static/icons/icon-192.png",
                "sizes": "192x192",
                "type": "image/png",
                "purpose": "any",
            },
            {
                "src": "/static/icons/icon-512.png",
                "sizes": "512x512",
                "type": "image/png",
                "purpose": "any",
            },
            {
                "src": "/static/favicon.svg",
                "sizes": "any",
                "type": "image/svg+xml",
                "purpose": "any",
            },
            {
                "src": "/static/icons/icon-maskable-192.png",
                "sizes": "192x192",
                "type": "image/png",
                "purpose": "maskable",
            },
            {
                "src": "/static/icons/icon-maskable-512.png",
                "sizes": "512x512",
                "type": "image/png",
                "purpose": "maskable",
            },
        ],
        "shortcuts": [
            {
                "name": "Add Investment",
                "short_name": "Add Holding",
                "description": "Create a new holding or top up an existing position",
                "url": "/investments/new",
                "icons": _shortcut_icon("shortcut-add-investment.png"),
            },
            {
                "name": "Record Dividend",
                "short_name": "Add Dividend",
                "description": "Log a dividend payout for one of your holdings",
                "url": "/dividends/new",
                "icons": _shortcut_icon("shortcut-add-dividend.png"),
            },
            {
                "name": "Dividend Graph",
                "short_name": "Graph",
                "description": "Visualize dividend income over time",
                "url": "/reports/dividends-chart",
                "icons": _shortcut_icon("shortcut-graph.png"),
            },
            {
                "name": "Admin Settings",
                "short_name": "Settings",
                "description": "Manage currency, formatting, layout, and database backups",
                "url": "/settings/",
                "icons": _shortcut_icon("shortcut-settings.png"),
            },
        ],
        "screenshots": [
            {
                "src": "/static/pwa/screenshot-wide.png",
                "sizes": "1280x720",
                "type": "image/png",
                "form_factor": "wide",
                "label": "DiviTracker desktop dividend dashboard",
            },
            {
                "src": "/static/pwa/screenshot-narrow.png",
                "sizes": "390x780",
                "type": "image/png",
                "form_factor": "narrow",
                "label": "DiviTracker mobile dividend dashboard",
            },
        ],
    }


def _hash_files(files: list[tuple[str, Path]], extra_bytes: bytes = b"") -> str | None:
    """Compute a deterministic SHA-256 hex digest over existing labeled files."""
    hasher = hashlib.sha256()
    hashed_any = False
    for label, file_path in files:
        if file_path.is_file():
            hasher.update(label.encode("utf-8"))
            hasher.update(b"\0")
            hasher.update(file_path.read_bytes())
            hasher.update(b"\0")
            hashed_any = True
    if not hashed_any:
        return None
    if extra_bytes:
        hasher.update(b"manifest\0")
        hasher.update(extra_bytes)
        hasher.update(b"\0")
    return hasher.hexdigest()


def compute_static_asset_version(static_folder: Path) -> str:
    """
    Compute a deterministic cache-busting version for core static assets.

    Args:
        static_folder: Path to the Flask static directory.

    Returns:
        12-character hex digest or 'dev' if assets are missing.
    """
    files = [(name, static_folder / name) for name in _ASSET_VERSION_FILES]
    digest = _hash_files(files)
    return digest[:12] if digest else "dev"


def compute_pwa_cache_version(
    static_folder: Path,
    template_folder: Path,
    app_version: str,
) -> str:
    """
    Compute a deterministic service worker cache version across workers.

    Includes core shell files, base/offline templates, fonts, screenshots,
    shortcut icons, and serialized manifest metadata.

    Args:
        static_folder: Path to the Flask static directory.
        template_folder: Path to the Flask templates directory.
        app_version: Application version string (e.g. 'v2.4.0' or 'dev').

    Returns:
        Sanitized version string suffixed with a short SHA-256 content digest.
    """
    safe_version = re.sub(r"[^a-zA-Z0-9._-]+", "-", app_version).strip("-") or "dev"
    fonts_dir = static_folder / "fonts"
    pwa_dir = static_folder / "pwa"
    font_files = (
        sorted(p for p in fonts_dir.iterdir() if p.is_file() and p.suffix in {".woff", ".woff2"})
        if fonts_dir.is_dir()
        else []
    )
    screenshot_files = (
        sorted(p for p in pwa_dir.iterdir() if p.is_file() and p.suffix == ".png")
        if pwa_dir.is_dir()
        else []
    )

    files = [
        *((f"static/{name}", static_folder / name) for name in _CACHE_VERSION_STATIC_FILES),
        *((f"static/fonts/{p.name}", p) for p in font_files),
        *((f"static/pwa/{p.name}", p) for p in screenshot_files),
        *((f"templates/{name}", template_folder / name) for name in _CACHE_VERSION_TEMPLATE_FILES),
    ]
    manifest_bytes = json.dumps(build_web_manifest(), sort_keys=True).encode("utf-8")
    digest = _hash_files(files, extra_bytes=manifest_bytes)
    if digest is None:
        return safe_version
    return f"{safe_version}-{digest[:10]}"


def get_precache_urls(static_asset_version: str) -> list[str]:
    """
    Return the exact list of same-origin URLs precached by the service worker.

    Args:
        static_asset_version: Cache-busting query value matching base.html references.

    Returns:
        List of URL paths (with matching query strings for versioned assets).
    """
    return [
        "/offline",
        "/manifest.webmanifest",
        f"/static/style.css?v={static_asset_version}",
        f"/static/pwa.js?v={static_asset_version}",
        "/static/favicon.svg",
        "/static/icons/icon-192.png",
        "/static/icons/icon-512.png",
        "/static/icons/icon-maskable-192.png",
        "/static/icons/icon-maskable-512.png",
        "/static/icons/apple-touch-icon.png",
        "/static/fonts/Freexima.woff",
        "/static/fonts/Freexima-Bold.woff",
    ]


def render_service_worker(
    static_folder: Path,
    cache_version: str,
    precache_urls: list[str],
) -> str:
    """
    Render static/sw.js with deterministic cache version and precache URL list.

    Args:
        static_folder: Path to the Flask static directory.
        cache_version: Deterministic service worker cache version.
        precache_urls: Exact URLs to precache on service worker install.

    Returns:
        Rendered JavaScript source for /sw.js.

    Raises:
        RuntimeError: If required placeholder tokens are missing from sw.js.
    """
    sw_path = static_folder / "sw.js"
    source = sw_path.read_text(encoding="utf-8")

    if CACHE_VERSION_PLACEHOLDER not in source:
        raise RuntimeError(
            f"Service worker template missing placeholder {CACHE_VERSION_PLACEHOLDER}"
        )
    if PRECACHE_URLS_PLACEHOLDER not in source:
        raise RuntimeError(
            f"Service worker template missing placeholder {PRECACHE_URLS_PLACEHOLDER}"
        )

    rendered = source.replace(CACHE_VERSION_PLACEHOLDER, json.dumps(cache_version), 1)
    rendered = rendered.replace(PRECACHE_URLS_PLACEHOLDER, json.dumps(precache_urls), 1)
    return rendered
