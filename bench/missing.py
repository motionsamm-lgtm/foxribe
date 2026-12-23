"""Every reference word the transcript lacks, with time, context and what each model heard there.
  python bench/missing.py <run> [clips]    reads bench-results/private/<run> (text stays out of git)"""
import json, sys
import bench
KINDS = ('D',)


def cases(run, clip, kinds=KINDS):
    d = json.loads((bench.RESULTS / 'private' / run / f"{clip['id']}.json").read_text(encoding='utf-8'))
    ws = [w for c in d['chunks'] for w in c['words']]
    hyp, own = [], []
    for c in d['chunks']:
        line = bench.words_of(c['text']); hyp += line
        # give every comparable word the time of the display word it came from
        flat = [(k, w) for w in c['words'] for k in (bench.words_of(w['text']) or [])]
        own += [min(flat, key=lambda f, i=i: (f[0] != x, abs(flat.index(f) / max(1, len(flat)) - i / max(1, len(line)))))[1] if flat else None for i, x in enumerate(line)]
    ref = bench.words_of((bench.DATA / clip['ref']).read_text(encoding='utf-8'))
    ops = bench.forgive_spacing(bench.align(ref, hyp), ref, hyp)
    for k, (op, i, j) in enumerate(ops):
        if op not in kinds: continue
        before = next((o[2] for o in ops[:k][::-1] if o[2] is not None), None); after = next((o[2] for o in ops[k:] if o[2] is not None), None)
        a = own[before]['end'] if before is not None else 0; b = own[after]['start'] if after is not None else a + 1
        near = [own[x] for x in (before, after) if x is not None]
        yield dict(clip=clip['id'], op=op, word=ref[i] if i is not None else hyp[j], start=a, end=b, i=i, j=j, ref=' '.join(ref[max(0, (i or 0) - 6):(i or 0) + 7]),
                   got=' '.join(hyp[max(0, (before or 0) - 5):(after or 0) + 6]), marked=any(w.get('low') or w.get('missed') for w in near), missed=[w.get('missed') for w in near if w.get('missed')])


if __name__ == '__main__':
    only = sys.argv[2].split(',') if len(sys.argv) > 2 else None
    n = 0
    for clip in json.loads((bench.DATA / 'manifest.json').read_text(encoding='utf-8')):
        if not (clip['id'] in only if only else clip['kind'] == 'turboscribe'): continue
        for x in cases(sys.argv[1], clip):
            n += 1; print(f"{n:2} {x['clip']} {x['start']:.2f}-{x['end']:.2f} [{x['word']}] marked={x['marked']} missed={x['missed']}\n     TS : {x['ref']}\n     v2 : {x['got']}")
