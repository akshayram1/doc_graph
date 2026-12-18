"""Google OAuth 2.0 login, callback, session lookup, and logout endpoints."""

from __future__ import annotations

import hmac
import secrets
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import RedirectResponse

from app.config import Settings, get_settings
from app.schemas import AuthStatusResponse, AuthUser
from app.services.auth import (
    OAUTH_STATE_COOKIE,
    OAUTH_STATE_TTL_SECONDS,
    OAuthError,
    build_google_authorize_url,
    create_oauth_state_token,
    create_session_token,
    exchange_google_code,
    generate_pkce_pair,
    get_current_user,
    get_optional_user,
    sanitize_next_path,
    verify_oauth_state_token,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _is_https_request(request: Request, settings: Settings) -> bool:
    forwarded_proto = (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip().lower()
    if forwarded_proto:
        return forwarded_proto == "https"
    if request.url.scheme == "https":
        return True
    return settings.frontend_origin.strip().lower().startswith("https://")


def _login_redirect(error_code: str, next_path: str | None = None) -> RedirectResponse:
    params: dict[str, str] = {"error": error_code}
    safe_next = sanitize_next_path(next_path)
    if safe_next and safe_next != "/":
        params["next"] = safe_next
    return RedirectResponse(url=f"/login?{urlencode(params)}", status_code=302)


@router.get("/status", response_model=AuthStatusResponse)
def auth_status(
    user: AuthUser | None = Depends(get_optional_user),
    settings: Settings = Depends(get_settings),
) -> AuthStatusResponse:
    return AuthStatusResponse(
        authenticated=user is not None,
        oauth_configured=settings.oauth_configured,
        user=user,
    )


@router.get("/me", response_model=AuthUser)
def auth_me(user: AuthUser = Depends(get_current_user)) -> AuthUser:
    return user


@router.get("/google")
def google_login(
    request: Request,
    next: str | None = Query(default="/"),
    settings: Settings = Depends(get_settings),
) -> RedirectResponse:
    safe_next = sanitize_next_path(next)
    if not settings.oauth_configured:
        return _login_redirect("oauth_not_configured", safe_next)

    state = secrets.token_urlsafe(32)
    verifier, challenge = generate_pkce_pair()
    signed_state = create_oauth_state_token(state, verifier, safe_next, settings)

    response = RedirectResponse(
        url=build_google_authorize_url(state, challenge, settings),
        status_code=302,
    )
    response.set_cookie(
        key=OAUTH_STATE_COOKIE,
        value=signed_state,
        max_age=OAUTH_STATE_TTL_SECONDS,
        httponly=True,
        samesite="lax",
        secure=_is_https_request(request, settings),
        path="/",
    )
    return response


@router.get("/callback")
async def google_callback(
    request: Request,
    code: str | None = Query(default=None),
    state: str | None = Query(default=None),
    error: str | None = Query(default=None),
    settings: Settings = Depends(get_settings),
) -> RedirectResponse:
    state_cookie = request.cookies.get(OAUTH_STATE_COOKIE) or ""
    state_payload = verify_oauth_state_token(state_cookie, settings)
    next_path = sanitize_next_path(state_payload.get("next") if state_payload else "/")

    def fail(error_code: str) -> RedirectResponse:
        resp = _login_redirect(error_code, next_path)
        resp.delete_cookie(key=OAUTH_STATE_COOKIE, path="/")
        return resp

    if error:
        if error == "access_denied":
            return fail("cancelled")
        return fail("oauth_failed")

    if not settings.oauth_configured:
        return fail("oauth_not_configured")

    if not code or not state or not state_payload:
        return fail("invalid_state")

    expected_state = str(state_payload.get("state") or "")
    if not hmac.compare_digest(state, expected_state):
        return fail("invalid_state")

    verifier = str(state_payload.get("verifier") or "")
    try:
        user = await exchange_google_code(code, verifier, settings)
    except OAuthError as exc:
        print(f"[auth] Google OAuth callback failed ({exc.code}): {exc.message}", flush=True)
        return fail(exc.code)

    jwt_token = create_session_token(user, settings)
    response = RedirectResponse(url=next_path, status_code=302)
    response.delete_cookie(key=OAUTH_STATE_COOKIE, path="/")
    response.set_cookie(
        key=settings.auth_cookie_name,
        value=jwt_token,
        max_age=max(300, int(settings.auth_session_ttl_seconds)),
        httponly=True,
        samesite="lax",
        secure=_is_https_request(request, settings),
        path="/",
    )
    return response


@router.post("/logout")
def logout(response: Response, settings: Settings = Depends(get_settings)) -> dict[str, bool]:
    response.delete_cookie(key=settings.auth_cookie_name, path="/")
    response.delete_cookie(key=OAUTH_STATE_COOKIE, path="/")
    response.headers["Clear-Site-Data"] = '"cookies", "storage", "cache"'
    return {"ok": True}
