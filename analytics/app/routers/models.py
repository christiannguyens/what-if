from __future__ import annotations

import threading

from fastapi import APIRouter
from fastapi.concurrency import run_in_threadpool

from .. import config
from ..errors import APIError
from ..modeling import registry, trainer
from ..schemas import (
    DeletedResponse,
    ErrorResponse,
    EvaluateRequest,
    EvaluateResponse,
    ForecastRequest,
    ForecastResponse,
    ModelList,
    ModelRecord,
    PredictRequest,
    PredictResponse,
    TrainRequest,
)

router = APIRouter(prefix="/models", tags=["models"])

ERRORS = {400: {"model": ErrorResponse}, 404: {"model": ErrorResponse}, 422: {"model": ErrorResponse}}


# Training is CPU-heavy and keeps running if the client gives up, so only a
# fixed number of jobs run at once; extra requests are told to retry.
_TRAINING_SLOTS = threading.BoundedSemaphore(max(1, config.MAX_CONCURRENT_TRAINING))


def _train_with_slot(req: TrainRequest) -> dict:
    try:
        return trainer.train(req)
    finally:
        _TRAINING_SLOTS.release()


@router.post("/train", response_model=ModelRecord, status_code=201, responses={**ERRORS, 429: {"model": ErrorResponse}})
async def train_model(req: TrainRequest) -> dict:
    if not _TRAINING_SLOTS.acquire(blocking=False):
        raise APIError(429, "busy", "Another model is training. Try again in a moment.", {"retry_after_seconds": 10})
    meta = await run_in_threadpool(_train_with_slot, req)
    return registry.public_record(meta)


@router.get("", response_model=ModelList)
def list_models() -> dict:
    return {"models": [registry.public_record(m) for m in registry.list_models()]}


@router.get("/{model_id}", response_model=ModelRecord, responses=ERRORS)
def get_model(model_id: str) -> dict:
    return registry.public_record(registry.get_meta(model_id))


@router.post("/{model_id}/predict", response_model=PredictResponse, responses=ERRORS)
async def predict(model_id: str, req: PredictRequest) -> dict:
    return await run_in_threadpool(trainer.predict, model_id, req.rows)


@router.post("/{model_id}/forecast", response_model=ForecastResponse, responses=ERRORS)
async def forecast(model_id: str, req: ForecastRequest) -> dict:
    points = await run_in_threadpool(trainer.forecast_points, model_id, req.horizon)
    return {"model_id": model_id, "points": points}


@router.post("/{model_id}/evaluate", response_model=EvaluateResponse, responses=ERRORS)
async def evaluate(model_id: str, req: EvaluateRequest) -> dict:
    return await run_in_threadpool(trainer.evaluate, model_id, req.dataset_id)


@router.delete("/{model_id}", response_model=DeletedResponse, responses=ERRORS)
def delete_model(model_id: str) -> dict:
    registry.delete(model_id)
    return {"id": model_id, "deleted": True}
