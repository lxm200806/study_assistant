import logging
import threading
from collections.abc import Sequence
from typing import Any

import numpy as np

from ..config import Settings

logger = logging.getLogger(__name__)

QWEN3_VOICES: tuple[str, ...] = (
    "Vivian",
    "Serena",
    "Ryan",
    "Aiden",
    "Dylan",
    "Eric",
    "Ono_Anna",
    "Sohee",
    "Uncle_Fu",
)

_LANGUAGE_ALIASES = {
    "en": "English",
    "en-us": "English",
    "en-gb": "English",
    "english": "English",
    "zh": "Chinese",
    "zh-cn": "Chinese",
    "chinese": "Chinese",
    "ja": "Japanese",
    "japanese": "Japanese",
    "ko": "Korean",
    "korean": "Korean",
    "fr": "French",
    "french": "French",
    "de": "German",
    "german": "German",
    "es": "Spanish",
    "spanish": "Spanish",
    "it": "Italian",
    "italian": "Italian",
    "pt": "Portuguese",
    "portuguese": "Portuguese",
    "ru": "Russian",
    "russian": "Russian",
}

_SPEAKERS = {name.lower(): name for name in QWEN3_VOICES}


def _to_numpy(audio: Any) -> np.ndarray:
    if hasattr(audio, "detach"):
        audio = audio.detach().cpu().numpy()
    return np.asarray(audio, dtype=np.float32).reshape(-1)


def normalize_language(value: str | None, default: str = "English") -> str:
    if not value:
        return default
    key = value.strip().lower()
    return _LANGUAGE_ALIASES.get(key, value.strip() or default)


def normalize_speaker(value: str | None, default: str = "Ryan") -> str:
    if not value:
        return default
    key = value.strip().lower()
    return _SPEAKERS.get(key, value.strip() or default)


class Qwen3Engine:
    """Qwen3-TTS CustomVoice backend using the official ``qwen-tts`` package."""

    name = "qwen3"
    sample_rate = 24_000

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.model = settings.tts_qwen3_model
        self._model: Any = None
        self._lock = threading.Lock()
        self._loaded = False
        self._speed_warned = False

    @property
    def loaded(self) -> bool:
        return self._loaded

    def list_voices(self) -> Sequence[str]:
        return QWEN3_VOICES

    def _resolve_device(self) -> str:
        configured = (self.settings.tts_qwen3_device or self.settings.tts_device or "auto").strip()
        if configured and configured.lower() != "auto":
            return configured
        try:
            import torch
        except ImportError:
            return "cpu"
        return "cuda:0" if torch.cuda.is_available() else "cpu"

    def _load(self) -> Any:
        with self._lock:
            if self._model is not None:
                return self._model

            import torch
            from qwen_tts import Qwen3TTSModel

            device = self._resolve_device()
            dtype_name = (self.settings.tts_qwen3_dtype or "auto").strip().lower()
            if device.startswith("cpu"):
                dtype: Any = torch.float32
            elif dtype_name == "auto":
                dtype = "auto"
            else:
                dtype = getattr(torch, dtype_name, torch.bfloat16)

            kwargs: dict[str, Any] = {"device_map": device, "dtype": dtype}
            attn = (self.settings.tts_qwen3_attn or "").strip()
            if attn:
                kwargs["attn_implementation"] = attn
            if self.settings.tts_qwen3_trust_remote_code:
                kwargs["trust_remote_code"] = True

            logger.info("loading qwen3-tts model=%s device=%s dtype=%s", self.model, device, dtype)
            self._model = Qwen3TTSModel.from_pretrained(self.model, **kwargs)
            self._loaded = True
            return self._model

    def synthesize(
        self,
        text: str,
        *,
        voice: str | None,
        speed: float,
        language: str | None,
        instruct: str | None,
    ) -> tuple[np.ndarray, int]:
        if abs(speed - 1.0) > 1e-6 and not self._speed_warned:
            logger.warning("qwen3-tts does not support speed adjustment; using 1.0")
            self._speed_warned = True

        model = self._load()
        speaker = normalize_speaker(voice, self.settings.tts_qwen3_voice)
        lang = normalize_language(language, self.settings.tts_qwen3_language)
        style = (instruct or self.settings.tts_qwen3_instruct or "").strip()

        kwargs: dict[str, Any] = {
            "text": text,
            "language": lang,
            "speaker": speaker,
            "max_new_tokens": self.settings.tts_qwen3_max_new_tokens,
        }
        if style:
            kwargs["instruct"] = style

        wavs, sample_rate = model.generate_custom_voice(**kwargs)
        if isinstance(wavs, (list, tuple)):
            arrays = [_to_numpy(item) for item in wavs]
            array = np.concatenate([item for item in arrays if item.size])
        else:
            array = _to_numpy(wavs)
        if array.size == 0:
            raise RuntimeError("Qwen3-TTS produced no audio")
        return array, int(sample_rate or self.sample_rate)
