"""Optional faster-whisper sidecar for Grok Bot UI.

Newline-delimited JSON on stdin/stdout. CUDA when PyTorch can see a GPU,
otherwise CPU int8. The app works without this process.
"""

from __future__ import annotations

import base64
import json
import sys


def emit(payload: dict) -> None:
    sys.stdout.write(json.dumps(payload) + "\n")
    sys.stdout.flush()


def main() -> None:
    try:
        from faster_whisper import WhisperModel
        import numpy as np
    except Exception as exc:  # noqa: BLE001
        emit({"ready": False, "error": str(exc)})
        return

    device = "cpu"
    compute = "int8"
    try:
        import torch

        if torch.cuda.is_available():
            device = "cuda"
            compute = "float16"
    except Exception:
        pass

    model_name = "base.en"
    model = WhisperModel(model_name, device=device, compute_type=compute)
    emit({"ready": True, "device": device, "model": model_name})

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        if req.get("cmd") == "shutdown":
            break
        try:
            raw = base64.b64decode(req["pcm_b64"])
            audio = np.frombuffer(raw, dtype="<i2").astype("float32") / 32768.0
            segments, _info = model.transcribe(
                audio,
                language="en",
                vad_filter=True,
                beam_size=1,
                initial_prompt="Supreme Leader",
            )
            text = " ".join(segment.text.strip() for segment in segments).strip()
            emit({"id": req.get("id"), "ok": True, "text": text})
        except Exception as exc:  # noqa: BLE001
            emit({"id": req.get("id"), "ok": False, "error": str(exc)})


if __name__ == "__main__":
    main()
