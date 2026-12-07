"""Local speech-to-text: GigaAM v3 (e2e RNN-T, punctuated Russian) on the GPU, OpenAI-compatible endpoint.

POST /v1/audio/transcriptions  (multipart: file, optional language — ignored, GigaAM is Russian)
GET  /health
Short audio (dictation) goes through in one pass; longer audio is cut at pauses with silero-vad
into pieces of at most MAX_CHUNK seconds, because GigaAM takes up to ~25 s per call.
"""
import os, subprocess, tempfile, time, logging
import numpy as np
import torch
import gigaam
from silero_vad import load_silero_vad, get_speech_timestamps
from fastapi import FastAPI, File, Form, UploadFile, HTTPException
import uvicorn

FFMPEG = os.environ.get("FFMPEG", "ffmpeg")
MODEL_ID = os.environ.get("STT_MODEL", "v3_e2e_rnnt")
HOST, PORT = os.environ.get("STT_HOST", "127.0.0.1"), int(os.environ.get("STT_PORT", "8091"))
SR, MAX_CHUNK = 16000, 22.0
log = logging.getLogger("stt"); logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")

model = gigaam.load_model(MODEL_ID)
model.eval()
dev = next(model.parameters()).device
vad = load_silero_vad()


def decode(data: bytes) -> np.ndarray:
    with tempfile.NamedTemporaryFile(delete=False, suffix=".bin") as f:
        f.write(data); src = f.name
    try:
        out = subprocess.run([FFMPEG, "-nostdin", "-loglevel", "error", "-i", src, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
                             capture_output=True, check=True).stdout
    except subprocess.CalledProcessError as e:
        raise HTTPException(400, "cannot decode audio: " + e.stderr.decode(errors="replace")[:300])
    finally:
        os.unlink(src)
    return np.frombuffer(out, dtype=np.float32).copy()


@torch.inference_mode()
def run(piece: np.ndarray) -> str:
    wav = torch.from_numpy(piece).to(dev, dtype=torch.float32).unsqueeze(0)
    length = torch.full([1], wav.shape[-1], device=dev)
    enc, enc_len = model.forward(wav, length)
    return model._decode(enc, enc_len, length)[0][0].strip()


def chunks(audio: np.ndarray):
    """Speech spans from silero-vad, merged up to MAX_CHUNK seconds; long spans are hard-split."""
    spans = get_speech_timestamps(torch.from_numpy(audio), vad, sampling_rate=SR, min_silence_duration_ms=300, speech_pad_ms=150)
    limit = int(MAX_CHUNK * SR)
    cur = None
    for s in spans:
        a, b = s["start"], s["end"]
        while b - a > limit:  # one very long span
            if cur: yield cur; cur = None
            yield (a, a + limit); a += limit
        if cur and b - cur[0] <= limit: cur = (cur[0], b)
        else:
            if cur: yield cur
            cur = (a, b)
    if cur: yield cur


def transcribe(audio: np.ndarray) -> str:
    if len(audio) <= MAX_CHUNK * SR:
        return run(audio)
    out = ""
    for a, b in chunks(audio):
        t = run(audio[a:b])
        if not t:
            continue
        if out and out[-1] not in ".!?…" and t[:1].isupper() and not t[:2].isupper():
            t = t[0].lower() + t[1:]  # a pause inside a sentence, not a new sentence
        out = (out + " " + t) if out else t
    return out


# warm-up so the memory this service needs is taken before the LLM sizes its KV cache
transcribe(np.zeros(SR * 3, dtype=np.float32))
log.info("STT ready: GigaAM %s on %s, %.0f MiB reserved", MODEL_ID, dev, torch.cuda.memory_reserved() / 2**20)

app = FastAPI()


@app.get("/health")
def health():
    return {"ok": True, "model": "gigaam-" + MODEL_ID, "reserved_mib": round(torch.cuda.memory_reserved() / 2**20)}


@app.post("/v1/audio/transcriptions")
async def transcriptions(file: UploadFile = File(...), language: str | None = Form(None), model_name: str | None = Form(None, alias="model")):
    t0 = time.time()
    audio = decode(await file.read())
    if len(audio) < 1600:
        return {"text": ""}
    text = transcribe(audio)
    log.info("%.1fs audio -> %d chars in %.2fs", len(audio) / SR, len(text), time.time() - t0)
    return {"text": text}


if __name__ == "__main__":
    uvicorn.run(app, host=HOST, port=PORT, log_level="warning")
