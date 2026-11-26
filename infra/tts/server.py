"""Serviço de TTS da Fuçô (Task P08). Ver docs/integrations/tts.md.

Só na rede interna do Docker (sem porta publicada); quem chama é o Core.

  GET  /health      -> {"status":"ok", "primary", "fallback", "ready": {...}, "loaded": engine|null}
  POST /synthesize  {"engine","voice","text","timeoutMs","speed"?,"timings"?} -> 200 audio/wav
                    (com "timings": true -> 200 JSON {"wav": base64, "words": [{text,startMs,endMs}], "timing": "tts"|"estimated"})
  POST /unload      -> {"unloaded": engine|null}  (P09: solta o modelo antes do render; espera a fila)
                    (cabeçalhos X-Engine, X-Voice, X-Duration-Ms, X-Synth-Ms, X-Load-Ms)
                    400 invalid_request|empty_text|text_too_long|unknown_engine|unknown_voice
                    503 models_not_ready|queue_timeout · 504 timeout · 500 synthesis_failed|worker_crashed

Regras:
- Uma síntese por vez (trava global = fila). Quem espera mais que o próprio timeout leva 503.
- Cada engine roda num subprocesso (`nice 10`). No timeout o subprocesso é morto: a fila anda e a
  memória volta. Só UMA engine fica carregada por vez (Kokoro ~1,6 GB, Piper ~0,25 GB; limite 2 GB).
- Modelos baixados no boot para /models (volume), em segundo plano; depois o worker roda offline.
- O log nunca tem o texto da narração.

Uso interno: NÃO distribuir esta imagem (espeak-ng e piper-tts são GPLv3).
"""
import base64
import io
import json
import multiprocessing as mp
import os
import re
import sys
import threading
import time
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("TTS_PORT", "8000"))
PIPER_DIR = os.environ.get("PIPER_VOICES_DIR", "/models/piper")
KOKORO_REPO = "hexgrad/Kokoro-82M"
MAX_TEXT = 5000
MAX_BODY = 64 * 1024
MAX_TIMEOUT_MS = 180_000
# Ritmo (P10): 1.0 = padrão da engine. Faixa conservadora para não distorcer a voz.
MIN_SPEED = 0.7
MAX_SPEED = 1.4
NICE = int(os.environ.get("TTS_NICE", "10"))
TEST_FAKE = os.environ.get("TTS_TEST_FAKE") == "1"

# Só vozes com licença conferida (docs/integrations/tts.md). faber/jeff ficam de fora.
VOICES = {
    "kokoro": {"pf_dora", "pm_alex", "pm_santa"},
    "piper": {"pt_BR-cadu-medium"},
}
if TEST_FAKE:
    VOICES["fake"] = {"ok", "slow", "crash", "fail", "big"}


def log(**kw):
    print(json.dumps({"service": "tts", "ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"), **kw}), flush=True)


def parse_spec(raw):
    m = re.fullmatch(r"([a-z]+):([A-Za-z0-9_-]{1,64})", (raw or "").strip())
    return (m.group(1), m.group(2)) if m else None


# ---------------------------------------------------------------------------------------------
# Download dos modelos (processo principal, sem carregar nada na memória).

READY = {}  # (engine, voice) -> True | "erro"
READY_LOCK = threading.Lock()


def prefetch(engine, voice):
    t0 = time.time()
    try:
        if engine == "kokoro":
            from huggingface_hub import hf_hub_download

            for f in ("config.json", "kokoro-v1_0.pth", f"voices/{voice}.pt"):
                hf_hub_download(KOKORO_REPO, f)
        elif engine == "piper":
            from pathlib import Path

            from piper.download_voices import download_voice

            Path(PIPER_DIR).mkdir(parents=True, exist_ok=True)
            if not os.path.exists(os.path.join(PIPER_DIR, f"{voice}.onnx")):
                download_voice(voice, Path(PIPER_DIR))
        status = True
    except Exception as e:  # noqa: BLE001 - registra e segue; a engine fica "não pronta"
        status = f"{type(e).__name__}"
    with READY_LOCK:
        READY[(engine, voice)] = status
    log(event="tts.prefetch", engine=engine, voice=voice, ok=status is True, error=None if status is True else status,
        ms=int((time.time() - t0) * 1000))


def prefetch_all():
    specs = []
    for k in ("TTS_PRIMARY", "TTS_FALLBACK"):
        s = parse_spec(os.environ.get(k, ""))
        if s and s[0] in VOICES and s[1] in VOICES[s[0]] and s not in specs:
            specs.append(s)
    for s in specs:
        if s[0] == "fake":
            with READY_LOCK:
                READY[s] = True
        else:
            prefetch(*s)


def is_ready(engine, voice):
    if engine == "fake":
        return True
    with READY_LOCK:
        st = READY.get((engine, voice))
    if st is True:
        return True
    if st is None and voice in VOICES.get(engine, ()):
        # Voz permitida mas fora do .env (ex.: pm_alex): baixa agora, no máximo uma vez.
        with READY_LOCK:
            if (engine, voice) in READY:
                return READY[(engine, voice)] is True
            READY[(engine, voice)] = "baixando"
        threading.Thread(target=prefetch, args=(engine, voice), daemon=True).start()
    return False


# ---------------------------------------------------------------------------------------------
# Worker (subprocesso): carrega a engine uma vez e sintetiza o que chegar pelo Pipe.


def to_wav(samples_int16_bytes, sample_rate):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sample_rate)
        w.writeframes(samples_int16_bytes)
    return buf.getvalue()


# ---------------------------------------------------------------------------------------------
# Tempo por palavra (P10). Puro: testado sem torch em test_server.py.

# Kokoro: cada quadro do pred_dur = 600 amostras a 24 kHz = 25 ms (comentário de join_timestamps em
# kokoro/pipeline.py 0.9.4: "Multiply by 600 to go from pred_dur frames to sample_rate 24000").
KOKORO_FRAME_MS = 25
WORD_RE = re.compile(r"[^\W_]", re.UNICODE)
PUNCT = set(';:,.!?¡¿—…"«»“”()-')


def spoken_words(text):
    """Palavras do texto (pedaços separados por espaço que têm letra ou dígito)."""
    return [w for w in text.split() if WORD_RE.search(w)]


def estimate_words(text, start_ms, end_ms):
    """Tempo proporcional ao tamanho de cada palavra (quando a engine não dá tempos)."""
    ws = spoken_words(text)
    if not ws:
        return []
    total = sum(len(w) for w in ws) + len(ws) - 1  # 1 "letra" de pausa entre palavras
    span = max(0, end_ms - start_ms)
    out, acc = [], 0
    for w in ws:
        a = start_ms + round(acc * span / total)
        acc += len(w)
        out.append({"text": w, "startMs": int(a), "endMs": int(start_ms + round(acc * span / total))})
        acc += 1
    return out


def kokoro_words(graphemes, phonemes, vocab, pred_dur, offset_ms):
    """Tempos das palavras de um pedaço do Kokoro a partir do pred_dur (duração de cada fonema).

    O KModel descarta fonema fora do vocab; o pred_dur tem [<bos>, fonemas..., <eos>]. As palavras dos
    fonemas são separadas por espaço (espeak-ng). Se o número de palavras não bate com o do texto,
    devolve None (quem chama estima).
    """
    kept = [c for c in phonemes if c in vocab]
    if len(pred_dur) != len(kept) + 2:
        return None
    ws = spoken_words(graphemes)
    t = offset_ms + pred_dur[0] * KOKORO_FRAME_MS
    spans, cur = [], None
    for c, d in zip(kept, pred_dur[1:-1]):
        a, t = t, t + d * KOKORO_FRAME_MS
        if c == " ":
            cur = None
            continue
        if c in PUNCT:
            continue  # pontuação: a pausa não entra na palavra
        if cur is None:
            cur = [a, t]
            spans.append(cur)
        else:
            cur[1] = t
    if len(spans) != len(ws):
        return None
    return [{"text": w, "startMs": int(a), "endMs": int(b)} for w, (a, b) in zip(ws, spans)]


class KokoroEngine:
    last_load_ms = 0

    def __init__(self):
        from kokoro import KPipeline

        self.pipe = KPipeline(lang_code="p", repo_id=KOKORO_REPO)

    def synth(self, voice, text, speed=1.0):
        import numpy as np

        # `speed` é parâmetro de KPipeline.__call__ (kokoro 0.9.4, kokoro/pipeline.py).
        parts, words, exact, t_ms = [], [], True, 0
        vocab = self.pipe.model.vocab
        for r in self.pipe(text, voice=voice, speed=speed):
            a = r.audio
            a = a.numpy() if hasattr(a, "numpy") else np.asarray(a)
            dur_ms = len(a) * 1000 / 24000
            pd = r.pred_dur
            got = kokoro_words(r.graphemes, r.phonemes, vocab, pd.tolist(), t_ms) if pd is not None else None
            if got is None:
                exact = False
                got = estimate_words(r.graphemes, t_ms, t_ms + dur_ms)
            words += got
            parts.append(a)
            t_ms += dur_ms
        if not parts:
            raise RuntimeError("sem áudio")
        audio = np.clip(np.concatenate(parts), -1.0, 1.0)
        return to_wav((audio * 32767).astype("<i2").tobytes(), 24000), words, "tts" if exact else "estimated"


class PiperEngine:
    def __init__(self):
        self.voices = {}
        self.last_load_ms = 0

    def synth(self, voice, text, speed=1.0):
        from piper import PiperVoice, SynthesisConfig

        if voice not in self.voices:
            t0 = time.time()
            self.voices[voice] = PiperVoice.load(os.path.join(PIPER_DIR, f"{voice}.onnx"))
            self.last_load_ms = int((time.time() - t0) * 1000)
        v = self.voices[voice]
        # length_scale: "< 1 is faster, > 1 is slower" (piper/config.py, SynthesisConfig, piper-tts 1.8.0).
        cfg = SynthesisConfig(length_scale=(v.config.length_scale or 1.0) / speed) if speed != 1.0 else None
        buf = io.BytesIO()
        with wave.open(buf, "wb") as w:
            v.synthesize_wav(text, w, syn_config=cfg)
        wav = buf.getvalue()
        # A voz cadu não tem saída de alinhamento: tempo das palavras estimado.
        return wav, estimate_words(text, 0, wav_duration_ms(wav)), "estimated"


class FakeEngine:
    """Só com TTS_TEST_FAKE=1 (testes do serviço)."""

    last_load_ms = 0

    def synth(self, voice, text, speed=1.0):
        if voice == "slow":
            time.sleep(30)
        if voice == "crash":
            os._exit(9)
        if voice == "fail":
            raise RuntimeError("falha de teste")
        n = round((24000 if voice != "big" else 24000 * 5) / speed)
        wav = to_wav(b"\x01\x00" * n, 24000)
        return wav, estimate_words(text, 0, wav_duration_ms(wav)), "estimated"


def worker_main(engine, conn):
    try:
        os.nice(NICE)
    except OSError:
        pass
    os.environ["HF_HUB_OFFLINE"] = "1"  # modelos já baixados no boot: nada de rede no worker
    t0 = time.time()
    try:
        eng = {"kokoro": KokoroEngine, "piper": PiperEngine, "fake": FakeEngine}[engine]()
    except Exception as e:  # noqa: BLE001
        conn.send(("err", "load_failed", type(e).__name__))
        return
    load_ms = int((time.time() - t0) * 1000)
    while True:
        try:
            voice, text, speed = conn.recv()
        except EOFError:
            return
        t1 = time.time()
        try:
            eng.last_load_ms = 0
            wav, words, timing = eng.synth(voice, text, speed)
            lazy = eng.last_load_ms  # Piper carrega a voz no primeiro uso
            conn.send(("ok", wav, int((time.time() - t1) * 1000) - lazy, load_ms + lazy, words, timing))
        except Exception as e:  # noqa: BLE001
            conn.send(("err", "synthesis_failed", type(e).__name__))
        load_ms = 0


class Worker:
    def __init__(self, engine):
        ctx = mp.get_context("spawn")
        self.engine = engine
        self.conn, child = ctx.Pipe()
        self.proc = ctx.Process(target=worker_main, args=(engine, child), daemon=True)
        self.proc.start()
        child.close()

    def kill(self):
        if self.proc.is_alive():
            self.proc.kill()
        self.proc.join(5)
        self.conn.close()


SYNTH_LOCK = threading.Lock()
STATE = {"worker": None}


def synthesize(engine, voice, text, timeout_s, speed=1.0):
    """Roda com a trava na mão. Devolve (status, payload)."""
    w = STATE["worker"]
    if w is not None and (w.engine != engine or not w.proc.is_alive()):
        # Uma engine carregada por vez: troca de engine descarrega a outra.
        w.kill()
        STATE["worker"] = w = None
    if w is None:
        STATE["worker"] = w = Worker(engine)
    w.conn.send((voice, text, speed))
    if not w.conn.poll(timeout_s):
        w.kill()
        STATE["worker"] = None
        return 504, {"error": "timeout"}
    try:
        msg = w.conn.recv()
    except (EOFError, OSError):
        w.kill()
        STATE["worker"] = None
        return 500, {"error": "worker_crashed"}
    if msg[0] == "ok":
        return 200, {"wav": msg[1], "synth_ms": msg[2], "load_ms": msg[3], "words": msg[4], "timing": msg[5]}
    if msg[1] == "load_failed":
        w.kill()
        STATE["worker"] = None
    return 500, {"error": msg[1], "detail": msg[2]}


def wav_duration_ms(b):
    with wave.open(io.BytesIO(b), "rb") as w:
        return int(round(w.getnframes() * 1000 / w.getframerate()))


# ---------------------------------------------------------------------------------------------
# HTTP


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _json(self, status, obj):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path != "/health":
            return self._json(404, {"error": "not_found"})
        w = STATE["worker"]
        with READY_LOCK:
            ready = {f"{e}:{v}": (st is True) for (e, v), st in READY.items()}
        self._json(200, {
            "status": "ok",
            "primary": os.environ.get("TTS_PRIMARY", ""),
            "fallback": os.environ.get("TTS_FALLBACK", ""),
            "ready": ready,
            "loaded": w.engine if w is not None and w.proc.is_alive() else None,
        })

    def do_POST(self):
        if self.path == "/unload":
            return self._unload()
        if self.path != "/synthesize":
            return self._json(404, {"error": "not_found"})
        try:
            n = int(self.headers.get("Content-Length") or "0")
            if n <= 0 or n > MAX_BODY:
                raise ValueError
            req = json.loads(self.rfile.read(n))
            engine, voice, text = req["engine"], req["voice"], req["text"]
            timeout_ms = int(req.get("timeoutMs", 60_000))
            if not all(isinstance(x, str) for x in (engine, voice, text)) or not (1000 <= timeout_ms <= MAX_TIMEOUT_MS):
                raise ValueError
            speed = req.get("speed", 1.0)
            if isinstance(speed, bool) or not isinstance(speed, (int, float)) or not (MIN_SPEED <= speed <= MAX_SPEED):
                raise ValueError
            speed = float(speed)
            timings = req.get("timings", False)
            if not isinstance(timings, bool):
                raise ValueError
        except (ValueError, KeyError, TypeError, json.JSONDecodeError):
            return self._json(400, {"error": "invalid_request"})
        text = text.strip()
        if not text:
            return self._json(400, {"error": "empty_text"})
        if len(text) > MAX_TEXT:
            return self._json(400, {"error": "text_too_long"})
        if engine not in VOICES:
            return self._json(400, {"error": "unknown_engine"})
        if voice not in VOICES[engine]:
            return self._json(400, {"error": "unknown_voice"})
        if not is_ready(engine, voice):
            return self._json(503, {"error": "models_not_ready"})

        t0 = time.time()
        timeout_s = timeout_ms / 1000
        if not SYNTH_LOCK.acquire(timeout=timeout_s):
            log(event="tts.queue_timeout", engine=engine, voice=voice)
            return self._json(503, {"error": "queue_timeout"})
        try:
            waited = time.time() - t0
            status, out = synthesize(engine, voice, text, max(1.0, timeout_s - waited), speed)
        finally:
            SYNTH_LOCK.release()

        base = dict(engine=engine, voice=voice, speed=speed, chars=len(text), queue_ms=int(waited * 1000))
        if status != 200:
            log(event="tts.error", status=status, error=out["error"], detail=out.get("detail"), **base)
            return self._json(status, {"error": out["error"]})
        wav = out["wav"]
        dur = wav_duration_ms(wav)
        log(event="tts.synth", duration_ms=dur, synth_ms=out["synth_ms"], load_ms=out["load_ms"], timing=out["timing"], **base)
        body = wav
        ctype = "audio/wav"
        if timings:
            body = json.dumps({"wav": base64.b64encode(wav).decode(), "words": out["words"], "timing": out["timing"]}).encode()
            ctype = "application/json"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Engine", engine)
        self.send_header("X-Voice", voice)
        self.send_header("X-Duration-Ms", str(dur))
        self.send_header("X-Synth-Ms", str(out["synth_ms"]))
        self.send_header("X-Load-Ms", str(out["load_ms"]))
        self.end_headers()
        self.wfile.write(body)

    def _unload(self):
        # Entra na mesma trava das sínteses: nunca mata uma síntese no meio.
        if not SYNTH_LOCK.acquire(timeout=MAX_TIMEOUT_MS / 1000):
            return self._json(503, {"error": "queue_timeout"})
        try:
            w = STATE["worker"]
            engine = w.engine if w is not None and w.proc.is_alive() else None
            if w is not None:
                w.kill()
                STATE["worker"] = None
        finally:
            SYNTH_LOCK.release()
        log(event="tts.unload", engine=engine)
        return self._json(200, {"unloaded": engine})

    def log_message(self, fmt, *args):
        pass  # o log de acesso fica de fora; os eventos acima já registram o que importa


def main():
    threading.Thread(target=prefetch_all, daemon=True).start()
    srv = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    srv.daemon_threads = True
    log(event="tts.start", port=PORT, primary=os.environ.get("TTS_PRIMARY", ""), fallback=os.environ.get("TTS_FALLBACK", ""))
    srv.serve_forever()


if __name__ == "__main__":
    main()
