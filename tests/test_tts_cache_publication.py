"""A failed TTS stream must never become a cache hit on the next request."""

import asyncio
from pathlib import Path
from typing import Any

import edge_tts
import httpx
import pytest
from fastapi import HTTPException

from delector.routes import audio

PARTIAL = b"partial-audio" * 40
COMPLETE = b"complete-audio" * 40
FALLBACK = b"fallback-audio" * 40


def test_partial_stream_failure_does_not_poison_cache(monkeypatch, tmp_path: Path) -> None:
    calls = 0

    class SyntheticStream:
        async def save(self, path: str) -> None:
            nonlocal calls
            calls += 1
            if calls == 1:
                Path(path).write_bytes(PARTIAL)
                raise RuntimeError("stream disconnected after writing audio")
            Path(path).write_bytes(COMPLETE)

    class FailedProvider:
        async def __aenter__(self) -> "FailedProvider":
            return self

        async def __aexit__(self, *_args: Any) -> bool:
            return False

        async def get(self, *_args: Any, **_kwargs: Any) -> httpx.Response:
            return httpx.Response(503)

    monkeypatch.setattr(audio, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(edge_tts, "Communicate", lambda *_args, **_kwargs: SyntheticStream())
    monkeypatch.setattr(audio.httpx, "AsyncClient", lambda **_kwargs: FailedProvider())
    with pytest.raises(HTTPException) as error:
        asyncio.run(audio.generate_edge_tts_audio("Hallo Welt"))
    assert error.value.status_code == 500
    assert list(tmp_path.iterdir()) == [], "failed synthesis left cache artifacts"

    result = Path(asyncio.run(audio.generate_edge_tts_audio("Hallo Welt")))
    assert result.read_bytes() == COMPLETE
    assert calls == 2, "the second request must actually retry synthesis"
    assert list(tmp_path.iterdir()) == [result]
    assert asyncio.run(audio.generate_edge_tts_audio("Hallo Welt")) == str(result)
    assert calls == 2, "completed audio should remain cacheable"


def test_fallback_success_replaces_partial_primary_and_keeps_voice_marker(monkeypatch, tmp_path: Path) -> None:
    class SyntheticStream:
        async def save(self, path: str) -> None:
            Path(path).write_bytes(PARTIAL)
            raise RuntimeError("stream disconnected after writing audio")

    class WorkingProvider:
        async def __aenter__(self) -> "WorkingProvider":
            return self

        async def __aexit__(self, *_args: Any) -> bool:
            return False

        async def get(self, *_args: Any, **_kwargs: Any) -> httpx.Response:
            return httpx.Response(200, content=FALLBACK)

    monkeypatch.setattr(audio, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(edge_tts, "Communicate", lambda *_args, **_kwargs: SyntheticStream())
    monkeypatch.setattr(audio.httpx, "AsyncClient", lambda **_kwargs: WorkingProvider())
    first = asyncio.run(audio._serve_tts("Hallo Welt", "de-DE-KatjaNeural", "+0%"))
    result = Path(first.path)
    assert result.read_bytes() == FALLBACK
    assert first.headers["X-TTS-Voice-Honored"] == "0"
    assert set(tmp_path.iterdir()) == {result, Path(str(result) + ".novoice")}
    cached = asyncio.run(audio._serve_tts("Hallo Welt", "de-DE-KatjaNeural", "+0%"))
    assert cached.headers["X-TTS-Voice-Honored"] == "0"


def test_cancelled_stream_does_not_leave_a_cache_hit(monkeypatch, tmp_path: Path) -> None:
    class CancelledStream:
        async def save(self, path: str) -> None:
            Path(path).write_bytes(PARTIAL)
            raise asyncio.CancelledError

    monkeypatch.setattr(audio, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(edge_tts, "Communicate", lambda *_args, **_kwargs: CancelledStream())
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(audio.generate_edge_tts_audio("Hallo Welt"))
    assert list(tmp_path.iterdir()) == [], "cancellation left cache artifacts"


def test_concurrent_same_key_never_exposes_in_progress_audio(monkeypatch, tmp_path: Path) -> None:
    async def scenario() -> None:
        first_started = asyncio.Event()
        release_first = asyncio.Event()
        calls = 0

        class SyntheticStream:
            async def save(self, path: str) -> None:
                nonlocal calls
                calls += 1
                if calls == 1:
                    Path(path).write_bytes(PARTIAL)
                    first_started.set()
                    await release_first.wait()
                    Path(path).write_bytes(COMPLETE)
                else:
                    Path(path).write_bytes(FALLBACK)

        monkeypatch.setattr(audio, "AUDIO_CACHE_DIR", str(tmp_path))
        monkeypatch.setattr(edge_tts, "Communicate", lambda *_args, **_kwargs: SyntheticStream())
        first = asyncio.create_task(audio.generate_edge_tts_audio("Hallo Welt"))
        await first_started.wait()
        try:
            second = Path(await audio.generate_edge_tts_audio("Hallo Welt"))
            assert second.read_bytes() == FALLBACK
        finally:
            release_first.set()
            await first
        assert first.result() == str(second)
        assert second.read_bytes() == FALLBACK
        assert calls == 2
        assert list(tmp_path.iterdir()) == [second]

    asyncio.run(scenario())
