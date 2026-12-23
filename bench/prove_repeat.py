"""Does the last word of a line repeat because the next window starts before that word has ended?

Records every window faster-whisper opens and compares its start with the true word times of a
text-to-speech clip. Then transcribes the same clip in windows that start only in real silence."""
import json, sys
from pathlib import Path
R = Path(__file__).resolve().parent.parent; sys.path.insert(0, str(R / 'engine'))
import numpy as np
from gpu import expose_nvidia_runtime; expose_nvidia_runtime()
import faster_whisper.transcribe as fw
from faster_whisper import WhisperModel
from faster_whisper.audio import decode_audio
clip = sys.argv[1] if len(sys.argv) > 1 else 't1_pauses'
audio = decode_audio(str(R / f'testdata/tts/{clip}.wav'))
truth = json.loads((R / 'testdata/tts/t1_pauses.words.json').read_text(encoding='utf-8-sig'))
model = WhisperModel('large-v3', device='cuda', compute_type='float16')
windows = []
original = fw.WhisperModel.encode
opts = dict(language='en', beam_size=5, vad_filter=True, vad_parameters={'min_silence_duration_ms': 500},
            condition_on_previous_text=False, word_timestamps=True)
import logging; logging.basicConfig(level=logging.WARNING); log = logging.getLogger('faster_whisper'); log.setLevel(logging.DEBUG)
class Tap(logging.Handler):
    def emit(self, r):
        m = r.getMessage()
        if m.startswith('Processing segment at'): windows.append(m.split()[-1])
log.addHandler(Tap()); log.propagate = False
segs, info = model.transcribe(audio, **opts); segs = list(segs)
print('windows opened at (VAD time):', windows)
norm = lambda w: ''.join(c for c in w.lower() if c.isalnum())
for a, b in zip(segs, segs[1:]):
    x, y = a.words[-1], b.words[0]
    near = min(truth, key=lambda t: abs(t['start'] - x.start) + (norm(t['text']) != norm(x.word)) * 5)
    print(f"{'REPEAT ' if norm(x.word) == norm(y.word) else '       '}{x.word.strip():>12} {x.start:7.2f}-{x.end:7.2f} | next {y.word.strip():<12}{y.start:7.2f}-{y.end:7.2f} | real start of '{near['text']}' {near['start']:.2f} | seek {a.seek}->{b.seek}")
