"""Whale Local benchmark.

Runs the real engine command line on every clip in testdata/manifest.json and reports, per clip:
word error rate, words duplicated across line boundaries, words duplicated inside lines,
invented words, missing words and speed.

  python bench/bench.py --name baseline --engine engine/transcribe.py [--only t1,t2] [--held] [--rescore]

Transcripts go to bench-results/private/<name>/ (git-ignored); the summary table has clip ids only.
"""
import argparse, json, re, subprocess, sys, time, unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / 'testdata'
RESULTS = ROOT / 'bench-results'
SMALL = {w: i for i, w in enumerate(
    'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen '
    'sixteen seventeen eighteen nineteen'.split())}
TENS = {w: (i + 2) * 10 for i, w in enumerate('twenty thirty forty fifty sixty seventy eighty ninety'.split())}
FILLERS = {'um', 'uh', 'umm', 'uhh', 'mm', 'hmm', 'mhm', 'erm', 'ah'}
SPELL = {'okay': 'ok', 'gonna': 'going to', 'wanna': 'want to', 'gotta': 'got to', 'cause': 'because',
         'alright': 'all right', 'everyday': 'every day', 'dropship': 'drop ship', 'dropshipping': 'drop shipping'}


def words_of(text):
    """Comparable words: lower case, no punctuation, one spelling for numbers and common variants."""
    text = text.lower().replace('\u2019', "'").replace('%', ' percent ').replace('&', ' and ')
    text = re.sub(r'(?<=\d)[,\u060c](?=\d{3})', '', unicodedata.normalize('NFKC', text))
    text = re.sub(r'(?<=\d)\s?k\b', ' thousand', text)
    for sign, name in (('$', 'dollars'), ('£', 'pounds'), ('€', 'euros')):
        text = re.sub(re.escape(sign) + r'\s?(\d[\d.]*(?: thousand| million)?)', r'\1 ' + name, text)
    text = re.sub(r"(?<=\w)'(?=\w)", '', text)
    raw = re.findall(r'(?:[^\W_]|[\u0900-\u0963\u064b-\u065f\u0670])+(?:\.\d+)?', text)     # vowel signs belong to their word
    out, i = [], 0
    while i < len(raw):
        w = raw[i]
        if w in TENS:
            n = TENS[w]
            if i + 1 < len(raw) and SMALL.get(raw[i + 1], 99) in range(1, 10):
                n += SMALL[raw[i + 1]]; i += 1
            out.append(str(n))
        elif w in SMALL:
            out.append(str(SMALL[w]))
        elif w not in FILLERS:
            out += SPELL.get(w, w).split()
        i += 1
    return numbers(out)


def numbers(words):
    """'9 thousand 5 hundred' and '9500' count as the same words."""
    out, i = [], 0
    while i < len(words):
        total, group, k = 0, None, i
        while k < len(words) and (re.fullmatch(r'\d+', words[k]) or (group is not None and words[k] in ('hundred', 'thousand'))):
            if words[k] == 'hundred': group *= 100
            elif words[k] == 'thousand': total += group * 1000; group = 0
            elif group is None: group = int(words[k])
            elif words[k - 1] in ('hundred', 'thousand') and int(words[k]) < 1000: group += int(words[k])
            else: break
            k += 1
        if k > i:
            out.append(str(total + (group or 0))); i = k
        else:
            out.append(words[i]); i += 1
    return out


def forgive_spacing(ops, ref, hyp):
    """'week end' and 'weekend' are the same words: such groups are not errors."""
    out, k = [], 0
    while k < len(ops):
        if ops[k][0] == '=':
            out.append(ops[k]); k += 1; continue
        e = k
        while e < len(ops) and ops[e][0] != '=': e += 1
        block = ops[k:e]
        r = ''.join(ref[i] for _, i, _ in block if i is not None); h = ''.join(hyp[j] for _, _, j in block if j is not None)
        out += [('=', i, j) for _, i, j in block] if r == h else block
        k = e
    return out


def align(ref, hyp):
    """Levenshtein alignment. Returns list of (op, ref_index, hyp_index); op in = S D I."""
    n, m = len(ref), len(hyp)
    cost = [list(range(m + 1))] + [[i] + [0] * m for i in range(1, n + 1)]
    for i in range(1, n + 1):
        row, up, r = cost[i], cost[i - 1], ref[i - 1]
        for j in range(1, m + 1):
            row[j] = min(up[j - 1] + (r != hyp[j - 1]), up[j] + 1, row[j - 1] + 1)
    ops, i, j = [], n, m
    while i or j:
        if i and j and cost[i][j] == cost[i - 1][j - 1] + (ref[i - 1] != hyp[j - 1]):
            i -= 1; j -= 1
            ops.append(('=' if ref[i] == hyp[j] else 'S', i, j))
        elif j and cost[i][j] == cost[i][j - 1] + 1:
            j -= 1; ops.append(('I', None, j))
        else:
            i -= 1; ops.append(('D', i, None))
    return ops[::-1]


def trust(chunks, clip):
    """Can the marks be relied on? Counts the wrong words that carry a mark, and the marks themselves.

    A wrong word counts as marked when a mark sits on it or directly beside it (one word), because clicking a mark
    plays the sound around it. A missing word counts as marked when a mark sits in the gap or on a word next to it."""
    hyp, flags, gaps, marks, group = [], [], {}, 0, False     # gaps[k]: a "possible missing word" mark before word k
    for c in chunks:
        group = False
        for w in c.get('words') or []:
            if w.get('missed_before') is not None: gaps[len(hyp)] = True; marks += 1
            low = bool(w.get('low'))
            if low and not (group and w.get('alt_with_previous')): marks += 1
            group = low
            keys = words_of(w['text']); hyp += keys; flags += [low] * len(keys)
            if w.get('missed') is not None: gaps[len(hyp)] = True; marks += 1
    ref = words_of((DATA / clip['ref']).read_text(encoding='utf-8'))
    ops, wrong, hidden, at = forgive_spacing(align(ref, hyp), ref, hyp), 0, [], 0
    low = lambda j: 0 <= j < len(flags) and flags[j]
    gone = [i for op, i, _ in ops if op == 'D']; places = {}
    for i in gone:                    # one missing stretch: how far it can slide without changing the score ("what are they [what are they]")
        if i - 1 in places: places[i] = places[i - 1]; continue
        a = b = i
        while b in gone: b += 1
        right = left = 0
        while b + right < len(ref) and ref[a + right] == ref[b + right]: right += 1
        while a - 1 - left >= 0 and ref[a - 1 - left] == ref[b - 1 - left]: left += 1
        places[i] = (left, right)
    for op, i, j in ops:
        if op != '=':
            wrong += 1
            near = (low(j - 1) or low(j) or low(j + 1) or gaps.get(j) or gaps.get(j + 1)) if j is not None else any(low(k - 1) or low(k) or gaps.get(k) for k in range(at - places[i][0], at + places[i][1] + 1))
            if not near:
                hidden.append(f"{' '.join(hyp[max(0, at - 5):at])} | {op} ref={ref[i] if i is not None else '-'} got={hyp[j] if j is not None else '-'}")
        if j is not None: at = j + 1
    import wave
    with wave.open(str(DATA / clip['audio'])) as f: minutes = f.getnframes() / f.getframerate() / 60
    return dict(wrong=wrong, marked=wrong - len(hidden), marks=marks, minutes=round(minutes, 3), hidden=hidden)


def trust_line(rows):
    wrong, marked, marks, minutes = (sum(r['trust'][k] for r in rows) for k in ('wrong', 'marked', 'marks', 'minutes'))
    return f"errors marked {marked}/{wrong} ({100 * marked / max(1, wrong):.0f}%), {marks / minutes:.1f} marks per minute"


def score(chunks, clip):
    lines = [words_of(c['text']) for c in chunks]
    hyp = [w for line in lines for w in line]
    out = {'words': len(hyp), 'lines': len(chunks)}
    ref_text = (DATA / clip['ref']).read_text(encoding='utf-8') if clip.get('ref') else None
    inserted = set()
    if ref_text is not None:
        ref = words_of(ref_text)
        ops = forgive_spacing(align(ref, hyp), ref, hyp)
        inserted = {j for op, _, j in ops if op == 'I'}
        s = sum(op == 'S' for op, *_ in ops); d = sum(op == 'D' for op, *_ in ops)
        out.update(wer=round(100 * (s + d + len(inserted)) / max(1, len(ref)), 2), sub=s, missing=d,
                   ref_words=len(ref))
        out['errors'] = [f'{op} ref={ref[i] if i is not None else "-"} hyp={hyp[j] if j is not None else "-"}'
                         for op, i, j in ops if op != '=']
        if any(c.get('words') for c in chunks): out['trust'] = trust(chunks, clip)
    # A false duplicate is a repeat that the reference does not contain (it aligned as an insertion).
    bounds, k = [], 0
    for line in lines[:-1]:
        k += len(line); bounds.append(k)
    used, boundary = set(), []
    for b in bounds:
        for n in range(8, 0, -1):
            if b - n < 0 or b + n > len(hyp) or hyp[b - n:b] != hyp[b:b + n]:
                continue
            extra = [j for j in range(b - n, b + n) if j in inserted]
            if ref_text is None or len(extra) >= n:
                boundary.append(' '.join(hyp[b:b + n])); used.update(extra)
            break
    out['boundary_dups'] = sum(len(x.split()) for x in boundary)
    out['boundary_examples'] = boundary
    inner = [j for j in inserted - used if (j and hyp[j - 1] == hyp[j]) or (j + 1 < len(hyp) and hyp[j + 1] == hyp[j])]
    out['inner_dups'] = len(inner) if ref_text is not None else None
    out['invented'] = len(inserted - used - set(inner)) if ref_text is not None else None
    # Text whose whole line sits inside a stretch known to hold no speech.
    out['in_silence'] = sum(len(words_of(c['text'])) for c in chunks for a, b in clip.get('silence', [])
                            if c['start'] >= a - .2 and c['end'] <= b + .2)
    if clip.get('expect'):
        joined = ' '.join(hyp)
        out['expect'] = {p: f"{joined.count(' '.join(words_of(p)))}/{n}" for p, n in clip['expect'].items()}
    if clip.get('times'):
        truth = [(words_of(w['text']), w['start']) for w in json.loads((DATA / clip['times']).read_text(encoding='utf-8-sig'))]
        truth = [(w[0], t) for w, t in truth if w]
        got = [(ws[0], w['start']) for c in chunks for w in c.get('words') or [] if (ws := words_of(w['text']))]
        if got:
            errs = sorted(abs(truth[i][1] - got[j][1]) for op, i, j in align([t[0] for t in truth], [g[0] for g in got]) if op == '=')
            if errs:
                out['time_err_ms'] = {'median': round(errs[len(errs) // 2] * 1000), 'p95': round(errs[int(len(errs) * .95)] * 1000)}
    return out


def public_part(r):
    """Scores without any transcript text."""
    out = {k: v for k, v in r.items() if k not in ('errors', 'boundary_examples', 'expect', 'failed')}
    if 'trust' in out: out['trust'] = {k: v for k, v in out['trust'].items() if k != 'hidden'}
    return out


def run_clip(clip, args, outdir):
    dest = outdir / f"{clip['id']}.json"
    if not (args.rescore and dest.exists()):
        began = time.time()
        cmd = [sys.executable, str(ROOT / args.engine), '--file', str(DATA / clip['audio']), '--mode', args.mode,
               '--language', clip.get('language', 'en') if not args.auto else 'auto', '--outdir', str(outdir / 'files'), *args.extra.split()]
        p = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8')
        msgs = [json.loads(l) for l in p.stdout.splitlines() if l.startswith('{')]
        done = next((m for m in msgs if m.get('stage') == 'done'), None)
        if p.returncode or not done:
            return {'id': clip['id'], 'failed': p.stderr[-600:]}
        done['wall'] = time.time() - began
        dest.write_text(json.dumps(done, ensure_ascii=False), encoding='utf-8')
    done = json.loads(dest.read_text(encoding='utf-8'))
    r = {'id': clip['id'], 'kind': clip['kind'], **score(done['chunks'], clip)}
    r.update(wall=round(done['wall'], 1), speed=round(done['duration'] / done['wall'], 1), device=done['device'],
             warning=bool(done.get('warning')))
    return r


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--name', required=True); p.add_argument('--engine', default='engine/transcribe.py')
    p.add_argument('--mode', default='whale'); p.add_argument('--only'); p.add_argument('--extra', default='')
    p.add_argument('--held', action='store_true', help='include the held-back clips'); p.add_argument('--auto', action='store_true')
    p.add_argument('--rescore', action='store_true')
    args = p.parse_args()
    clips = json.loads((DATA / 'manifest.json').read_text(encoding='utf-8'))
    clips = [c for c in clips if (args.held or not c.get('held')) and (not args.only or c['id'] in args.only.split(','))]
    outdir = RESULTS / 'private' / args.name; outdir.mkdir(parents=True, exist_ok=True)
    rows = []
    head = f"{'clip':12}{'ref':12}{'WER%':>7}{'b-dup':>6}{'in-dup':>7}{'invent':>7}{'miss':>6}{'silence':>8}{'x speed':>8}"
    print(head)
    for clip in clips:
        r = run_clip(clip, args, outdir); rows.append(r)
        if r.get('failed'):
            print(f"{r['id']:12}FAILED {r['failed'][-300:]}"); continue
        v = lambda k: '-' if r.get(k) is None else r[k]
        extra = ' '.join(f'"{a[:22]}" {b}' for a, b in r.get('expect', {}).items())
        if 'time_err_ms' in r: extra += f" time {r['time_err_ms']['median']}/{r['time_err_ms']['p95']}ms"
        print(f"{r['id']:12}{r['kind']:12}{v('wer'):>7}{v('boundary_dups'):>6}{v('inner_dups'):>7}{v('invented'):>7}{v('missing'):>6}{r['in_silence']:>8}{r['speed']:>8} {'WARN ' if r['warning'] else ''}{extra}", flush=True)
    ok = [r for r in rows if 'wer' in r]
    for kind in ('exact', 'turboscribe', 'ts-long', 'other-app', 'blind', 'blind-group', 'script'):
        k = [r for r in ok if r['kind'] == kind]
        if k:
            print(f"{'ALL ' + kind:24}{100 * sum(r['sub'] + r['missing'] + r['boundary_dups'] + r['inner_dups'] + r['invented'] for r in k) / sum(r['ref_words'] for r in k):>7.2f}   {trust_line([r for r in k if 'trust' in r]) if any('trust' in r for r in k) else ''}")
    (outdir / 'details.json').write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding='utf-8')
    public = [public_part(r) for r in rows]
    (RESULTS / f'{args.name}.json').write_text(json.dumps(public, indent=1), encoding='utf-8')


if __name__ == '__main__':
    main()
