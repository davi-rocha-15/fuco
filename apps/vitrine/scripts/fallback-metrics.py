#!/usr/bin/env python3
"""Calcula size-adjust / ascent / descent das fontes de reserva (local("Roboto")) a partir dos arquivos de fonte.
Uso: fallback-metrics.py ROBOTO_REGULAR.ttf ROBOTO_BOLD.ttf   (precisa de fonttools e brotli; rodar só ao trocar as fontes)
size-adjust = largura média ponderada pelo texto real (políticas) da fonte da marca / a da reserva.
ascent/descent-override = métrica hhea da fonte da marca / size-adjust (a especificação aplica o override depois do size-adjust)."""
import sys, re, glob, collections
from fontTools.ttLib import TTFont
here = __file__.rsplit('/scripts/', 1)[0]
text = ''.join(open(p, encoding='utf-8').read() for p in glob.glob(here + '/../../docs/politicas/*.md'))
text = re.sub(r'[#*_`>\[\]()|-]', '', text)
freq = collections.Counter(c for c in text if c.strip())
def avg(font):
    cmap, hmtx, upm = font.getBestCmap(), font['hmtx'], font['head'].unitsPerEm
    tot = sum(n for c, n in freq.items() if ord(c) in cmap)
    return sum(hmtx[cmap[ord(c)]][0] * n for c, n in freq.items() if ord(c) in cmap) / tot / upm
def asc_desc(font):
    h, upm = font['hhea'], font['head'].unitsPerEm
    return h.ascent / upm, -h.descent / upm
reg, bold = TTFont(sys.argv[1]), TTFont(sys.argv[2])
web = {  # nome: (arquivo, reserva)
  'Anton 400': (here + '/fonts/anton-400.woff2', bold),
  'Barlow Condensed 600': (here + '/fonts/barlow-condensed-600.woff2', bold),
  'Barlow Condensed 800': (here + '/fonts/barlow-condensed-800.woff2', bold),
  'Barlow 400': (here + '/fonts/barlow-400.woff2', reg),
  'Barlow 600': (here + '/fonts/barlow-600.woff2', bold),
}
for nome, (arq, fb) in web.items():
    w = TTFont(arq)
    s = avg(w) / avg(fb)
    a, d = asc_desc(w)
    print(f'{nome:22s} size-adjust {s*100:6.1f}%  ascent {a/s*100:6.1f}%  descent {d/s*100:5.1f}%')
