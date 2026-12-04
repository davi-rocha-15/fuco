"""Testes do serviço de TTS com a engine falsa (TTS_TEST_FAKE=1). Só biblioteca padrão.

  python3 -I infra/tts/test_server.py
"""
import base64
import json
import os
import socket
import subprocess
import sys
import threading
import time
import unittest
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


class ServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.port = free_port()
        env = {**os.environ, "TTS_TEST_FAKE": "1", "TTS_PORT": str(cls.port), "TTS_PRIMARY": "fake:ok", "TTS_FALLBACK": "", "TTS_NICE": "0"}
        cls.proc = subprocess.Popen([sys.executable, "-I", os.path.join(HERE, "server.py")], env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        for _ in range(100):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{cls.port}/health", timeout=1)
                return
            except OSError:
                time.sleep(0.1)
        raise RuntimeError("servidor não subiu")

    @classmethod
    def tearDownClass(cls):
        cls.proc.kill()
        cls.proc.wait()
        cls.proc.stdout.close()

    def post(self, body, raw=None):
        data = raw if raw is not None else json.dumps(body).encode()
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}/synthesize", data=data, method="POST", headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=40) as r:
                return r.status, dict(r.headers), r.read()
        except urllib.error.HTTPError as e:
            with e:
                return e.code, dict(e.headers), e.read()

    def synth(self, voice="ok", text="olá", timeout_ms=10_000):
        return self.post({"engine": "fake", "voice": voice, "text": text, "timeoutMs": timeout_ms})

    def test_sintese_devolve_wav_e_duracao(self):
        st, h, body = self.synth()
        self.assertEqual(st, 200)
        self.assertEqual(h["Content-Type"], "audio/wav")
        self.assertEqual(body[:4], b"RIFF")
        self.assertEqual(h["X-Duration-Ms"], "1000")
        self.assertEqual(h["X-Engine"], "fake")

    def test_validacao(self):
        cases = [
            ({"engine": "fake", "voice": "ok", "text": "   "}, "empty_text"),
            ({"engine": "fake", "voice": "ok", "text": "a" * 5001}, "text_too_long"),
            ({"engine": "espeak", "voice": "ok", "text": "oi"}, "unknown_engine"),
            ({"engine": "piper", "voice": "pt_BR-faber-medium", "text": "oi"}, "unknown_voice"),
            ({"engine": "kokoro", "voice": "../../etc/passwd", "text": "oi"}, "unknown_voice"),
            ({"engine": "fake", "voice": "ok"}, "invalid_request"),
            ({"engine": "fake", "voice": "ok", "text": "oi", "timeoutMs": 10}, "invalid_request"),
        ]
        for body, err in cases:
            st, _, b = self.post(body)
            self.assertEqual((st, json.loads(b)["error"]), (400, err), body)
        st, _, b = self.post(None, raw=b"{nao json")
        self.assertEqual((st, json.loads(b)["error"]), (400, "invalid_request"))

    def test_timeout_mata_o_worker_e_a_fila_anda(self):
        t0 = time.time()
        st, _, b = self.synth("slow", timeout_ms=1500)
        self.assertEqual((st, json.loads(b)["error"]), (504, "timeout"))
        self.assertLess(time.time() - t0, 5)
        st, _, _ = self.synth()
        self.assertEqual(st, 200)

    def test_worker_que_morre_vira_500_e_o_proximo_funciona(self):
        st, _, b = self.synth("crash")
        self.assertEqual((st, json.loads(b)["error"]), (500, "worker_crashed"))
        self.assertEqual(self.synth()[0], 200)

    def test_erro_da_engine_vira_500(self):
        st, _, b = self.synth("fail")
        self.assertEqual((st, json.loads(b)["error"]), (500, "synthesis_failed"))
        self.assertEqual(self.synth()[0], 200)

    def test_uma_por_vez_e_quem_espera_demais_leva_503(self):
        results = {}

        def slow():
            results["slow"] = self.synth("slow", timeout_ms=3000)[0]

        t = threading.Thread(target=slow)
        t.start()
        time.sleep(0.5)
        st, _, b = self.synth(timeout_ms=1000)  # a fila está ocupada pelo "slow" por ~3 s
        t.join()
        self.assertEqual((st, json.loads(b)["error"]), (503, "queue_timeout"))
        self.assertEqual(results["slow"], 504)

    def test_espera_na_fila_e_depois_roda(self):
        out = []
        ts = [threading.Thread(target=lambda: out.append(self.synth("big", timeout_ms=20_000)[0])) for _ in range(3)]
        for t in ts:
            t.start()
        for t in ts:
            t.join()
        self.assertEqual(out, [200, 200, 200])

    def test_unload_solta_a_engine_e_a_proxima_sintese_recarrega(self):
        self.assertEqual(self.synth()[0], 200)
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/health", timeout=3) as r:
            self.assertEqual(json.load(r)["loaded"], "fake")
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}/unload", data=b"", method="POST")
        with urllib.request.urlopen(req, timeout=10) as r:
            self.assertEqual(json.load(r), {"unloaded": "fake"})
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/health", timeout=3) as r:
            self.assertIsNone(json.load(r)["loaded"])
        with urllib.request.urlopen(req, timeout=10) as r:
            self.assertEqual(json.load(r), {"unloaded": None})
        self.assertEqual(self.synth()[0], 200)

    def test_health(self):
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/health", timeout=3) as r:
            j = json.load(r)
        self.assertEqual(j["status"], "ok")
        self.assertEqual(j["primary"], "fake:ok")

    def test_speed_e_timings(self):
        st, h, body = self.post({"engine": "fake", "voice": "ok", "text": "Na Shopee, tá barato.", "speed": 1.25, "timings": True})
        self.assertEqual(st, 200)
        self.assertEqual(h["Content-Type"], "application/json")
        j = json.loads(body)
        self.assertEqual(j["timing"], "estimated")
        self.assertEqual(base64.b64decode(j["wav"])[:4], b"RIFF")
        self.assertEqual(h["X-Duration-Ms"], "800")  # 1000 ms / 1.25
        self.assertEqual([w["text"] for w in j["words"]], ["Na", "Shopee,", "tá", "barato."])
        self.assertEqual(j["words"][0]["startMs"], 0)
        self.assertLessEqual(j["words"][-1]["endMs"], 800)
        # Sem "timings": WAV puro, como antes.
        st, h, body = self.post({"engine": "fake", "voice": "ok", "text": "olá", "speed": 1.0})
        self.assertEqual((st, h["Content-Type"], body[:4]), (200, "audio/wav", b"RIFF"))

    def test_speed_fora_da_faixa(self):
        for sp in (0.5, 2.0, "1", True):
            st, _, body = self.post({"engine": "fake", "voice": "ok", "text": "olá", "speed": sp})
            self.assertEqual((st, json.loads(body)["error"]), (400, "invalid_request"), sp)
        st, _, body = self.post({"engine": "fake", "voice": "ok", "text": "olá", "timings": "sim"})
        self.assertEqual(st, 400)


sys.path.insert(0, HERE)
import server  # noqa: E402  (só funções puras; não sobe nada)


class WordTimingTest(unittest.TestCase):
    PS = "na ʃopˈi, tˈa."

    def test_kokoro_words_pelo_pred_dur(self):
        # <bos> 4 quadros, cada fonema 2 quadros (50 ms), <eos> 1.
        pd = [4] + [2] * len(self.PS) + [1]
        got = server.kokoro_words("Na Shopee, tá.", self.PS, set(self.PS), pd, 1000)
        self.assertEqual(got, [
            {"text": "Na", "startMs": 1100, "endMs": 1200},
            {"text": "Shopee,", "startMs": 1250, "endMs": 1500},
            {"text": "tá.", "startMs": 1600, "endMs": 1750},
        ])

    def test_kokoro_words_fonema_fora_do_vocab_e_descartado(self):
        vocab = set(self.PS) - {"ˈ"}
        pd = [4] + [2] * (len(self.PS) - 2) + [1]
        got = server.kokoro_words("Na Shopee, tá.", self.PS, vocab, pd, 0)
        self.assertEqual([(w["startMs"], w["endMs"]) for w in got], [(100, 200), (250, 450), (550, 650)])

    def test_kokoro_words_nao_bate_devolve_none(self):
        pd = [4] + [2] * len(self.PS) + [1]
        self.assertIsNone(server.kokoro_words("Na Shopee tá mesmo.", self.PS, set(self.PS), pd, 0))
        self.assertIsNone(server.kokoro_words("Na Shopee, tá.", self.PS, set(self.PS), pd[:-1], 0))

    def test_estimate_words(self):
        got = server.estimate_words("um dois, três", 0, 1300)
        self.assertEqual([w["text"] for w in got], ["um", "dois,", "três"])
        self.assertEqual(got[0]["startMs"], 0)
        self.assertEqual(got[-1]["endMs"], 1300)
        self.assertTrue(all(a["endMs"] <= b["startMs"] for a, b in zip(got, got[1:])))


if __name__ == "__main__":
    unittest.main(verbosity=2)
