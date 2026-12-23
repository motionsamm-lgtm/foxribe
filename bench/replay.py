"""Try decision rules on saved model output, without running a model: python bench/replay.py (rules are in RULES).
Exact word times, the repeat check and the gap check are not replayed; the full engine run stays the real test."""
import copy, json, os, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / 'engine'), str(ROOT / 'bench')]
import audio as A, bench, decide, merge as M
CLIPS = {c['id']: c for c in json.loads((bench.DATA / 'manifest.json').read_text(encoding='utf-8'))}
CACHE = ROOT / 'logs/out/chunks.json'
_chunks = json.loads(CACHE.read_text()) if CACHE.exists() else {}


def chunks_of(cid):
    if cid not in _chunks:
        s = A.load(str(bench.DATA / CLIPS[cid]['audio']))
        _chunks[cid] = [dict(start=c.start, end=c.end, overlap=c.overlap, speech=c.speech) for c in A.make_chunks(A.speech_regions(s), len(s) / A.SR)]
        CACHE.write_text(json.dumps(_chunks))
    return _chunks[cid]


def load(specs):
    """{clip: [(chunk, whisper words, second, scores)]} from 'debugname:clip,clip'"""
    out = {}
    for spec in specs:
        name, ids = spec.split(':'); d = json.loads((ROOT / 'logs/out' / f'{name}.debug.json').read_text(encoding='utf-8')); n = 0
        base = 0.0
        for cid in [c for c in CLIPS if c in ids.split(',')]:
            rows = []
            ch = chunks_of(cid); shift = None
            for c in ch:
                ws = copy.deepcopy(d['first']['chunks'][n]['words'])
                rows.append((c, ws, d['second'][n], d['scores'][n])); n += 1
            out[cid] = rows
    return out


def run(data, rule):
    rows = []
    for cid, items in data.items():
        words, before = [], None
        for c, ws, s, w in items:
            ws = copy.deepcopy(ws); qs = copy.deepcopy(s['words'])
            new = rule(ws, qs, [x - s['scores'][0] for x in s['scores'][1:]], [x - w[0] for x in w[1:]], c, cid)
            M.borrow_times(new, copy.deepcopy(ws), c['start'], c['end'])
            words = M.join_overlap(words, new, c['start'], min(before['end'], c['end'])) if c['overlap'] and words else words + new
            before = c
        chunks = M.make_lines(words)
        rows.append(dict(id=cid, kind=CLIPS[cid]['kind'], **bench.score(chunks, CLIPS[cid])))
    return rows


def report(name, rows):
    print(f'--- {name}')
    for kind in dict.fromkeys(r['kind'] for r in rows):
        k = [r for r in rows if r['kind'] == kind]
        print(f"  {kind:12} wrong {100 * sum(r['trust']['wrong'] for r in k) / sum(r['ref_words'] for r in k):5.2f}%  missing {sum(r['missing'] for r in k):3}  added {sum(r['ref_words']*0+r.get('invented',0) for r in k):3}  {bench.trust_line(k)}")
