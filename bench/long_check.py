"""Checks one long result: python bench/long_check.py <result.json> <audio> <reference.txt>
Missing sections, speech without words, and word times near the start and the end against an independent small model."""
import json, os, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / 'engine'), str(ROOT / 'bench')]
os.environ.setdefault('HF_HOME', str(ROOT / 'models/hf')); os.environ['HF_HUB_OFFLINE'] = '1'
import numpy as np
import audio as A, bench, merge as M
r = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8')); words = [w for c in r['chunks'] for w in c['words']]
sound = A.load(sys.argv[2]); total = len(sound) / A.SR
ref = bench.words_of(Path(sys.argv[3]).read_text(encoding='utf-8')); hyp = bench.words_of(' '.join(w['text'] for w in words))
print(f'{total / 60:.1f} min, {len(words)} words, took {r.get("seconds", 0) / 60:.1f} min; last word ends {words[-1]["end"]:.1f} s of {total:.1f} s')
ops = bench.forgive_spacing(bench.align(ref, hyp), ref, hyp); n = {k: sum(o[0] == k for o in ops) for k in 'SDI'}
run = best = 0
for o in ops:
    run = run + 1 if o[0] == 'D' else 0; best = max(best, run)
print(f'against the reference: {100 * sum(n.values()) / len(ref):.2f}% different, {n}; longest missing stretch {best} words')
clip = dict(ref=str(Path(sys.argv[3]).resolve()), audio=str(Path(sys.argv[2]).resolve())); t = bench.trust(r['chunks'], clip)
print(bench.trust_line([dict(trust=t)]))
order = sum(b['start'] < a['start'] - .02 for a, b in zip(words, words[1:])); print('words out of time order:', order)
regions = A.speech_regions(sound); w = sorted((x['start'], x['end']) for x in words); gaps = []
for a, b in regions:
    at = a
    for s, e in w:
        if e <= at: continue
        if s >= b: break
        if s - at >= 1: gaps.append((round(at, 1), round(s, 1)))
        at = max(at, e)
    if b - at >= 1: gaps.append((round(at, 1), round(b, 1)))
marked = [x[k] for x in words for k in ('missed_at', 'missed_before_at') if x.get(k)]
silent = [g for g in gaps if not any(m[0] < g[1] and m[1] > g[0] for m in marked)]
print(f'detected speech of 1 s or more without words: {len(gaps)}, of which without a mark: {len(silent)}', silent[:8])
from gpu import expose_nvidia_runtime
expose_nvidia_runtime()
from faster_whisper import WhisperModel
from faster_whisper.utils import _MODELS
model = WhisperModel('turbo', device='cuda', compute_type='int8_float16')
for name, a in (('first 2 minutes', 0), ('middle', total / 2 - 60), ('last 2 minutes', total - 120)):
    segs, _ = model.transcribe(sound[int(a * A.SR):int((a + 120) * A.SR)], language='en', word_timestamps=True)
    other = [dict(k=M.key(x.word), s=x.start + a) for s in segs for x in s.words]; mine = [x for x in words if a <= x['start'] < a + 120]
    d = [mine[i]['start'] - other[j]['s'] for i, j in M.matches([M.key(x['text']) for x in mine], [x['k'] for x in other]) if i is not None and j is not None]
    print(f'{name}: {len(d)} words, middle difference {1000 * np.median(d):+.0f} ms, 95% within {1000 * np.percentile(np.abs(d), 95):.0f} ms')
