"""Experiment: listen again to a finished transcript in short pieces cut between words, and see which hidden errors the
differences point at.  python bench/recheck.py <run> qwen|large-v3|turbo|large-v2 <seconds> clip,clip   then   --score"""
import json, os, sys, time
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / 'engine'), str(ROOT / 'bench')]; os.environ['USE_HUB_KERNELS'] = 'NO'
import audio as A, bench
CLIPS = {c['id']: c for c in json.loads((bench.DATA / 'manifest.json').read_text(encoding='utf-8'))}


def pieces(words, size):
    """Groups of words of at most `size` seconds, cut at the longest pauses."""
    if len(words) < 2 or words[-1]['end'] - words[0]['start'] <= size: return [words]
    span = words[-1]['end'] - words[0]['start']
    def worth(i):
        place = ((words[i]['start'] + words[i - 1]['end']) / 2 - words[0]['start']) / span
        return min(words[i]['start'] - words[i - 1]['end'], 1) + .3 * min(place, 1 - place)
    k = max(range(1, len(words)), key=worth)
    return pieces(words[:k], size) + pieces(words[k:], size)


def windows(words, size):
    p = pieces(words, size); out = []
    for i, g in enumerate(p):
        lo = p[i - 1][-1]['end'] if i else 0; hi = p[i + 1][0]['start'] if i + 1 < len(p) else g[-1]['end'] + .5
        out.append((max(g[0]['start'] - .3, min((lo + g[0]['start']) / 2, g[0]['start'])), min(g[-1]['end'] + .3, max((hi + g[-1]['end']) / 2, g[-1]['end'])), g))
    return out


if __name__ == '__main__':
    run, who, size, ids = sys.argv[1], sys.argv[2], float(sys.argv[3]), sys.argv[4].split(',')
    if who == 'qwen':
        from qwen_asr_local import Qwen
        q = Qwen(dict(language_name='English')); q.load_asr(); batch = 16; hear = lambda xs: [r['words'] for r in q.listen(xs)]
    else:
        from gpu import expose_nvidia_runtime
        expose_nvidia_runtime()
        from whisper_asr import Whisper
        w = Whisper(who, beam=1 if who == 'turbo' else 3); batch = 1; hear = lambda xs: [w.transcribe(x, 'en')['words'] for x in xs]
    t, total, out = time.time(), 0, {}
    for i in ids:
        s = A.load(str(bench.DATA / CLIPS[i]['audio'])); total += len(s) / A.SR
        words = [w for c in json.loads((ROOT / f'bench-results/private/{run}/{i}.json').read_text(encoding='utf-8'))['chunks'] for w in c['words']]
        W = windows(words, size); r = []
        xs = [A.cut(s, a, b) for a, b, _ in W]
        for k in range(0, len(xs), batch): r += hear(xs[k:k + batch])
        out[i] = [dict(start=a, end=b, n=len(g), words=x) for (a, b, g), x in zip(W, r)]
    f = ROOT / 'logs/out' / f'recheck_{who}_{size:g}.json'
    f.write_text(json.dumps(out, ensure_ascii=False), encoding='utf-8')
    print(f'{who} {size:g}s: {total:.0f} s audio in {time.time() - t:.0f} s')
