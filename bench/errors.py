"""Show each difference from the reference in context: python bench/errors.py <run> <clip>..."""
import json, sys
import bench
clips = {c['id']: c for c in json.loads((bench.DATA / 'manifest.json').read_text(encoding='utf-8'))}
for i in sys.argv[2:]:
    d = json.loads((bench.RESULTS / 'private' / sys.argv[1] / f'{i}.json').read_text(encoding='utf-8'))
    ref = bench.words_of((bench.DATA / clips[i]['ref']).read_text(encoding='utf-8')); hyp = [w for c in d['chunks'] for w in bench.words_of(c['text'])]
    ops = bench.forgive_spacing(bench.align(ref, hyp), ref, hyp); print('==', sys.argv[1], i); k = 0
    while k < len(ops):
        if ops[k][0] == '=': k += 1; continue
        e = k
        while e < len(ops) and any(o[0] != '=' for o in ops[e:e + 2]): e += 1
        r = ' '.join(ref[o[1]] for o in ops[k:e] if o[1] is not None); h = ' '.join(hyp[o[2]] for o in ops[k:e] if o[2] is not None)
        j = next((o[2] for o in ops[k:] if o[2] is not None), len(hyp)); print(f"  ..{' '.join(hyp[max(0, j - 4):j])} | ref[{r}] got[{h}]"); k = e
