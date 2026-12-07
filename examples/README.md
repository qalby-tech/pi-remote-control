# Speech servers

Two small OpenAI-compatible speech-to-text servers (`POST /v1/audio/transcriptions`, `GET /health`) for a machine with an NVIDIA GPU. Point [pi-transcribe](../packages/pi-transcribe) at `http://127.0.0.1:8091/v1/audio/transcriptions`.

| | Model | Good for |
|---|---|---|
| `stt-whisper/server.py` | Whisper large-v3-turbo (transformers) | Most languages |
| `stt-gigaam/server.py` | GigaAM v3 (Sber), with silero-vad for long audio | Russian, punctuated |

Both need ffmpeg on PATH (or `FFMPEG`), Python 3.11+, and PyTorch with CUDA.

```sh
python -m venv .venv && . .venv/bin/activate
pip install torch --index-url https://download.pytorch.org/whl/cu128
pip install fastapi "uvicorn[standard]" python-multipart numpy
pip install "transformers>=4.46" accelerate                              # Whisper
pip install "gigaam @ git+https://github.com/salute-developers/GigaAM.git" silero-vad soundfile   # GigaAM
python stt-whisper/server.py      # or stt-gigaam/server.py; STT_HOST / STT_PORT change the address
```
