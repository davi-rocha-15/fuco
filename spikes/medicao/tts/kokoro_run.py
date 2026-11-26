import sys, time, soundfile as sf, numpy as np
t0=time.time()
from kokoro import KPipeline
pipe = KPipeline(lang_code='p', repo_id='hexgrad/Kokoro-82M')
t1=time.time()
text=open('texto.txt').read().strip()
for voice in sys.argv[1:]:
    s=time.time()
    audio=np.concatenate([a.numpy() if hasattr(a,'numpy') else a for _,_,a in pipe(text, voice=voice, speed=1.0)])
    sf.write(f'out/kokoro_{voice}.wav', audio, 24000)
    e=time.time()-s
    print(f'{voice}: synth={e:.2f}s audio={len(audio)/24000:.2f}s rtf={e/(len(audio)/24000):.3f}', flush=True)
print(f'load={t1-t0:.2f}s')
