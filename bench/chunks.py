"""Shows where each test clip would be cut."""
import sys, json, time
from pathlib import Path
R = Path(__file__).resolve().parent.parent; sys.path.insert(0, str(R / 'engine'))
import audio
for c in json.loads((R / 'testdata/manifest.json').read_text()):
    if c.get('held'): continue
    t = time.time(); a = audio.load(str(R / 'testdata' / c['audio'])); r = audio.speech_regions(a); ch = audio.make_chunks(r, len(a) / 16000)
    print(c['id'], round(len(a) / 16000), len(r), ' '.join(f"{x.start:.1f}-{x.end:.1f}{'*' if x.overlap else ''}" for x in ch), round(time.time() - t, 1), 's')
