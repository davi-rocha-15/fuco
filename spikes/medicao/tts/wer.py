# Inteligibilidade objetiva: transcreve com faster-whisper (small, pt) e calcula WER contra o texto.
import sys, re, unicodedata, glob
from faster_whisper import WhisperModel
def norm(s):
    s = unicodedata.normalize('NFKD', s.lower()); s = ''.join(c for c in s if not unicodedata.combining(c))
    return re.sub(r'[^a-z0-9 ]', ' ', s).split()
def wer(r, h):
    d = list(range(len(h)+1))
    for i, rw in enumerate(r, 1):
        p, d[0] = d[0], i
        for j, hw in enumerate(h, 1):
            p, d[j] = d[j], min(d[j]+1, d[j-1]+1, p+(rw != hw))
    return d[-1]/len(r)
ref = norm(open('texto.txt').read())
m = WhisperModel('small', device='cpu', compute_type='int8')
for f in sorted(glob.glob('out/*.wav')):
    segs, _ = m.transcribe(f, language='pt', beam_size=5)
    hyp = ' '.join(s.text for s in segs)
    print(f"{f}: WER={wer(ref, norm(hyp)):.3f} | {hyp.strip()}", flush=True)
