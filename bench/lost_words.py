"""For every word the finished transcript left out: the step that lost it. Needs a --debug run of bench/batch.py.

  python bench/lost_words.py <run> <clips in run order, comma separated> [--show clip]"""
import json, sys
from collections import Counter
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / 'engine'), str(ROOT / 'bench')]
import audio as A, bench
run, ids = sys.argv[1], sys.argv[2].split(','); show = sys.argv[4] if len(sys.argv) > 4 else None
d = json.loads((ROOT / 'logs/out' / f'{run}.debug.json').read_text(encoding='utf-8'))
clips = {c['id']: c for c in json.loads((bench.DATA / 'manifest.json').read_text(encoding='utf-8'))}
k, total, rows = 0, Counter(), {}
def found(ref, words):
    """Per reference word: is it in this text (matched), and the index of the matched word."""
    keys, back = [], []
    for n, w in enumerate(words):
        for x in bench.words_of(w['text']): keys.append(x); back.append(n)
    ops = bench.forgive_spacing(bench.align(ref, keys), ref, keys)
    return {i: (op, back[j] if j is not None else None) for op, i, j in ops if i is not None}
for id in ids:
    sound = A.load(str(bench.DATA / clips[id]['audio'])); regions = A.speech_regions(sound); chunks = A.make_chunks(regions, len(sound) / A.SR); part = slice(k, k + len(chunks)); k += len(chunks)
    ref = bench.words_of((bench.DATA / clips[id]['ref']).read_text(encoding='utf-8'))
    flat = lambda lists: [w for l in lists for w in l]
    final = [w for c in json.loads((bench.RESULTS / 'private' / run / f'{id}.json').read_text(encoding='utf-8'))['chunks'] for w in c['words']]
    stage = dict(final=found(ref, final), timed=found(ref, flat(d['timed']['words'][part])), chosen=found(ref, flat(d['chosen'][part])),
                 whisper=found(ref, flat(c['words'] for c in d['first']['chunks'][part])), qwen=found(ref, flat(c['words'] for c in d['second'][part])))
    has = lambda s, i: stage[s].get(i, ('D',))[0] in '=S' and stage[s][i][1] is not None
    count = Counter()
    for i in range(len(ref)):
        if stage['final'][i][0] != 'D': continue
        before = next((final[stage['final'][x][1]]['end'] for x in range(i - 1, -1, -1) if stage['final'][x][1] is not None), 0)
        after = next((final[stage['final'][x][1]]['start'] for x in range(i + 1, len(ref)) if stage['final'][x][1] is not None), len(sound) / A.SR)
        speech = sum(max(0, min(b, after + .05) - max(a, before - .05)) for a, b in regions)
        edge = any(before - .4 <= t <= after + .4 for c in chunks[1:] for t in [c.start])
        if has('timed', i): step = 'joining chunks'
        elif has('chosen', i): step = 'repeat check'
        elif has('whisper', i) and has('qwen', i): step = 'vote (both heard it)'
        elif has('whisper', i): step = 'vote (only Whisper heard it)'
        elif has('qwen', i): step = 'vote (only Qwen heard it)'
        elif after - before > .5 and speech < .1: step = 'speech detection'
        elif edge: step = 'chunking (at a chunk edge)'
        else: step = 'both models'
        count[step] += 1
        if show == id: print(f'{before:7.1f} {ref[i]:14} {step}')
    rows[id] = count; total += count
print(f"{'step':32}" + ''.join(f'{i:>6}' for i in ids) + '   all')
for step, n in total.most_common(): print(f'{step:32}' + ''.join(f'{rows[i][step]:>6}' for i in ids) + f'{n:>6}')
print(f"{'missing words':32}" + ''.join(f'{sum(rows[i].values()):>6}' for i in ids) + f'{sum(total.values()):>6}')
