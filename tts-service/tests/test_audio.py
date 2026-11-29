import numpy as np

from app.audio import concatenate, encode_audio, encode_mp3, encode_wav, normalize_audio


def tone(seconds: float = 0.05, sample_rate: int = 24_000) -> np.ndarray:
    t = np.arange(int(sample_rate * seconds), dtype=np.float32) / sample_rate
    return (0.2 * np.sin(2 * np.pi * 440 * t)).astype(np.float32)


def test_normalize_audio_scales_peak() -> None:
    audio = normalize_audio(np.array([0.0, 0.2, -0.1], dtype=np.float32))
    assert abs(float(np.max(np.abs(audio))) - 0.95) < 1e-5


def test_concatenate_adds_gap() -> None:
    audio = concatenate([tone(0.02), tone(0.02)], 24_000, gap_ms=10)
    assert audio.size == int(24_000 * 0.02) * 2 + int(24_000 * 0.01)


def test_encode_wav_has_riff_header() -> None:
    data, media_type = encode_audio(tone(), 24_000, "wav")
    assert media_type == "audio/wav"
    assert data.startswith(b"RIFF")
    assert len(data) > 44


def test_encode_mp3_produces_audio() -> None:
    data = encode_mp3(tone(), 24_000)
    assert len(data) > 0
    assert encode_wav(tone(), 24_000).startswith(b"RIFF")
