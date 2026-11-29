import pytest

from app.text import clean_text, split_text


def test_clean_text_normalizes_quotes_and_whitespace() -> None:
    assert clean_text("  “Hello   world”\n‘again’  ") == "\"Hello world\" 'again'"


def test_split_text_short_input_returns_single_chunk() -> None:
    assert split_text("Hello world.", max_chars=100, chunk_chars=50) == ["Hello world."]


def test_split_text_splits_sentences_and_respects_chunk_size() -> None:
    text = (
        "The quick brown fox jumps over the lazy dog. "
        "It was a bright cold day in April. "
        "The clocks were striking thirteen."
    )
    chunks = split_text(text, max_chars=500, chunk_chars=40)

    assert len(chunks) >= 2
    assert all(len(chunk) <= 40 for chunk in chunks)
    assert " ".join(chunks).replace(" ", "") == text.replace(" ", "")


def test_split_text_hard_splits_a_long_sentence() -> None:
    text = "word " * 30
    chunks = split_text(text.strip(), max_chars=500, chunk_chars=30)

    assert len(chunks) > 1
    assert all(len(chunk) <= 30 for chunk in chunks)


def test_split_text_rejects_too_long_input() -> None:
    with pytest.raises(ValueError, match="TTS_TEXT_TOO_LONG"):
        split_text("a" * 20, max_chars=10, chunk_chars=10)
