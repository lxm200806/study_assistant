import io
import wave
from collections.abc import Iterable

import numpy as np

SAMPLE_WIDTH_BYTES = 2
CHANNELS = 1


def normalize_audio(audio: np.ndarray, peak: float = 0.95) -> np.ndarray:
    """Return mono float32 audio limited to [-1, 1], peak-normalized."""

    samples = np.asarray(audio, dtype=np.float32).reshape(-1)
    if samples.size == 0:
        return samples
    samples = np.nan_to_num(samples, nan=0.0, posinf=1.0, neginf=-1.0)
    max_abs = float(np.max(np.abs(samples)))
    if max_abs > 0:
        samples = samples / max_abs * peak
    return np.clip(samples, -1.0, 1.0).astype(np.float32, copy=False)


def to_pcm16(audio: np.ndarray) -> bytes:
    samples = normalize_audio(audio)
    pcm = np.clip(samples * 32767.0, -32768, 32767).astype("<i2", copy=False)
    return pcm.tobytes()


def concatenate(
    chunks: Iterable[np.ndarray], sample_rate: int, gap_ms: int = 80
) -> np.ndarray:
    parts: list[np.ndarray] = []
    gap = np.zeros(max(0, int(sample_rate * gap_ms / 1000)), dtype=np.float32)
    for index, chunk in enumerate(chunks):
        if index:
            parts.append(gap)
        parts.append(normalize_audio(chunk))
    if not parts:
        return np.zeros(0, dtype=np.float32)
    return np.concatenate(parts)


def encode_wav(audio: np.ndarray, sample_rate: int) -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        wav.setnchannels(CHANNELS)
        wav.setsampwidth(SAMPLE_WIDTH_BYTES)
        wav.setframerate(sample_rate)
        wav.writeframes(to_pcm16(audio))
    return buffer.getvalue()


def encode_mp3(audio: np.ndarray, sample_rate: int, bit_rate: int = 128) -> bytes:
    try:
        import lameenc
    except ImportError as error:  # pragma: no cover - only on broken installs
        raise RuntimeError("lameenc is required for MP3 output") from error

    encoder = lameenc.Encoder()
    encoder.set_bit_rate(bit_rate)
    encoder.set_in_sample_rate(sample_rate)
    encoder.set_channels(CHANNELS)
    encoder.set_quality(2)
    data = encoder.encode(to_pcm16(audio))
    data += encoder.flush()
    return bytes(data)


def encode_audio(audio: np.ndarray, sample_rate: int, fmt: str) -> tuple[bytes, str]:
    normalized = fmt.strip().lower()
    if normalized == "wav":
        return encode_wav(audio, sample_rate), "audio/wav"
    if normalized == "mp3":
        return encode_mp3(audio, sample_rate), "audio/mpeg"
    raise ValueError(f"unsupported audio format: {fmt}")
