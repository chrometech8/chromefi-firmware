"""Fetches ESP32 firmware published through ChromeFi Manager (built by
chrometech8/chromefi-firmware's CI, see that repo) straight into this app's
own firmware/ folder -- so flashing.list_firmware_versions() picks newly
published versions up with zero changes to it or to how flashing itself
works. Requires a ChromeFi Manager account (any signed-in member, not just
admin -- GET /api/downloads/ only needs IsAuthenticated) since there's no
anonymous read path for firmware builds.
"""

import zipfile
from pathlib import Path

import requests

DEFAULT_API_BASE = "https://manager.chrome-technology.com/api"


class LoginError(Exception):
    pass


def login(session: requests.Session, email: str, password: str, api_base: str = DEFAULT_API_BASE) -> None:
    # Same origin the login POST needs to carry as Origin/Referer below --
    # api_base already ends in "/api", so this is just that with the
    # trailing segment dropped (e.g. "https://manager.chrome-technology.com").
    origin = api_base.rsplit("/api", 1)[0]
    try:
        # GET /auth/session/ explicitly calls Django's get_token(request),
        # which is what actually sets the csrftoken cookie on the response
        # (see accounts.views.SessionView) -- without this round-trip
        # first, the login POST below has no token to send and Django's
        # csrf_protect (login/signup are explicitly decorated with it,
        # since DRF's own SessionAuthentication only enforces CSRF for an
        # already-authenticated session) rejects it with 403.
        session.get(f"{api_base}/auth/session/", timeout=15)
        resp = session.post(
            f"{api_base}/auth/login/",
            json={"email": email, "password": password, "remember_device": False},
            headers={
                "X-CSRFToken": session.cookies.get("csrftoken", ""),
                # Django's CSRF check requires an Origin (or, failing that,
                # a Referer) matching CSRF_TRUSTED_ORIGINS on every HTTPS
                # POST, regardless of whether the CSRF token itself is
                # valid -- a browser sends these on its own, but `requests`
                # never does, so without this the login POST gets a 403
                # CSRF rejection even with perfectly correct credentials.
                "Origin": origin,
                "Referer": f"{origin}/",
            },
            timeout=15,
        )
    except requests.RequestException as exc:
        raise LoginError(f"Could not reach ChromeFi Manager ({exc}).") from exc
    if resp.status_code == 401:
        raise LoginError("Invalid email or password.")
    if resp.status_code != 200:
        # Anything else (a CSRF rejection, a 5xx, ...) is NOT "wrong
        # credentials" and showing it as that hides the real cause --
        # surface the actual status/body instead.
        detail = resp.text[:200].strip()
        raise LoginError(f"Login failed (HTTP {resp.status_code}){f': {detail}' if detail else ''}.")


def session_role(session: requests.Session, api_base: str = DEFAULT_API_BASE) -> str:
    """The signed-in account's role ("admin", "technician" or "member"), or
    "" if it can't be read. The Chromefi-rts tool needs admin or technician;
    Manager enforces that too, this only lets the app say so up front."""
    try:
        resp = session.get(f"{api_base}/auth/session/", timeout=15)
        user = resp.json().get("user") or {}
    except (requests.RequestException, ValueError, AttributeError):
        return ""
    return user.get("role", "") if isinstance(user, dict) else ""


def fetch_and_cache_esp32_firmware(
    session: requests.Session, cache_dir: Path, api_base: str = DEFAULT_API_BASE
) -> int:
    """Downloads every active esp32 FirmwareImage into
    cache_dir/chromefi-esp-v<version>/, extracting its zip bundle. Skips a
    version already present on disk (same folder-per-version layout
    build-firmware.sh itself uses locally, so this is just another way
    that folder gets populated). Returns how many new versions were
    fetched."""
    resp = session.get(f"{api_base}/downloads/", params={"device_model": "esp32"}, timeout=15)
    resp.raise_for_status()
    images = resp.json()

    fetched = 0
    for image in images:
        version = image.get("version") or str(image["id"])
        dest = cache_dir / f"chromefi-esp-v{version}"
        if (dest / "manifest.json").is_file():
            continue

        file_resp = session.get(image["url"], timeout=60)
        file_resp.raise_for_status()

        dest.mkdir(parents=True, exist_ok=True)
        zip_tmp = dest / ".download.zip"
        zip_tmp.write_bytes(file_resp.content)
        try:
            with zipfile.ZipFile(zip_tmp) as zf:
                zf.extractall(dest)
        finally:
            zip_tmp.unlink(missing_ok=True)
        fetched += 1

    return fetched
