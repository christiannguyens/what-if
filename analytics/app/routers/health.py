from __future__ import annotations

import pandas as pd
import sklearn
import statsmodels
from fastapi import APIRouter

from .. import config
from ..datasets import registry as dataset_registry
from ..modeling import registry as model_registry
from ..schemas import HealthResponse

router = APIRouter(tags=["health"])


@router.get("/health", response_model=HealthResponse)
def health() -> dict:
    return {
        "status": "ok",
        "version": config.VERSION,
        "datasets": dataset_registry.count(),
        "models": model_registry.count(),
        "storage": config.storage_mode(),
        "libraries": {
            "sklearn": sklearn.__version__,
            "statsmodels": statsmodels.__version__,
            "pandas": pd.__version__,
        },
    }
