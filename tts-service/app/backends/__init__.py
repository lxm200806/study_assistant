from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from ..config import Settings
    from .base import TTSEngine


def create_engine(settings: "Settings") -> "TTSEngine":
    """Import the selected backend lazily so API tests need no model deps."""

    backend = settings.backend
    if backend == "kokoro":
        from .kokoro import KokoroEngine

        return KokoroEngine(settings)
    if backend in {"qwen3", "qwen3_tts", "qwen"}:
        from .qwen3 import Qwen3Engine

        return Qwen3Engine(settings)
    raise ValueError(f"unsupported TTS_BACKEND: {settings.tts_backend}")
