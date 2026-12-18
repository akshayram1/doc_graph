"""Google OAuth 2.0 (with PKCE) and HS256 JWT session management."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from urllib.parse import urlencode

import httpx
from fastapi import Depends, HTTPException, Request, status

from app.config import Settings, get_settings
from app.schemas import AuthUser

GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_ENDPOINT = "https://openidconnect.googleapis.com/v1/userinfo"
GOOGLE_TOKENINFO_ENDPOINT = "https://oauth2.googleapis.com/tokeninfo"

OAUTH_STATE_COOKIE = "gm_oauth_state"
OAUTH_STATE_TTL_SECONDS = 600


class OAuthError(RuntimeError):
    """Structured OAuth failure mapped to user-friendly error codes."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment + padding)


def _sign_hs256(signing_input: bytes, secret: str) -> str:
    digest = hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
    return _b64url_encode(digest)


def create_jwt(payload: dict, secret: str) -> str:
    header = _b64url_encode(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8"))
    body = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{header}.{body}".encode("ascii")
    signature = _sign_hs256(signing_input, secret)
    return f"{header}.{body}.{signature}"


def verify_jwt(token: str, secret: str) -> dict | None:
    if not token or not secret:
        return None
    parts = token.split(".")
    if len(parts) != 3:
        return None
    header_b64, body_b64, sig_b64 = parts
    try:
        header = json.loads(_b64url_decode(header_b64))
        if not isinstance(header, dict) or header.get("alg") != "HS256":
            return None
        expected_sig = _sign_hs256(f"{header_b64}.{body_b64}".encode("ascii"), secret)
        if not hmac.compare_digest(sig_b64, expected_sig):
            return None
        payload = json.loads(_b64url_decode(body_b64))
    except Exception:
        return None

    if not isinstance(payload, dict):
        return None

    now = int(time.time())
    exp = payload.get("exp")
    if not isinstance(exp, (int, float)) or exp <= now:
        return None
    return payload


def create_session_token(user: AuthUser, settings: Settings) -> str:
    now = int(time.time())
    ttl = max(300, int(settings.auth_session_ttl_seconds))
    payload = {
        "sub": user.id,
        "email": user.email,
        "name": user.name,
        "picture": user.picture,
        "iat": now,
        "exp": now + ttl,
    }
    return create_jwt(payload, settings.resolved_auth_secret)


def verify_session_token(token: str, settings: Settings) -> AuthUser | None:
    payload = verify_jwt(token, settings.resolved_auth_secret)
    if not payload:
        return None
    sub = str(payload.get("sub") or "").strip()
    email = str(payload.get("email") or "").strip()
    if not sub or not email:
        return None
    name = str(payload.get("name") or email.split("@")[0]).strip()
    picture = str(payload.get("picture") or "").strip()
    return AuthUser(id=sub, email=email, name=name, picture=picture)


def generate_pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(64)
    challenge = _b64url_encode(hashlib.sha256(verifier.encode("ascii")).digest())
    return verifier, challenge


def sanitize_next_path(raw: str | None) -> str:
    if not raw:
        return "/"
    candidate = raw.strip()
    if not candidate.startswith("/") or candidate.startswith("//") or candidate.startswith("/\\"):
        return "/"
    if candidate.startswith("/login") or candidate.startswith("/api/"):
        return "/"
    return candidate


def create_oauth_state_token(state: str, code_verifier: str, next_path: str, settings: Settings) -> str:
    now = int(time.time())
    return create_jwt(
        {
            "state": state,
            "verifier": code_verifier,
            "next": sanitize_next_path(next_path),
            "iat": now,
            "exp": now + OAUTH_STATE_TTL_SECONDS,
        },
        settings.resolved_auth_secret,
    )


def verify_oauth_state_token(token: str, settings: Settings) -> dict | None:
    payload = verify_jwt(token, settings.resolved_auth_secret)
    if not payload:
        return None
    if not payload.get("state") or not payload.get("verifier"):
        return None
    return payload


def build_google_authorize_url(state: str, code_challenge: str, settings: Settings) -> str:
    params = {
        "client_id": settings.google_client_id.strip(),
        "redirect_uri": settings.google_redirect_uri.strip(),
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
        "access_type": "online",
        "prompt": "select_account",
    }
    return f"{GOOGLE_AUTH_ENDPOINT}?{urlencode(params)}"


async def exchange_google_code(code: str, code_verifier: str, settings: Settings) -> AuthUser:
    """Exchange the authorization code + PKCE verifier and verify the Google user profile."""
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            token_resp = await client.post(
                GOOGLE_TOKEN_ENDPOINT,
                data={
                    "code": code,
                    "client_id": settings.google_client_id.strip(),
                    "client_secret": settings.google_client_secret.strip(),
                    "redirect_uri": settings.google_redirect_uri.strip(),
                    "grant_type": "authorization_code",
                    "code_verifier": code_verifier,
                },
            )
            if token_resp.status_code >= 400:
                raise OAuthError("token_exchange_failed", "Google rejected the authorization code.")

            token_data = token_resp.json()
            access_token = str(token_data.get("access_token") or "").strip()
            id_token = str(token_data.get("id_token") or "").strip()
            if not access_token:
                raise OAuthError("invalid_token", "Google did not return an access token.")

            if id_token:
                info_resp = await client.get(GOOGLE_TOKENINFO_ENDPOINT, params={"id_token": id_token})
                if info_resp.status_code >= 400:
                    raise OAuthError("invalid_token", "Could not verify the Google ID token.")
                token_info = info_resp.json()
                if str(token_info.get("aud") or "") != settings.google_client_id.strip():
                    raise OAuthError("invalid_token", "Google ID token audience does not match this app.")

            profile_resp = await client.get(
                GOOGLE_USERINFO_ENDPOINT,
                headers={"Authorization": f"Bearer {access_token}"},
            )
            if profile_resp.status_code >= 400:
                raise OAuthError("invalid_token", "Could not fetch your Google profile details.")

            profile = profile_resp.json()
    except OAuthError:
        raise
    except httpx.HTTPError as exc:
        raise OAuthError("network_error", f"Network error while contacting Google: {exc.__class__.__name__}") from exc
    except Exception as exc:
        raise OAuthError("oauth_failed", f"Unexpected authentication error: {exc}") from exc

    sub = str(profile.get("sub") or "").strip()
    email = str(profile.get("email") or "").strip()
    if not sub or not email:
        raise OAuthError("invalid_token", "Google profile did not include a valid user ID and email.")

    name = str(profile.get("name") or email.split("@")[0]).strip()
    picture = str(profile.get("picture") or "").strip()
    return AuthUser(id=sub, email=email, name=name, picture=picture)


def extract_token_from_request(request: Request, settings: Settings) -> str | None:
    cookie_token = request.cookies.get(settings.auth_cookie_name)
    if cookie_token:
        return cookie_token
    auth_header = request.headers.get("authorization") or ""
    if auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip() or None
    return None


def get_optional_user(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> AuthUser | None:
    token = extract_token_from_request(request, settings)
    if not token:
        return None
    return verify_session_token(token, settings)


def get_current_user(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> AuthUser:
    token = extract_token_from_request(request, settings)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Please sign in with Google.",
        )
    user = verify_session_token(token, settings)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired session token. Please sign in again.",
        )
    return user
