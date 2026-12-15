"""WHAT IF? analytics service (FastAPI).

Run:  uvicorn app.main:app --reload --port 8000   (from the analytics/ directory)
"""

from __future__ import annotations

import logging
import re
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import config
from .datasets import registry as dataset_registry
from .errors import APIError, error_body
from .routers import datasets, health, models

logger = logging.getLogger("analytics")

HTTP_CODES = {
    400: "bad_request",
    401: "unauthorized",
    403: "forbidden",
    404: "not_found",
    405: "method_not_allowed",
    413: "payload_too_large",
    415: "unsupported_media_type",
}


def _jsonable(value: Any) -> Any:
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    if isinstance(value, dict):
        return {str(k): _jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_jsonable(v) for v in value]
    return str(value)


def _validation_details(exc: RequestValidationError) -> list[dict[str, Any]]:
    out = []
    for err in exc.errors():
        item = {"loc": list(err.get("loc", ())), "msg": err.get("msg"), "type": err.get("type")}
        if "input" in err and err.get("type") != "missing":
            item["input"] = _jsonable(err["input"])
        out.append(_jsonable(item))
    return out


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        added = dataset_registry.register_samples()
        if added:
            logger.info("Registered %d synthetic sample dataset(s)", len(added))
    except Exception:  # never block startup on samples
        logger.exception("Failed to register sample datasets")
    yield


def create_app() -> FastAPI:
    app = FastAPI(
        title="WHAT IF? analytics",
        version=config.VERSION,
        description="Dataset validation, model training/evaluation, prediction and model versioning.",
        lifespan=lifespan,
    )
    origins = config.cors_origins()
    origin_regex = config.cors_origin_regex()
    compiled_regex = re.compile(origin_regex) if origin_regex else None

    if config.enforce_origin():

        @app.middleware("http")
        async def _require_allowed_origin(request: Request, call_next):
            if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
                origin = (request.headers.get("origin") or "").rstrip("/")
                allowed = origin in origins or bool(compiled_regex and compiled_regex.fullmatch(origin))
                if not allowed:
                    return JSONResponse(
                        status_code=403,
                        content=error_body("forbidden", "This origin may not modify data on this service.", None),
                    )
            return await call_next(request)

    @app.middleware("http")
    async def _limit_upload_size(request: Request, call_next):
        # Reject an oversized upload from its declared Content-Length before the
        # multipart body is read and spooled to disk (S4). The streaming check in
        # the endpoint still catches bodies that misstate their length.
        if request.method == "POST" and request.url.path.rstrip("/") == "/datasets":
            declared = request.headers.get("content-length", "")
            if declared.isdigit() and int(declared) > config.MAX_UPLOAD_BYTES + 64 * 1024:
                return JSONResponse(
                    status_code=413,
                    content=error_body(
                        "file_too_large",
                        f"File exceeds the {config.MAX_UPLOAD_BYTES // (1024 * 1024)} MB upload limit.",
                        {"max_bytes": config.MAX_UPLOAD_BYTES},
                    ),
                )
        return await call_next(request)

    # Added after the origin check so CORS is the outermost layer and its
    # headers are present on every response, including the 403 above.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_origin_regex=origin_regex,
        allow_credentials=False,
        allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
        allow_headers=["*"],
    )

    @app.exception_handler(APIError)
    async def _api_error(_: Request, exc: APIError) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content=error_body(exc.code, exc.message, _jsonable(exc.details)))

    @app.exception_handler(RequestValidationError)
    async def _validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
        details = _validation_details(exc)
        first = details[0] if details else {}
        loc = ".".join(str(x) for x in first.get("loc", []) if x not in ("body", "query", "path"))
        message = f"Invalid request: {loc + ': ' if loc else ''}{first.get('msg', 'validation failed')}"
        return JSONResponse(status_code=422, content=error_body("validation_error", message, details))

    @app.exception_handler(StarletteHTTPException)
    async def _http_error(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = HTTP_CODES.get(exc.status_code, "http_error")
        message = exc.detail if isinstance(exc.detail, str) else code.replace("_", " ")
        return JSONResponse(status_code=exc.status_code, content=error_body(code, message, None))

    @app.exception_handler(Exception)
    async def _unhandled(_: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled error")
        return JSONResponse(
            status_code=500,
            content=error_body("internal_error", "An unexpected error occurred.", {"type": type(exc).__name__}),
        )

    app.include_router(health.router)
    app.include_router(datasets.router)
    app.include_router(models.router)
    return app


app = create_app()
