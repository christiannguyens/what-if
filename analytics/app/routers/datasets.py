from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, File, Form, UploadFile

from .. import config
from ..datasets import registry
from ..errors import APIError, unprocessable
from ..schemas import DatasetDetail, DatasetList, DatasetSummary, DeletedResponse, ErrorResponse

router = APIRouter(prefix="/datasets", tags=["datasets"])

ERRORS = {
    400: {"model": ErrorResponse},
    404: {"model": ErrorResponse},
    413: {"model": ErrorResponse},
    415: {"model": ErrorResponse},
    422: {"model": ErrorResponse},
}


async def _read_limited(file: UploadFile) -> bytes:
    chunks, total = [], 0
    while True:
        chunk = await file.read(1024 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > config.MAX_UPLOAD_BYTES:
            raise APIError(
                413,
                "file_too_large",
                f"File exceeds the {config.MAX_UPLOAD_BYTES // (1024 * 1024)} MB upload limit.",
                {"max_bytes": config.MAX_UPLOAD_BYTES},
            )
        chunks.append(chunk)
    return b"".join(chunks)


@router.post("", response_model=DatasetSummary, status_code=201, responses=ERRORS)
async def upload_dataset(
    file: UploadFile = File(..., description="CSV file, max 10 MB"),
    name: str = Form(..., min_length=1, max_length=200),
    provenance: Literal["real", "synthetic"] = Form(..., description="Declare whether the data is real or synthetic"),
    source: str = Form(..., min_length=1, max_length=500, description="Where the data came from (text or URL)"),
    notes: Optional[str] = Form(None, max_length=2000),
) -> dict:
    name, source = name.strip(), source.strip()
    if not name:
        raise unprocessable("name must not be blank.", [{"loc": ["body", "name"], "msg": "blank"}])
    if not source:
        raise unprocessable("source must not be blank.", [{"loc": ["body", "source"], "msg": "blank"}])
    notes = notes.strip() if notes and notes.strip() else None
    raw = await _read_limited(file)
    meta = registry.register(
        raw,
        filename=file.filename or "upload.csv",
        name=name,
        provenance=provenance,
        source=source,
        notes=notes,
    )
    return registry.public_summary(meta)


@router.get("", response_model=DatasetList)
def list_datasets() -> dict:
    return {"datasets": [registry.public_summary(m) for m in registry.list_datasets()]}


@router.get("/{dataset_id}", response_model=DatasetDetail, responses=ERRORS)
def get_dataset(dataset_id: str) -> dict:
    meta = registry.get_meta(dataset_id)
    return {**registry.public_summary(meta), "preview": registry.preview(dataset_id)}


@router.delete("/{dataset_id}", response_model=DeletedResponse, responses={**ERRORS, 403: {"model": ErrorResponse}})
def delete_dataset(dataset_id: str) -> dict:
    registry.delete(dataset_id)
    return {"id": dataset_id, "deleted": True}
