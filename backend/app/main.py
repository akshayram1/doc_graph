import traceback

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import get_settings
from app.routes.auth import router as auth_router
from app.routes.chat import router as chat_router
from app.routes.documents import router as documents_router
from app.routes.graph import router as graph_router
from app.routes.health import router as health_router
from app.routes.ingest import router as ingest_router
from app.routes.nodes import router as nodes_router
from app.routes.search import router as search_router
from app.services.chat import ChatNotConfigured, ChatUnavailable
from app.services.store import StoreNotConfigured, StoreUnavailable, is_transient_error

settings = get_settings()

local_origins = {
    settings.frontend_origin.rstrip("/"),
    "http://localhost:3000",
    "http://127.0.0.1:3000",
}

app = FastAPI(title=f"{settings.app_name} API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(local_origins),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health_router)
app.include_router(auth_router)
app.include_router(nodes_router)
app.include_router(search_router)
app.include_router(graph_router)
app.include_router(chat_router)
app.include_router(ingest_router)
app.include_router(documents_router)


@app.exception_handler(StoreNotConfigured)
async def handle_store_not_configured(request: Request, exc: StoreNotConfigured) -> JSONResponse:
    return JSONResponse(
        status_code=503,
        content={"detail": f"Qdrant is not configured: {exc}"},
    )


@app.exception_handler(StoreUnavailable)
async def handle_store_unavailable(request: Request, exc: StoreUnavailable) -> JSONResponse:
    """A DNS/network blip is a temporary outage, not a bug in the request."""
    print(f"[store] unavailable on {request.method} {request.url.path}: {exc}", flush=True)
    return JSONResponse(
        status_code=503,
        content={
            "detail": (
                "Qdrant is unreachable right now (DNS or network problem). "
                "Your data is safe; check the connection and try again."
            )
        },
        headers={"Retry-After": "5"},
    )


@app.exception_handler(ChatUnavailable)
async def handle_chat_unavailable(request: Request, exc: ChatUnavailable) -> JSONResponse:
    return JSONResponse(
        status_code=503,
        content={"detail": str(exc) or "The chat model is busy. Please try again."},
        headers={"Retry-After": "5"},
    )


@app.exception_handler(Exception)
async def handle_unexpected(request: Request, exc: Exception) -> JSONResponse:
    """Return readable JSON for anything left over, and keep the traceback in the log."""
    if is_transient_error(exc):
        return JSONResponse(
            status_code=503,
            content={
                "detail": (
                    "A network dependency (Qdrant) is unreachable right now. "
                    "Check the connection and try again."
                )
            },
            headers={"Retry-After": "5"},
        )

    traceback.print_exception(type(exc), exc, exc.__traceback__)
    return JSONResponse(
        status_code=500,
        content={"detail": f"{type(exc).__name__}: {str(exc)[:300]}"},
    )


@app.exception_handler(ChatNotConfigured)
async def handle_chat_not_configured(request: Request, exc: ChatNotConfigured) -> JSONResponse:
    return JSONResponse(
        status_code=503,
        content={"detail": f"Groq is not configured: {exc}"},
    )
