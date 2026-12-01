"""FastAPI composition root for stateless inference."""

from contextlib import asynccontextmanager
import logging
import os
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from .frame_model import DEFAULT_MODEL_DIR, RF_MODEL, FrameRandomForest, load_frame_model
from .internal_auth import InternalTokenMiddleware, configured_token
from .routes import router
from .service import FrameInference


logger = logging.getLogger(__name__)


async def invalid_request(request: Request, error: RequestValidationError):
    # Do not reflect feature values (including NaN) in errors.
    return JSONResponse(status_code=422, content={"error": "invalid_contract"})


def create_app(frame_model: Optional[FrameRandomForest] = None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(application: FastAPI):
        application.state.realtime_enabled = os.environ.get("REALTIME_ENABLED", "false").lower() == "true"
        default_model = RF_MODEL if application.state.realtime_enabled else "rule"
        mode = os.environ.get("POSEGOOD_INFERENCE_MODEL", default_model)
        if mode == "rule":
            application.state.frame_inference = FrameInference()
        elif mode == RF_MODEL:
            try:
                directory = Path(os.environ.get("POSEGOOD_MODEL_DIR", str(DEFAULT_MODEL_DIR)))
                rf = frame_model if frame_model is not None else load_frame_model(directory)
                application.state.frame_inference = FrameInference(rf)
            except Exception:
                logger.error("Frame RF model could not be loaded")
        else:
            logger.error("Invalid inference model configuration")
        consumer = None
        try:
            if application.state.realtime_enabled and application.state.frame_inference is not None:
                from .realtime import RealtimeFeaturesConsumer
                consumer = RealtimeFeaturesConsumer(application.state.frame_inference)
                application.state.realtime_consumer = consumer
                consumer.start()
            yield
        finally:
            if consumer is not None:
                consumer.stop()
            application.state.realtime_consumer = None
            application.state.frame_inference = None

    application = FastAPI(title="PoseGood inference", version="0.1.0", lifespan=lifespan)
    application.state.frame_inference = None
    application.state.realtime_enabled = False
    application.state.realtime_consumer = None
    application.add_middleware(InternalTokenMiddleware, token=configured_token())
    application.add_exception_handler(RequestValidationError, invalid_request)
    application.include_router(router)
    return application


# Uvicorn and existing contract tests use model.inference.app:app.
app = create_app()
