"""Structured API errors: every error body is {"error": {code, message, details}}."""

from __future__ import annotations

from typing import Any


class APIError(Exception):
    def __init__(self, status_code: int, code: str, message: str, details: Any = None):
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details


def not_found(kind: str, item_id: str) -> APIError:
    return APIError(404, "not_found", f"{kind} '{item_id}' was not found.", {"id": item_id})


def bad_request(code: str, message: str, details: Any = None) -> APIError:
    return APIError(400, code, message, details)


def unprocessable(message: str, details: Any = None, code: str = "validation_error") -> APIError:
    return APIError(422, code, message, details)


def error_body(code: str, message: str, details: Any = None) -> dict:
    return {"error": {"code": code, "message": message, "details": details}}
