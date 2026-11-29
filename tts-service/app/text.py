import re

_WHITESPACE_RE = re.compile(r"\s+")
_SENTENCE_RE = re.compile(r"(?<=[.!?。！？])\s+")
_SMART_QUOTES = str.maketrans(
    {
        "‘": "'",
        "’": "'",
        "‚": "'",
        "‛": "'",
        "“": '"',
        "”": '"',
        "„": '"',
        "′": "'",
        "″": '"',
    }
)


def clean_text(text: str) -> str:
    """Normalize whitespace and quotes without dropping meaningful script."""

    value = text.translate(_SMART_QUOTES)
    value = value.replace("\x00", " ")
    value = _WHITESPACE_RE.sub(" ", value)
    return value.strip()


def split_text(text: str, *, max_chars: int, chunk_chars: int) -> list[str]:
    """Split text into chunks no longer than ``chunk_chars``.

    ``max_chars`` is the hard input limit; callers should validate it before
    invoking this helper.
    """

    cleaned = clean_text(text)
    if not cleaned:
        return []
    if len(cleaned) > max_chars:
        raise ValueError("TTS_TEXT_TOO_LONG")
    if len(cleaned) <= chunk_chars:
        return [cleaned]

    sentences = [part.strip() for part in _SENTENCE_RE.split(cleaned) if part.strip()]
    chunks: list[str] = []
    current = ""

    def flush() -> None:
        nonlocal current
        if current.strip():
            chunks.append(current.strip())
        current = ""

    for sentence in sentences:
        while len(sentence) > chunk_chars:
            if current:
                flush()
            cut = sentence.rfind(" ", 0, chunk_chars)
            if cut <= 0:
                cut = chunk_chars
            chunks.append(sentence[:cut].strip())
            sentence = sentence[cut:].strip()
        if not sentence:
            continue
        candidate = f"{current} {sentence}".strip() if current else sentence
        if len(candidate) <= chunk_chars:
            current = candidate
        else:
            flush()
            current = sentence
    flush()
    return chunks
