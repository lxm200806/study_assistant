from typing import Literal

from pydantic import BaseModel, Field


class SpeechRequest(BaseModel):
    model: str | None = None
    input: str = Field(min_length=1)
    voice: str | None = None
    response_format: Literal["mp3", "wav"] | None = None
    speed: float = Field(default=1.0, gt=0.1, le=4.0)
    language: str | None = None
    instruct: str | None = None


class VoiceListResponse(BaseModel):
    backend: str
    model: str
    sample_rate: int
    voices: list[str]


class HealthResponse(BaseModel):
    status: str
    backend: str
    model: str
    loaded: bool
