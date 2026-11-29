import logging
import threading
from collections.abc import Sequence
from typing import Any

import numpy as np

from ..config import Settings

logger = logging.getLogger(__name__)

ENGLISH_VOICES: tuple[str, ...] = (
    "af_heart",
    "af_bella",
    "af_nicole",
    "af_sarah",
    "af_sky",
    "am_adam",
    "am_michael",
    "bf_emma",
    "bf_isabella",
    "bm_george",
    "bm_lewis",
)


def _to_numpy(audio: Any) -> np.ndarray:
    if hasattr(audio, "detach"):
        audio = audio.detach().cpu().numpy()
    return np.asarray(audio, dtype=np.float32).reshape(-1)


class KokoroEngine:
    """Kokoro-82M backend using the official ``kokoro`` package."""

    name = "kokoro"
    sample_rate = 24_000

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.model = settings.tts_kokoro_model
        self._pipelines: dict[str, Any] = {}
        self._lock = threading.Lock()
        self._loaded = False

    @property
    def loaded(self) -> bool:
        return self._loaded

    def list_voices(self) -> Sequence[str]:
        return ENGLISH_VOICES

    def _lang_for_voice(self, voice: str) -> str:
        if voice.startswith(("af_", "am_")):
            return "a"
        if voice.startswith(("bf_", "bm_")):
            return "b"
        return self.settings.tts_kokoro_lang or "a"

    def _pipeline(self, lang_code: str) -> Any:
        with self._lock:
            pipeline = self._pipelines.get(lang_code)
            if pipeline is None:
                from kokoro import KPipeline

                kwargs: dict[str, Any] = {
                    "lang_code": lang_code,
                    "repo_id": self.model,
                }
                device = (self.settings.tts_device or "").strip()
                if device and device != "auto":
                    kwargs["device"] = device
                try:
                    pipeline = KPipeline(**kwargs)
                except TypeError:
                    kwargs.pop("device", None)
                    pipeline = KPipeline(**kwargs)
                self._pipelines[lang_code] = pipeline
                self._loaded = True
                logger.info("kokoro pipeline loaded: lang=%s model=%s", lang_code, self.model)
            return pipeline

    def synthesize(
        self,
        text: str,
        *,
        voice: str | None,
        speed: float,
        language: str | None,
        instruct: str | None,
    ) -> tuple[np.ndarray, int]:
        del language, instruct
        selected = (voice or self.settings.tts_kokoro_voice or "af_heart").strip()
        pipeline = self._pipeline(self._lang_for_voice(selected))
        chunks: list[np.ndarray] = []
        for _graphemes, _phonemes, audio in pipeline(text, voice=selected, speed=speed):
            array = _to_numpy(audio)
            if array.size:
                chunks.append(array)
        if not chunks:
            raise RuntimeError("Kokoro produced no audio")
        return np.concatenate(chunks), self.sample_rate
