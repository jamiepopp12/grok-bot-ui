"""Optional faster-whisper sidecar for Grok Bot UI.

The app launches this file with no arguments:

    python "<resources>/sidecar/faster_whisper_server.py"

It prefers, in order, the GROK_UI_PYTHON environment variable, then
%LOCALAPPDATA%\\Grok UI\\sidecar-venv\\Scripts\\python.exe, then py / python / python3
on PATH. CUDA is chosen from ctranslate2, not torch. CPU falls back to int8.
Newline-delimited JSON on stdin and stdout. The process stays up so the model stays warm.
"""

from __future__ import annotations

import base64
import json
import os
import site
import sys
from pathlib import Path

os.environ["HF_HUB_DISABLE_SYMLINKS_WARNING"] = "1"

# Match src/bots/popp-wake.ts keepWhisperSegment.
NO_SPEECH_MAX = 0.6
AVG_LOGPROB_MIN = -1.0


def emit(payload: dict) -> None:
    sys.stdout.write(json.dumps(payload) + "\n")
    sys.stdout.flush()


def add_nvidia_dlls() -> None:
    """Let Windows find cublas and cudnn shipped as pip packages."""
    roots: list[Path] = []
    try:
        roots.extend(Path(path) for path in site.getsitepackages())
    except Exception:
        pass
    try:
        user = site.getusersitepackages()
        if user:
            roots.append(Path(user))
    except Exception:
        pass
    exe = Path(sys.executable).resolve()
    roots.append(exe.parent.parent / "Lib" / "site-packages")
    seen: set[str] = set()
    for root in roots:
        for relative in ("nvidia/cublas/bin", "nvidia/cudnn/bin"):
            folder = root / relative
            if not folder.is_dir():
                continue
            key = str(folder)
            if key in seen:
                continue
            seen.add(key)
            try:
                os.add_dll_directory(key)
            except (AttributeError, OSError):
                pass
            os.environ["PATH"] = key + os.pathsep + os.environ.get("PATH", "")


def cuda_devices() -> int:
    try:
        import ctranslate2

        return int(ctranslate2.get_cuda_device_count())
    except Exception:
        return 0


def main() -> None:
    add_nvidia_dlls()
    try:
        from faster_whisper import WhisperModel
        import numpy as np
    except Exception as exc:  # noqa: BLE001
        emit({"ready": False, "error": str(exc)})
        return

    cuda = cuda_devices()
    if cuda > 0:
        device = "cuda"
        compute = "float16"
    else:
        device = "cpu"
        compute = "int8"
    model_name = os.environ.get("GROK_UI_WHISPER_MODEL", "small.en").strip() or "small.en"
    prompt = os.environ.get("GROK_UI_WHISPER_PROMPT", "Popp Bot").strip() or "Popp Bot"
    try:
        model = WhisperModel(model_name, device=device, compute_type=compute)
        # Compile the CUDA kernels once so the first real sentence is not the slow one.
        warmup, _info = model.transcribe(
            np.zeros(16000, dtype="float32"),
            language="en",
            beam_size=1,
            vad_filter=False,
            without_timestamps=True,
            condition_on_previous_text=False,
        )
        list(warmup)
    except Exception as exc:  # noqa: BLE001
        emit({"ready": False, "error": str(exc), "device": device, "model": model_name})
        return

    emit({"ready": True, "device": device, "model": model_name, "cuda": cuda})

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError:
            continue
        if req.get("cmd") == "shutdown":
            break
        if req.get("cmd") == "embed":
            # SpeechBrain ECAPA-TDNN. Official recipe:
            # https://huggingface.co/speechbrain/spkrec-ecapa-voxceleb
            # Not installed in this app. Import only when Jamie has approved it.
            emit({"id": req.get("id"), "ok": False, "error": "speechbrain-not-installed"})
            continue
        try:
            raw = base64.b64decode(req["pcm_b64"])
            audio = np.frombuffer(raw, dtype="<i2").astype("float32") / 32768.0
            segments, _info = model.transcribe(
                audio,
                language="en",
                beam_size=1,
                vad_filter=False,
                without_timestamps=True,
                condition_on_previous_text=False,
                initial_prompt=prompt,
            )
            kept = []
            for segment in segments:
                if segment.no_speech_prob > NO_SPEECH_MAX:
                    continue
                if segment.avg_logprob < AVG_LOGPROB_MIN:
                    continue
                piece = segment.text.strip()
                if piece:
                    kept.append(piece)
            text = " ".join(kept).strip()
            emit({"id": req.get("id"), "ok": True, "text": text})
        except Exception as exc:  # noqa: BLE001
            emit({"id": req.get("id"), "ok": False, "error": str(exc)})


if __name__ == "__main__":
    main()
