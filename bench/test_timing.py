"""How close are the times of words that were typed later? Gives known words a guessed time and measures them again.
  python bench/test_timing.py <audio> <words.json: [{text,start,end}]> <language>"""
import json, random, subprocess, sys, tempfile
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
audio, truth, language = sys.argv[1:4]
extra = sys.argv[4:]
data = json.loads(Path(truth).read_text(encoding='utf-8'))
real = [w for c in data['chunks'] for w in c['words']] if isinstance(data, dict) else data
ends = all('end' in w for w in real)           # the made-up clips only know when a word starts
real = [dict(t=w.get('text') or w.get('word'), s=w['start'], e=w.get('end') or min(w['start'] + .5, n['start'] if n else 1e9)) for w, n in zip(real, real[1:] + [None])]
random.seed(4); words, i = [], 0
while i < len(real):                       # runs of 1 to 6 changed words, some known words in between
    n = random.randint(1, 6); run = real[i:i + n]; a, b = run[0]['s'], run[-1]['e']; size = sum(len(w['t']) + 1 for w in run); at = a
    for w in run:
        end = at + (b - a) * (len(w['t']) + 1) / size; words.append(dict(t=w['t'], s=at, e=end, est=True)); at = end
    i += n; k = random.randint(2, 9); words += real[i:i + k]; i += k
with tempfile.TemporaryDirectory() as temp:
    p = Path(temp) / 'w.json'; p.write_text(json.dumps(words), encoding='utf-8')
    r = subprocess.run([sys.executable, str(ROOT / 'engine/transcribe.py'), '--file', audio, '--outdir', temp, '--language', language, '--time-edits', str(p), *extra], capture_output=True, text=True, encoding='utf-8')
if r.returncode:
    sys.exit(r.stderr[-1500:])
times = json.loads(r.stdout.strip().splitlines()[-1])['times']
def errors(of):
    e = sorted(max(abs(of(k)[0] - real[k]['s']), abs(of(k)[1] - real[k]['e']) if ends else 0) for k, w in enumerate(words) if w.get('est'))
    return f'middle {e[len(e) // 2] * 1000:.0f} ms, 95% within {e[int(len(e) * .95)] * 1000:.0f} ms, worst {e[-1] * 1000:.0f} ms'
changed = [k for k, w in enumerate(words) if w.get('est')]
print(Path(audio).name, *extra, len(changed), 'changed words, not timed:', sum(times[k] is None for k in changed), '| guessed:', errors(lambda k: (words[k]['s'], words[k]['e'])), '| measured:', errors(lambda k: times[k] or (words[k]['s'], words[k]['e'])))
assert all(times[k] is None for k, w in enumerate(words) if not w.get('est'))
