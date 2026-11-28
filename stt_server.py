import json
import os
import subprocess
import threading
import time
from collections import deque
from pathlib import Path
from vosk import Model, KaldiRecognizer, SetLogLevel

ROOT = Path(__file__).resolve().parent
MAX_BYTES = 1024 * 1024
MAX_SECONDS = 30
ORIGINS = frozenset(os.getenv("MIRA_ORIGINS", "https://mirvixstroycontrol.ru").split(","))
FORMATS = {"audio/webm": "matroska", "audio/mp4": "mov", "audio/ogg": "ogg"}
SetLogLevel(-1)
MODEL = Model(os.getenv("VOSK_MODEL_PATH", "/opt/models/vosk-model-small-ru-0.22"))
SLOT = threading.BoundedSemaphore(1)
RATE_LOCK = threading.Lock()
TIMES = deque()
MAX_PER_MIN = 12
ENDPOINT = "/api/public/mira/stt"

def respond(start, status, body, mime="application/json; charset=utf-8"):
    if isinstance(body, dict):
        body = json.dumps(body, ensure_ascii=False).encode("utf-8")
    start(status, [("Content-Type", mime), ("Content-Length", str(len(body))),
        ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff"),
        ("X-Frame-Options", "DENY"), ("Referrer-Policy", "no-referrer"),
        ("Permissions-Policy", "microphone=(self), camera=()"),
        ("X-Robots-Tag", "noindex, nofollow")])
    return [body]

def error(start, status, code):
    return respond(start, status, {"error": code})

def admit():
    with RATE_LOCK:
        now = time.monotonic()
        while TIMES and TIMES[0] <= now - 60:
            TIMES.popleft()
        if len(TIMES) >= MAX_PER_MIN:
            return False
        TIMES.append(now)
        return True

def transcribe(audio, fmt):
    result = subprocess.run(
        ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error",
         "-max_alloc", "67108864", "-protocol_whitelist", "pipe",
         "-threads", "1", "-f", fmt, "-i", "pipe:0", "-t", str(MAX_SECONDS),
         "-vn", "-sn", "-dn", "-ac", "1", "-ar", "16000",
         "-f", "s16le", "pipe:1"],
        input=audio, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        timeout=12, check=True)
    pcm = result.stdout
    if not pcm or len(pcm) > 16000 * 2 * (MAX_SECONDS + 1):
        return ""
    rec = KaldiRecognizer(MODEL, 16000)
    words = []
    for offset in range(0, len(pcm), 8000):
        if rec.AcceptWaveform(pcm[offset:offset + 8000]):
            words.append(json.loads(rec.Result()).get("text", ""))
    words.append(json.loads(rec.FinalResult()).get("text", ""))
    return " ".join(x.strip() for x in words if x.strip())[:600]

def app(env, start):
    path, method = env.get("PATH_INFO"), env.get("REQUEST_METHOD")
    if path in ("/", "/index.html", "/mira-voice.js") and method == "GET":
        name = "mira-voice.js" if path.endswith(".js") else "index.html"
        mime = "application/javascript; charset=utf-8" if name.endswith(".js") else "text/html; charset=utf-8"
        return respond(start, "200 OK", (ROOT / name).read_bytes(), mime)
    if path in ("/healthz", ENDPOINT) and method == "GET":
        return respond(start, "200 OK", {"ready": True, "language": "ru-RU"})
    if path != ENDPOINT:
        return error(start, "404 Not Found", "not_found")
    if method != "POST":
        return error(start, "405 Method Not Allowed", "method")
    if env.get("HTTP_ORIGIN") not in ORIGINS:
        return error(start, "403 Forbidden", "origin")
    if env.get("HTTP_SEC_FETCH_SITE") not in (None, "", "same-origin"):
        return error(start, "403 Forbidden", "origin")
    fmt = FORMATS.get(env.get("CONTENT_TYPE", "").split(";")[0].strip().lower())
    if not fmt:
        return error(start, "415 Unsupported Media Type", "format")
    try:
        length = int(env.get("CONTENT_LENGTH", ""))
    except ValueError:
        return error(start, "411 Length Required", "length")
    if length <= 0:
        return error(start, "400 Bad Request", "empty")
    if length > MAX_BYTES:
        return error(start, "413 Payload Too Large", "size")
    if not SLOT.acquire(blocking=False):
        return error(start, "429 Too Many Requests", "busy")
    try:
        if not admit():
            return error(start, "429 Too Many Requests", "limit")
        audio = env["wsgi.input"].read(length)
        if len(audio) != length:
            return error(start, "400 Bad Request", "incomplete")
        try:
            transcript = transcribe(audio, fmt)
        except (subprocess.SubprocessError, ValueError):
            return error(start, "422 Unprocessable Entity", "audio")
        except Exception:
            return error(start, "503 Service Unavailable", "recognition")
        if not transcript:
            return error(start, "422 Unprocessable Entity", "no_speech")
        return respond(start, "200 OK", {"text": transcript})
    finally:
        SLOT.release()
