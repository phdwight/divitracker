"""Step definitions for Progressive Web App (PWA) feature."""

import json
import re
import struct
from pathlib import Path

import pytest
from pytest_bdd import given, parsers, scenarios, then, when

from app.pwa import (
    CACHE_VERSION_PLACEHOLDER,
    PRECACHE_URLS_PLACEHOLDER,
    compute_pwa_cache_version,
    compute_static_asset_version,
    render_service_worker,
)

scenarios("../features/pwa.feature")


@pytest.fixture
def pwa_context():
    """Shared state across PWA BDD steps."""
    return {}


@given("the application is configured for testing", target_fixture="app_context")
def app_configured(app):
    """Set up application context for testing."""
    with app.app_context():
        yield app


@when(parsers.parse('I request "{url}"'), target_fixture="response")
def request_url(client, url):
    """Perform a GET request against the test client."""
    return client.get(url)


@when(parsers.parse('I request "{url}" twice'), target_fixture="response")
def request_url_twice(client, url, pwa_context):
    """Perform two sequential GET requests and save both responses."""
    first = client.get(url)
    second = client.get(url)
    pwa_context["first_response"] = first
    pwa_context["second_response"] = second
    return second


@when(
    "I compute PWA asset and cache versions for the project and an empty directory",
    target_fixture="pwa_context",
)
def compute_versions(app_context, tmp_path, pwa_context):
    """Compute versions for real project folders and an empty temp folder."""
    static_dir = Path(app_context.static_folder)
    template_dir = Path(app_context.template_folder)
    empty_dir = tmp_path / "empty"
    empty_dir.mkdir()

    pwa_context["asset_v1"] = compute_static_asset_version(static_dir)
    pwa_context["asset_v2"] = compute_static_asset_version(static_dir)
    pwa_context["cache_v1"] = compute_pwa_cache_version(static_dir, template_dir, "v2.4.0")
    pwa_context["cache_v2"] = compute_pwa_cache_version(static_dir, template_dir, "v2.4.0")
    pwa_context["empty_asset_v"] = compute_static_asset_version(empty_dir)
    pwa_context["empty_cache_v"] = compute_pwa_cache_version(empty_dir, empty_dir, "v2.4.0")
    return pwa_context


@when(
    "I render a service worker missing the cache version placeholder",
    target_fixture="pwa_context",
)
def render_missing_cache_placeholder(tmp_path, pwa_context):
    """Attempt rendering a service worker lacking __CACHE_VERSION__."""
    (tmp_path / "sw.js").write_text(
        f"const URLS = {PRECACHE_URLS_PLACEHOLDER};\n", encoding="utf-8"
    )
    try:
        render_service_worker(tmp_path, "v1", [])
        pwa_context["error"] = None
    except RuntimeError as exc:
        pwa_context["error"] = exc
    return pwa_context


@when(
    "I render a service worker missing the precache URLs placeholder",
    target_fixture="pwa_context",
)
def render_missing_precache_placeholder(tmp_path, pwa_context):
    """Attempt rendering a service worker lacking __PRECACHE_URLS__."""
    (tmp_path / "sw.js").write_text(
        f"const VERSION = {CACHE_VERSION_PLACEHOLDER};\n", encoding="utf-8"
    )
    try:
        render_service_worker(tmp_path, "v1", [])
        pwa_context["error"] = None
    except RuntimeError as exc:
        pwa_context["error"] = exc
    return pwa_context


@then(parsers.parse("the response status code should be {code:d}"))
def check_status_code(response, code):
    """Assert HTTP status code."""
    assert response.status_code == code


@then(parsers.parse('the response content type should contain "{expected}"'))
def check_content_type(response, expected):
    """Assert Content-Type contains the expected MIME type."""
    assert expected in response.content_type


@then(parsers.parse('the response header "{header}" should contain "{expected}"'))
def check_header_contains(response, header, expected):
    """Assert response header contains expected substring."""
    assert expected in response.headers.get(header, "")


@then(parsers.parse("the response body should contain '{snippet}'"))
def check_body_contains(response, snippet):
    """Assert literal text is present in the decoded response body."""
    assert snippet in response.get_data(as_text=True)


@then(parsers.parse("the response body should not contain '{snippet}'"))
def check_body_absent(response, snippet):
    """Assert literal text is absent from the decoded response body."""
    assert snippet not in response.get_data(as_text=True)


@then("the manifest should contain required PWA metadata fields")
def check_manifest_fields(response):
    """Assert required W3C Web App Manifest fields exist with valid values."""
    data = json.loads(response.get_data(as_text=True))
    expected_keys = {
        "id",
        "name",
        "short_name",
        "description",
        "lang",
        "dir",
        "start_url",
        "scope",
        "display",
        "display_override",
        "orientation",
        "background_color",
        "theme_color",
        "categories",
        "icons",
        "shortcuts",
        "screenshots",
    }
    assert expected_keys.issubset(data.keys())
    assert data["id"] == "/"
    assert data["start_url"] == "/"
    assert data["scope"] == "/"
    assert data["display"] == "standalone"
    assert data["background_color"] == "#09251C"
    assert data["theme_color"] == "#09251C"
    assert len(data["short_name"]) <= 12
    assert len(data["shortcuts"]) >= 1
    assert len(data["screenshots"]) >= 2


@then('the manifest icons should separate "any" and "maskable" purposes')
def check_icon_purposes(response):
    """Assert icons never combine 'any maskable' and include 192/512 PNGs for both."""
    data = json.loads(response.get_data(as_text=True))
    icons = data["icons"]

    for icon in icons:
        assert icon["purpose"] in {"any", "maskable"}

    any_png_sizes = {
        icon["sizes"] for icon in icons if icon["purpose"] == "any" and icon["type"] == "image/png"
    }
    maskable_png_sizes = {
        icon["sizes"]
        for icon in icons
        if icon["purpose"] == "maskable" and icon["type"] == "image/png"
    }
    assert {"192x192", "512x512"}.issubset(any_png_sizes)
    assert {"192x192", "512x512"}.issubset(maskable_png_sizes)


def _parse_png_metadata(data: bytes) -> tuple[int, int, int, bool]:
    """Parse PNG signature, IHDR width/height/color_type, and tRNS chunk presence."""
    assert data[:8] == b"\x89PNG\r\n\x1a\n", "Invalid PNG signature"
    length, chunk_type = struct.unpack(">I4s", data[8:16])
    assert chunk_type == b"IHDR" and length == 13, "Missing or invalid PNG IHDR chunk"
    width, height, _bit_depth, color_type = struct.unpack(">IIBB", data[16:26])

    has_trns = False
    offset = 8
    while offset + 8 <= len(data):
        c_len, c_type = struct.unpack(">I4s", data[offset : offset + 8])
        if c_type == b"tRNS":
            has_trns = True
            break
        if c_type == b"IEND":
            break
        offset += 12 + c_len
    return width, height, color_type, has_trns


@then("all manifest icons and screenshots should resolve with valid PNG dimensions")
def check_manifest_assets(client, response):
    """Verify every icon and screenshot resolves 200 with exact declared dimensions."""
    data = json.loads(response.get_data(as_text=True))

    for asset in [*data["icons"], *data["screenshots"]]:
        res = client.get(asset["src"])
        assert res.status_code == 200, f"{asset['src']} returned {res.status_code}"
        assert asset["type"] in res.content_type
        if asset["type"] == "image/png":
            w, h = (int(part) for part in asset["sizes"].split("x"))
            png_w, png_h, _color_type, _has_trns = _parse_png_metadata(res.data)
            assert (png_w, png_h) == (
                w,
                h,
            ), f"{asset['src']}: expected {(w, h)}, got {(png_w, png_h)}"


@then("maskable icons and apple touch icon should be opaque")
def check_opaque_icons(client, response):
    """Verify maskable icons and apple-touch-icon use opaque RGB without alpha or tRNS."""
    data = json.loads(response.get_data(as_text=True))
    opaque_urls = [icon["src"] for icon in data["icons"] if icon["purpose"] == "maskable"]
    opaque_urls.append("/static/icons/apple-touch-icon.png")

    for url in opaque_urls:
        res = client.get(url)
        assert res.status_code == 200, f"{url} returned {res.status_code}"
        _png_w, _png_h, color_type, has_trns = _parse_png_metadata(res.data)
        assert color_type == 2, f"{url}: expected PNG color type 2 (RGB), got {color_type}"
        assert not has_trns, f"{url}: unexpected tRNS transparency chunk"


@when(
    "I submit a new investment and follow the redirect to the dashboard",
    target_fixture="response",
)
def submit_investment_follow_redirect(client):
    """Submit a valid investment to trigger a flashed message on the redirected dashboard."""
    return client.post(
        "/investments/new",
        data={"name": "Flash Guard Corp", "ticker": "FLSH", "amount": "1000"},
        follow_redirects=True,
    )


@then(parsers.parse('the response header "{header}" should not contain "{unexpected}"'))
def check_header_not_contains(response, header, unexpected):
    """Assert response header does not contain the specified substring."""
    assert unexpected not in response.headers.get(header, "")


@then("all manifest shortcut URLs and distinct 192x192 PNG icons should return status 200")
def check_manifest_shortcuts(client, response):
    """Verify every manifest shortcut URL and distinct 192x192 PNG icon resolves successfully."""
    data = json.loads(response.get_data(as_text=True))
    seen_icon_urls: set[str] = set()
    for shortcut in data["shortcuts"]:
        page_res = client.get(shortcut["url"])
        assert page_res.status_code == 200, f"{shortcut['url']} returned {page_res.status_code}"
        icons = shortcut.get("icons", [])
        assert len(icons) >= 1, f"Shortcut {shortcut['name']} missing icon"
        for icon in icons:
            assert icon["src"] not in seen_icon_urls, f"Duplicate shortcut icon: {icon['src']}"
            seen_icon_urls.add(icon["src"])
            icon_res = client.get(icon["src"])
            assert icon_res.status_code == 200, f"{icon['src']} returned {icon_res.status_code}"
            assert "image/png" in icon_res.content_type
            png_w, png_h, _color_type, _has_trns = _parse_png_metadata(icon_res.data)
            assert (png_w, png_h) == (
                192,
                192,
            ), f"{icon['src']}: expected (192, 192), got {(png_w, png_h)}"


@then("both service worker responses should return status 200")
def check_both_sw_status(pwa_context):
    """Assert both SW fetches succeeded."""
    assert pwa_context["first_response"].status_code == 200
    assert pwa_context["second_response"].status_code == 200


@then("both service worker responses should be identical")
def check_sw_deterministic(pwa_context):
    """Assert deterministic output across requests."""
    assert pwa_context["first_response"].data == pwa_context["second_response"].data


@then("the service worker should contain no unreplaced placeholders")
def check_sw_placeholders_replaced(response):
    """Assert placeholder tokens were substituted in rendered /sw.js."""
    body = response.get_data(as_text=True)
    assert "__CACHE_VERSION__" not in body
    assert "__PRECACHE_URLS__" not in body


@then("all precached service worker URLs should return status 200")
def check_precache_urls_resolve(client, response):
    """Parse PRECACHE_URLS from /sw.js and verify every entry resolves 200."""
    body = response.get_data(as_text=True)
    match = re.search(r"const PRECACHE_URLS = (\[.*?\]);", body, re.DOTALL)
    assert match is not None, "PRECACHE_URLS array not found in /sw.js"
    urls = json.loads(match.group(1))
    assert "/offline" in urls
    assert "/manifest.webmanifest" in urls
    for url in urls:
        res = client.get(url)
        assert res.status_code == 200, f"Precached URL {url} returned {res.status_code}"


@then("the versioned style and pwa script URLs should match the service worker precache list")
def check_versioned_urls_match_sw(client, response):
    """Ensure style.css?v= and pwa.js?v= in HTML match PRECACHE_URLS in /sw.js."""
    html = response.get_data(as_text=True)
    css_match = re.search(r'href="(/static/style\.css\?v=[a-f0-9]+)"', html)
    js_match = re.search(r'src="(/static/pwa\.js\?v=[a-f0-9]+)"', html)
    assert css_match is not None, "Versioned style.css link not found"
    assert js_match is not None, "Versioned pwa.js script tag not found"

    sw_body = client.get("/sw.js").get_data(as_text=True)
    urls_match = re.search(r"const PRECACHE_URLS = (\[.*?\]);", sw_body, re.DOTALL)
    assert urls_match is not None
    precache_urls = set(json.loads(urls_match.group(1)))

    assert css_match.group(1) in precache_urls
    assert js_match.group(1) in precache_urls


@then("the response should include default PWA security headers")
def check_security_headers(response):
    """Assert security headers remain enforced on PWA endpoints."""
    assert response.headers.get("X-Content-Type-Options") == "nosniff"
    assert response.headers.get("X-Frame-Options") == "DENY"
    assert "frame-ancestors 'none'" in response.headers.get("Content-Security-Policy", "")
    assert response.headers.get("Cross-Origin-Resource-Policy") == "same-origin"


@then("project versions should be deterministic across calls")
def check_deterministic_versions(pwa_context):
    """Assert hashing helpers return consistent hex-suffixed versions."""
    assert pwa_context["asset_v1"] == pwa_context["asset_v2"]
    assert re.fullmatch(r"[a-f0-9]{12}", pwa_context["asset_v1"])
    assert pwa_context["cache_v1"] == pwa_context["cache_v2"]
    assert re.fullmatch(r"v2\.4\.0-[a-f0-9]{10}", pwa_context["cache_v1"])


@then("empty directory versions should fall back cleanly to the base version")
def check_empty_dir_versions(pwa_context):
    """Assert missing files produce safe fallback versions."""
    assert pwa_context["empty_asset_v"] == "dev"
    assert pwa_context["empty_cache_v"] == "v2.4.0"


@then(parsers.parse('a RuntimeError should be raised mentioning "{token}"'))
def check_runtime_error_message(pwa_context, token):
    """Assert render_service_worker raised RuntimeError with the expected placeholder name."""
    err = pwa_context.get("error")
    assert isinstance(err, RuntimeError)
    assert token in str(err)
