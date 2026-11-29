from collections.abc import Sequence
from typing import Protocol

import numpy as np


class TTSEngine(Protocol):
    """Synchronous TTS engine.

    Implementations may load large models on first use; callers should invoke
    ``synthesize`` from a worker thread so the event loop stays responsive.
    """

    name: str
    model: str
    sample_rate: int

    @property
    def loaded(self) -> bool: ...

    def list_voices(self) -> Sequence[str]: ...

    def synthesize(
        self,
        text: str,
        *,
        voice: str | None,
        speed: float,
        language: str | None,
        instruct: str | None,
    ) -> tuple[np.ndarray, int]: ...
