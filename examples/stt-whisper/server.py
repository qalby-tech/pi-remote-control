"""Local speech-to-text: Whisper large-v3-turbo on the GPU, OpenAI-compatible endpoint.

POST /v1/audio/transcriptions  (multipart: file, optional language, optional prompt)
GET  /health
"""
import os, subprocess, tempfile, time, logging
import numpy as np
import torch
from fastapi import FastAPI, File, Form, UploadFile, HTTPException
from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor, pipeline
import uvicorn

FFMPEG = os.environ.get("FFMPEG", "ffmpeg")
MODEL_ID = os.environ.get("STT_MODEL", "openai/whisper-large-v3-turbo")
HOST, PORT = os.environ.get("STT_HOST", "127.0.0.1"), int(os.environ.get("STT_PORT", "8091"))
log = logging.getLogger("stt"); logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")

dev = "cuda:0"
model = AutoModelForSpeechSeq2Seq.from_pretrained(MODEL_ID, torch_dtype=torch.float16, low_cpu_mem_usage=True, attn_implementation="sdpa").to(dev)
proc = AutoProcessor.from_pretrained(MODEL_ID)
asr = pipeline("automatic-speech-recognition", model=model, tokenizer=proc.tokenizer,
               feature_extractor=proc.feature_extractor, torch_dtype=torch.float16, device=dev,
               chunk_length_s=30, batch_size=4)


def decode(data: bytes) -> np.ndarray:
    with tempfile.NamedTemporaryFile(delete=False, suffix=".bin") as f:
        f.write(data); src = f.name
    try:
        out = subprocess.run([FFMPEG, "-nostdin", "-loglevel", "error", "-i", src, "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
                             capture_output=True, check=True).stdout
    except subprocess.CalledProcessError as e:
        raise HTTPException(400, "cannot decode audio: " + e.stderr.decode(errors="replace")[:300])
    finally:
        os.unlink(src)
    return np.frombuffer(out, dtype=np.float32).copy()


def transcribe(audio: np.ndarray, language: str | None) -> str:
    kw = {"task": "transcribe"}
    if language: kw["language"] = language
    with torch.inference_mode():
        r = asr({"raw": audio, "sampling_rate": 16000}, generate_kwargs=kw, return_timestamps=len(audio) > 30 * 16000)
    torch.cuda.empty_cache()
    return r["text"].strip()


# warm-up so the memory this service needs is taken before the LLM sizes its KV cache
transcribe(np.zeros(16000 * 3, dtype=np.float32), None)
torch.cuda.empty_cache()
log.info("STT ready: %s, %.0f MiB reserved", MODEL_ID, torch.cuda.memory_reserved() / 2**20)

app = FastAPI()


@app.get("/health")
def health():
    return {"ok": True, "model": MODEL_ID, "reserved_mib": round(torch.cuda.memory_reserved() / 2**20)}


@app.post("/v1/audio/transcriptions")
async def transcriptions(file: UploadFile = File(...), language: str | None = Form(None), model: str | None = Form(None)):
    t0 = time.time()
    audio = decode(await file.read())
    if len(audio) < 1600:
        return {"text": ""}
    text = transcribe(audio, language or None)
    log.info("%.1fs audio -> %d chars in %.2fs", len(audio) / 16000, len(text), time.time() - t0)
    return {"text": text}


if __name__ == "__main__":
    uvicorn.run(app, host=HOST, port=PORT, log_level="warning")
