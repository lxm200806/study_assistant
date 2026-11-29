from typing import Any

import numpy as np
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


class FakeEngine:
    name = "fake"
    model = "fake-model"
    sample_rate = 24_000

    def __init__(self) -> None:
        self.loaded = True
        self.calls: list[dict[str, Any]] = []
        self.voices = ["af_heart", "bf_emma"]

    def list_voices(self) -> list[str]:
        return list(self.voices)

    def synthesize(
        self,
        text: str,
        *,
        voice: str | None,
        speed: float,
        language: str | None,
        instruct: str | None,
    ) -> tuple[np.ndarray, int]:
        self.calls.append(
            {
                "text": text,
                "voice": voice,
                "speed": speed,
                "language": language,
                "instruct": instruct,
            }
        )
        t = np.arange(int(self.sample_rate * 0.05), dtype=np.float32) / self.sample_rate
        audio = (0.2 * np.sin(2 * np.pi * 440 * t)).astype(np.float32)
        return audio, self.sample_rate


def make_client(**overrides: Any) -> tuple[TestClient, FakeEngine]:
    settings = Settings(tts_backend="fake", **overrides)
    engine = FakeEngine()
    app = create_app(settings, engine_factory=lambda _settings: engine)
    return TestClient(app), engine


def test_health_does_not_require_auth() -> None:
    client, _engine = make_client(tts_token="secret")
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json()["status"] == "ok"
    assert response.json()["loaded"] is False


def test_auth_is_required_when_token_configured() -> None:
    client, engine = make_client(tts_token="secret")
    payload = {"input": "Hello"}

    assert client.post("/v1/audio/speech", json=payload).status_code == 401
    assert (
        client.post(
            "/v1/audio/speech",
            json=payload,
            headers={"Authorization": "Bearer wrong"},
        ).status_code
        == 401
    )

    response = client.post(
        "/v1/audio/speech",
        json=payload,
        headers={"Authorization": "Bearer secret"},
    )
    assert response.status_code == 200
    assert len(engine.calls) == 1


def test_speech_returns_mp3_with_metadata_headers() -> None:
    client, engine = make_client()
    response = client.post(
        "/v1/audio/speech",
        json={"input": "apple", "voice": "bf_emma", "speed": 0.9, "language": "en"},
    )

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("audio/mpeg")
    assert response.headers["x-tts-backend"] == "fake"
    assert response.headers["x-tts-voice"] == "bf_emma"
    assert response.content
    assert engine.calls[0]["voice"] == "bf_emma"
    assert engine.calls[0]["speed"] == 0.9


def test_speech_can_return_wav() -> None:
    client, _engine = make_client()
    response = client.post(
        "/v1/audio/speech",
        json={"input": "Hello", "response_format": "wav"},
    )

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("audio/wav")
    assert response.content.startswith(b"RIFF")


def test_long_text_is_split_into_chunks() -> None:
    client, engine = make_client(tts_chunk_chars=40)
    response = client.post(
        "/v1/audio/speech",
        json={
            "input": (
                "First sentence goes here. "
                "Second sentence also goes here. "
                "Third sentence finishes the test."
            )
        },
    )

    assert response.status_code == 200
    assert int(response.headers["x-tts-chunks"]) >= 2
    assert len(engine.calls) >= 2


def test_text_over_limit_is_rejected() -> None:
    client, engine = make_client(tts_max_chars=10)
    response = client.post("/v1/audio/speech", json={"input": "this text is too long"})

    assert response.status_code == 413
    assert engine.calls == []


def test_invalid_payload_is_rejected() -> None:
    client, _engine = make_client()

    assert client.post("/v1/audio/speech", json={"input": ""}).status_code == 422
    assert (
        client.post(
            "/v1/audio/speech",
            json={"input": "Hello", "response_format": "flac"},
        ).status_code
        == 422
    )


def test_voices_endpoint_lists_engine_voices() -> None:
    client, _engine = make_client()
    response = client.get("/v1/audio/voices")

    assert response.status_code == 200
    assert response.json()["backend"] == "fake"
    assert response.json()["voices"] == ["af_heart", "bf_emma"]


def test_ready_transitions_after_first_synthesis() -> None:
    client, _engine = make_client()

    assert client.get("/ready").status_code == 503
    client.post("/v1/audio/speech", json={"input": "Hello"})
    assert client.get("/ready").status_code == 200
