from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime configuration for the TTS sidecar.

    All fields map to upper-case environment variables, e.g. ``tts_backend``
    reads ``TTS_BACKEND``. Unknown variables are ignored so the sidecar can
    share the project's main ``.env`` file.
    """

    model_config = SettingsConfigDict(
        env_prefix="",
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    tts_backend: str = "kokoro"
    tts_token: str = ""
    tts_device: str = "auto"
    tts_preload: bool = False
    tts_max_chars: int = 5000
    tts_chunk_chars: int = 300
    tts_max_concurrency: int = 1
    tts_output_format: str = "mp3"

    tts_kokoro_model: str = "hexgrad/Kokoro-82M"
    tts_kokoro_lang: str = "a"
    tts_kokoro_voice: str = "af_heart"

    tts_qwen3_model: str = "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice"
    tts_qwen3_device: str = ""
    tts_qwen3_dtype: str = "bfloat16"
    tts_qwen3_language: str = "English"
    tts_qwen3_voice: str = "Ryan"
    tts_qwen3_instruct: str = ""
    tts_qwen3_attn: str = ""
    tts_qwen3_trust_remote_code: bool = False
    tts_qwen3_max_new_tokens: int = 2048

    @property
    def backend(self) -> str:
        return self.tts_backend.strip().lower()

    @property
    def default_voice(self) -> str:
        if self.backend == "kokoro":
            return self.tts_kokoro_voice
        return self.tts_qwen3_voice


@lru_cache
def get_settings() -> Settings:
    return Settings()
