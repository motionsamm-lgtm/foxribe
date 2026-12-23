"""Would a third model make better choices where the first two contradict each other? Uses the saved votes of a batch run.
  python bench/referee_test.py <run made with --debug> <whisper model>   prints error rates for each decision rule.
  Without a model name it only re-weighs the two votes that were saved (no graphics card needed)."""
import json, os, sys, copy
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
os.environ.setdefault('HF_HOME', str(ROOT / 'models/hf')); os.environ['HF_HUB_OFFLINE'] = '1'
sys.path[:0] = [str(ROOT / 'engine'), str(ROOT / 'bench')]
import numpy as np, audio as A, bench, decide, merge as M
from gpu import expose_nvidia_runtime
if len(sys.argv) > 2: expose_nvidia_runtime()
if len(sys.argv) > 2: from whisper_asr import Whisper
run, model = sys.argv[1], (sys.argv[2:] or [None])[0]
d = json.loads((ROOT / f'logs/out/{run}.debug.json').read_text(encoding='utf-8'))
clips = [c for c in json.loads((bench.DATA / 'manifest.json').read_text(encoding='utf-8')) if not c.get('held') and c['kind'] != 'other-language']
engine, k = Whisper(model) if model else None, 0
rules = {'sum of two': lambda q, w, r: q + w > 0, 'two of three': lambda q, w, r: (q > 0) + (w > 0) + (r > 0) >= 2, 'sum of three': lambda q, w, r: q + w + r > 0,
         'whisper pair': lambda q, w, r: w + r > 0, 'qwen always': lambda q, w, r: False, 'other always': lambda q, w, r: True}
rules.update({f'qwen x {f}': (lambda f: lambda q, w, r: f * q + w > 0)(f) for f in (.7, .5, .35, .25, .15, .1, .05)})
got = {n: {} for n in rules}; shown = []
for clip in clips:
    sound = A.load(str(bench.DATA / clip['audio'])); out = {n: [] for n in rules}
    for c in A.make_chunks(A.speech_regions(sound), len(sound) / A.SR):
        w, q, sc = d['first']['chunks'][k], d['second'][k], d['scores'][k]; k += 1
        spans, texts = decide.variants(q['words'], w['words'])
        gq = [x - q['scores'][0] for x in q['scores'][1:]]; gw = [x - sc[0] for x in sc[1:]]; gr = [0.0] * len(gq)
        if engine and any(a * b < 0 for a, b in zip(gq, gw)):
            s = engine.score(A.cut(sound, c.start, c.end), 'en', texts); gr = [x - s[0] for x in s[1:]]
        for name, rule in rules.items():
            pick = [1.0 if rule(*g) else -1.0 for g in zip(gq, gw, gr)]
            ws = decide.choose(copy.deepcopy(q['words']), copy.deepcopy(w['words']), spans, pick, pick)
            out[name].append(dict(text=' '.join(x['text'] for x in ws), start=c.start, end=c.end))
        shown += [(clip['id'], ' '.join(x['text'] for x in q['words'][a:b])[:40], ' '.join(x['text'] for x in w['words'][e:f])[:40], round(x, 1), round(y, 1), round(z, 1))
                  for (a, b, e, f), x, y, z in zip(spans, gq, gw, gr) if x * y < 0 and clip.get('ref')]
    if clip.get('ref'):
        for name in rules:
            r = bench.score(out[name], clip); t = got[name].setdefault(clip['kind'], [0, 0])
            t[0] += r['sub'] + r['missing'] + r['invented'] + r['inner_dups'] + r['boundary_dups']; t[1] += r['ref_words']
for name in rules: print(name.ljust(14), {k: f'{100 * a / b:.2f}% ({a})' for k, (a, b) in got[name].items() if k != 'script'})
for x in shown: print(*x, sep=' | ')
