import asyncio
import logging
import secrets
import threading
from collections.abc import Callable
from contextlib import asynccontextmanager

import numpy as np
from fastapi import FastAPI, Header, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response

from .audio import concatenate, encode_audio
from .backends import create_engine
from .backends.base import TTSEngine
from .config import Settings, get_settings
from .schemas import HealthResponse, SpeechRequest, VoiceListResponse
from .text import split_text

logger = logging.getLogger(__name__)


class EngineManager:
    """Lazily constructs the configured engine; model loading happens in it."""

    def __init__(self, settings: Settings, factory: Callable[[Settings], TTSEngine]) -> None:
        self._settings = settings
        self._factory = factory
        self._engine: TTSEngine | None = None
        self._lock = threading.Lock()

    def get(self) -> TTSEngine:
        with self._lock:
            if self._engine is None:
                self._engine = self._factory(self._settings)
            return self._engine

    @property
    def loaded(self) -> bool:
        engine = self._engine
        return bool(engine and engine.loaded)


def configured_model(settings: Settings) -> str:
    if settings.backend == "kokoro":
        return settings.tts_kokoro_model
    return settings.tts_qwen3_model


def check_auth(settings: Settings, authorization: str | None) -> None:
    expected_token = settings.tts_token.strip()
    if not expected_token:
        return
    expected = f"Bearer {expected_token}"
    if not authorization or not secrets.compare_digest(authorization, expected):
        raise HTTPException(status_code=401, detail="Unauthorized")


def create_app(
    settings: Settings | None = None,
    engine_factory: Callable[[Settings], TTSEngine] | None = None,
) -> FastAPI:
    cfg = settings or get_settings()
    manager = EngineManager(cfg, engine_factory or create_engine)
    semaphore = asyncio.Semaphore(max(1, cfg.tts_max_concurrency))

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        if cfg.tts_preload:
            try:
                engine = await run_in_threadpool(manager.get)
                await run_in_threadpool(
                    engine.synthesize,
                    "Hello.",
                    voice=None,
                    speed=1.0,
                    language=None,
                    instruct=None,
                )
                logger.info("TTS model preloaded: backend=%s model=%s", engine.name, engine.model)
            except Exception:  # pragma: no cover - depends on model download
                logger.exception("TTS preload failed; falling back to lazy loading")
        yield

    app = FastAPI(
        title="Study Assistant TTS Sidecar",
        version="0.1.0",
        lifespan=lifespan,
        docs_url="/docs",
        redoc_url=None,
    )

    @app.get("/health", response_model=HealthResponse)
    def health() -> HealthResponse:
        return HealthResponse(
            status="ok",
            backend=cfg.backend,
            model=configured_model(cfg),
            loaded=manager.loaded,
        )

    @app.get("/ready")
    def ready() -> Response:
        if not manager.loaded:
            return JSONResponse(status_code=503, content={"status": "loading"})
        return JSONResponse(status_code=200, content={"status": "ready"})

    @app.get("/v1/audio/voices", response_model=VoiceListResponse)
    def voices(authorization: str | None = Header(default=None)) -> VoiceListResponse:
        check_auth(cfg, authorization)
        engine = manager.get()
        return VoiceListResponse(
            backend=engine.name,
            model=engine.model,
            sample_rate=engine.sample_rate,
            voices=list(engine.list_voices()),
        )

    @app.post("/v1/audio/speech")
    async def speech(
        request: SpeechRequest,
        authorization: str | None = Header(default=None),
    ) -> Response:
        check_auth(cfg, authorization)

        try:
            chunks = split_text(
                request.input,
                max_chars=cfg.tts_max_chars,
                chunk_chars=cfg.tts_chunk_chars,
            )
        except ValueError as error:
            if str(error) == "TTS_TEXT_TOO_LONG":
                raise HTTPException(
                    status_code=413,
                    detail=f"input exceeds TTS_MAX_CHARS ({cfg.tts_max_chars})",
                ) from error
            raise HTTPException(status_code=400, detail=str(error)) from error
        if not chunks:
            raise HTTPException(status_code=400, detail="empty input")

        voice = (request.voice or cfg.default_voice or "").strip()
        fmt = (request.response_format or cfg.tts_output_format or "mp3").strip().lower()
        if fmt not in {"mp3", "wav"}:
            fmt = "mp3"

        async with semaphore:
            try:
                engine = await run_in_threadpool(manager.get)
                audios: list[np.ndarray] = []
                sample_rate = engine.sample_rate
                for chunk in chunks:
                    audio, current_rate = await run_in_threadpool(
                        engine.synthesize,
                        chunk,
                        voice=voice or None,
                        speed=request.speed,
                        language=request.language,
                        instruct=request.instruct,
                    )
                    audios.append(audio)
                    sample_rate = current_rate
                body, media_type = await run_in_threadpool(
                    lambda: encode_audio(concatenate(audios, sample_rate), sample_rate, fmt)
                )
            except Exception as error:
                logger.exception("TTS synthesis failed: backend=%s voice=%s", cfg.backend, voice)
                raise HTTPException(status_code=500, detail="TTS synthesis failed") from error

        return Response(
            content=body,
            media_type=media_type,
            headers={
                "X-TTS-Backend": engine.name,
                "X-TTS-Model": engine.model,
                "X-TTS-Sample-Rate": str(sample_rate),
                "X-TTS-Voice": voice,
                "X-TTS-Chunks": str(len(chunks)),
            },
        )

    return app


app = create_app()
