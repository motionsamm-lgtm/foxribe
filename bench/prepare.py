"""Builds the shareable test clips (Windows TTS + LibriSpeech) and writes testdata/manifest.json.
Private clips are listed in testdata/private.json (git-ignored) and appended as they are."""
import json, sys
from pathlib import Path
import numpy as np, soundfile as sf
D = Path(__file__).resolve().parent.parent / 'testdata'; SR = 16000; rng = np.random.default_rng(7)
read = lambda p: sf.read(D / p, dtype='float32')[0]
def noise(sec, level):
    n = int(sec * SR); spec = np.fft.rfft(rng.standard_normal(n)); f = np.fft.rfftfreq(n, 1 / SR)
    x = np.fft.irfft(spec / np.sqrt(np.maximum(f, 40)), n); return (x / np.abs(x).max() * level).astype('float32')
def save(name, x): sf.write(D / 'tts' / f'{name}.wav', x, SR)
clips = []
def add(id, text=None, **k):
    if text is not None: (D / 'tts' / f'{id}.txt').write_text(text, encoding='utf-8')
    clips.append({'id': id, 'audio': f'tts/{id}.wav', 'ref': f'tts/{id}.txt', 'kind': 'exact', **k})
add('t1_pauses', times='tts/t1_pauses.words.json')
add('t2_retakes', times='tts/t2_retakes.words.json', expect={'the secret is to start with the customer': 3, 'see you next week': 1})
add('t7_retakes2', times='tts/t7_retakes2.words.json', expect={'your first month is completely free': 3, 'a real person will answer': 1})
add('t3_stutter', times='tts/t3_stutter.words.json', expect={'the the': 1, 'we we': 1, 'very very': 1, 'that that': 1, 'no no no': 1, 'i i': 1, 'and and': 1})
a, b, c = (read(f'tts/t4{x}.wav') for x in 'abc')
parts, marks, t = [], [], 0
for x, quiet in ((a, 0), (np.zeros(12 * SR, 'float32'), 1), (b, 0), (noise(15, .12), 1), (noise(6, .01), 1), (c, 0), (noise(10, .06), 1)):
    if quiet: marks.append([round(t / SR, 2), round((t + len(x)) / SR, 2)])
    parts.append(x); t += len(x)
save('t4_silence', np.concatenate(parts))
add('t4_silence', ' '.join((D / f'tts/t4{x}.txt').read_text(encoding='utf-8-sig') for x in 'abc'), silence=marks)
add('t5_nonstop', times='tts/t5_nonstop.words.json')
x = read('tts/t1_pauses.wav'); x = x + noise(len(x) / SR + 1, .09)[:len(x)]
save('t6_noisy', x); add('t6_noisy', (D / 'tts/t1_pauses.txt').read_text(encoding='utf-8-sig'), times='tts/t1_pauses.words.json')
def libri(id, folder, count, gain=1.0):
    base = D / 'public/LibriSpeech/dev-clean-2' / folder; lines = next(base.glob('*.trans.txt')).read_text().splitlines()[:count]
    audio = [sf.read(base / f"{l.split()[0]}.flac", dtype='float32')[0] for l in lines]
    save(id, np.concatenate(audio) * gain); add(id, ' '.join(l.split(' ', 1)[1] for l in lines))
libri('p1_libri', '3000/15664', 18); libri('p2_quiet', '5694/64038', 18, gain=.008)
priv = D / 'private.json'
if priv.exists(): clips += json.loads(priv.read_text(encoding='utf-8'))
(D / 'manifest.json').write_text(json.dumps(clips, indent=1), encoding='utf-8')
for c in clips: print(c['id'], round(sf.info(D / c['audio']).duration, 1), 's', c['kind'], 'HELD' if c.get('held') else '')
