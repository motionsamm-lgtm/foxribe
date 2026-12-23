"""Listen again, in short windows, to every place where a reference word is missing. python bench/evidence.py <run>"""
import json, os, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / 'engine'), str(ROOT / 'bench')]
os.environ['USE_HUB_KERNELS'] = 'NO'
import numpy as np
import audio as A, bench, missing
clips = {c['id']: c for c in json.loads((bench.DATA / 'manifest.json').read_text(encoding='utf-8'))}
spots = []
for c in clips.values():
    if c['kind'] != 'turboscribe': continue
    for x in missing.cases(sys.argv[1], c):
        if spots and spots[-1]['clip'] == x['clip'] and abs(spots[-1]['start'] - x['start']) < .3: spots[-1]['word'] += ' ' + x['word']
        else: spots.append(x)
sound = {k: A.load(str(bench.DATA / clips[k]['audio'])) for k in {s['clip'] for s in spots}}
wins = [[A.cut(sound[s['clip']], max(0, s['start'] - p), s['end'] + p) for p in (1.2, 2.5, 5)] for s in spots]
from gpu import expose_nvidia_runtime
expose_nvidia_runtime()
from whisper_asr import Whisper
heard = [dict() for _ in spots]
for name in ('large-v3', 'large-v2', 'large-v3-turbo'):
    try: w = Whisper(name, beam=3)
    except Exception as e: print(name, 'not available', str(e)[:80]); continue
    for h, ws in zip(heard, wins): h[name] = [w.transcribe(x, 'en')['text'] for x in ws]
    w.close()
from qwen_asr_local import Qwen
q = Qwen(dict(language_name='English')); q.load_asr()
for h, ws in zip(heard, wins): h['qwen'] = [q.listen([x])[0]['text'] for x in ws]
for s, h in zip(spots, heard):
    x = sound[s['clip']][int(s['start'] * 16000):int(s['end'] * 16000)]
    print(f"\n## {s['clip']} {s['start']:.2f}-{s['end']:.2f} [{s['word']}] gap {s['end'] - s['start']:.2f}s rms {np.sqrt(np.mean(x**2)) if len(x) else 0:.3f}\n   TS: {s['ref']}")
    for k, v in h.items(): print(f'   {k:15}', ' | '.join(v[:2]))
