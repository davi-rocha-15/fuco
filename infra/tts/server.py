"""Serviço de TTS da Fuçô (esqueleto da P02).

Só expõe GET /health. A síntese (Kokoro pf_dora principal, Piper cadu reserva) entra na Task P08.
Os modelos não são carregados aqui: o serviço fica leve até a P08.
"""
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/health":
            self.send_error(404)
            return
        body = json.dumps({
            "status": "ok",
            "primary": os.environ.get("TTS_PRIMARY", ""),
            "fallback": os.environ.get("TTS_FALLBACK", ""),
        }).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        print(json.dumps({"msg": fmt % args, "service": "tts"}))


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", 8000), Handler).serve_forever()
