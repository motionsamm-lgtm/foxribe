"""The full engine on all clips with the models loaded once: every chunk of every clip goes through one run.
Chunks are independent of each other, so the text is the same as running the clips one by one, only much faster.
(Speed is measured separately, with bench.py on single clips.)

  engine/.venv/Scripts/python bench/batch.py <name> [--mode whale] [--main qwen|whisper] [--whisper large-v2] [--names ".."] [--only a,b] [--held]"""
import argparse, json, os, sys, time
from pathlib import Path
from types import SimpleNamespace
ROOT = Path(__file__).resolve().parent.parent
os.environ.setdefault('HF_HOME', str(ROOT / 'models/hf')); os.environ['HF_HUB_OFFLINE'] = '1'
sys.path[:0] = [str(ROOT / 'engine'), str(ROOT / 'bench')]
import numpy as np
import audio as A, bench, merge as M, transcribe as T
p = argparse.ArgumentParser(); p.add_argument('name'); p.add_argument('--mode', default='whale'); p.add_argument('--main', default='auto'); p.add_argument('--whisper')
p.add_argument('--names', default=''); p.add_argument('--only'); p.add_argument('--held', action='store_true'); p.add_argument('--stamps', action='store_true')
p.add_argument('--device', default='auto'); p.add_argument('--language', default='en'); p.add_argument('--debug', action='store_true'); p.add_argument('--marks-only', action='store_true'); p.add_argument('--keep-heard', type=float); a = p.parse_args()
clips = [c for c in json.loads((bench.DATA / 'manifest.json').read_text(encoding='utf-8'))
         if (a.held or not c.get('held')) and (c['id'] in a.only.split(',') if a.only else c['kind'] != 'other-language')]
out = bench.RESULTS / 'private' / a.name; out.mkdir(parents=True, exist_ok=True)
T.emit = lambda **d: print(d.get('message'), flush=True) if d.get('stage') == 'step' else None
sounds, chunks, owner, starts, at = [], [], [], [], 0.0
for n, clip in enumerate(clips):
    sound = A.load(str(bench.DATA / clip['audio'])); starts.append(at)
    for c in A.make_chunks(A.speech_regions(sound), len(sound) / A.SR):
        c.start += at; c.end += at; c.speech = [(x + at, y + at) for x, y in c.speech]; chunks.append(c); owner.append(n)
    sound = np.concatenate([sound, np.zeros(A.SR - len(sound) % A.SR, np.float32)]); sounds.append(sound); at += len(sound) / A.SR
began = time.time()
args = SimpleNamespace(main=a.main, whisper=a.whisper, device=a.device, language=a.language, names=a.names, stamps=a.stamps, raw=False, marks_only=a.marks_only, keep_heard=a.keep_heard,
                       debug=str(ROOT / 'logs/out' / f'{a.name}.debug.json') if a.debug else None)
r = T.run_models(args, T.MODES[a.mode], np.concatenate(sounds), chunks)
print(r['device'], r['engines'], r['warning'] or '', f'{at:.0f} s of audio in {time.time() - began:.0f} s')
rows, flagged = [], []
for n, clip in enumerate(clips):
    mine = [k for k, o in enumerate(owner) if o == n]
    words = T.join([r['per_chunk'][k] for k in mine], [chunks[k] for k in mine])
    for w in words:
        w['start'] -= starts[n]; w['end'] -= starts[n]
        for k in ('missed_at', 'missed_before_at'):
            if k in w: w[k] = [round(x - starts[n], 3) for x in w[k]]
    lines = M.make_lines(words); (out / f"{clip['id']}.json").write_text(json.dumps(dict(chunks=lines), ensure_ascii=False), encoding='utf-8')
    s = dict(id=clip['id'], kind=clip['kind'], **bench.score(lines, clip)); rows.append(s); low = sum(bool(w.get('low')) for w in words); flagged.append((low, len(words)))
    v = lambda k: '-' if s.get(k) is None else s[k]
    print(f"{clip['id']:12}{clip['kind']:14}{v('wer'):>7} sub {v('sub'):>3} bdup {v('boundary_dups'):>2} indup {v('inner_dups'):>2} inv {v('invented'):>2} miss {v('missing'):>3} sil {s['in_silence']} low {low}/{len(words)}",
          ' '.join(f'"{x[:18]}" {y}' for x, y in s.get('expect', {}).items()), s.get('time_err_ms', ''), bench.trust_line([s]) if 'trust' in s else '')
for kind in ('exact', 'turboscribe', 'ts-long', 'other-app', 'blind', 'blind-group', 'script', 'other-language'):
    k = [x for x in rows if x['kind'] == kind and 'wer' in x]
    if k: print(f"ALL {kind:14}{100 * sum(x['sub'] + x['missing'] + x['boundary_dups'] + x['inner_dups'] + x['invented'] for x in k) / sum(x['ref_words'] for x in k):.2f}  {bench.trust_line(k)}")
(bench.RESULTS / f'{a.name}.json').write_text(json.dumps([bench.public_part(x) for x in rows], indent=1), encoding='utf-8')
