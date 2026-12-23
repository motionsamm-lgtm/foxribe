"""Small playback file and waveform for the app's player. Works for formats the window cannot play, such as ProRes."""
import base64, json
from fractions import Fraction
from pathlib import Path
import numpy as np

PER_SECOND = 25


def waveform(sound, sr=16000):
    """0-255 loudness values, 25 per second, scaled to the recording's own peak."""
    step = sr // PER_SECOND
    n = len(sound) // step
    if not n:
        return dict(perSecond=PER_SECOND, peaks='')
    blocks = np.abs(sound[:n * step]).reshape(n, step).max(axis=1)
    top = float(np.percentile(blocks, 99.5)) or 1.0
    return dict(perSecond=PER_SECOND, peaks=base64.b64encode((np.clip(blocks / top, 0, 1) ** .7 * 255).astype('uint8').tobytes()).decode())


def encode(source, target):
    """Mono Opus: about 0.4 MB per minute, exact seeking (long MP3s seek inexactly in the window)."""
    import av
    with av.open(source, metadata_errors='ignore') as inp, av.open(str(target), 'w', format='webm') as out:
        stream = out.add_stream('libopus', rate=48000, layout='mono'); stream.bit_rate = 56000
        resampler = av.AudioResampler(format='s16', layout='mono', rate=48000)
        fifo = av.AudioFifo()
        def push(frames, last=False):
            for f in frames:
                f.pts = None; fifo.write(f)
            while (block := fifo.read(960, partial=last)) is not None:
                block.pts = push.at; push.at += block.samples
                block.time_base = Fraction(1, 48000)
                out.mux(stream.encode(block))
        push.at = 0
        for frame in inp.decode(audio=0):
            push(resampler.resample(frame))
        push(resampler.resample(None), last=True)
        out.mux(stream.encode(None))


def make(source, folder, sound=None):
    folder = Path(folder); folder.mkdir(parents=True, exist_ok=True)
    if sound is None:
        from faster_whisper.audio import decode_audio
        sound = decode_audio(source, sampling_rate=16000)
    temp = folder / 'audio.part'
    encode(source, temp); temp.replace(folder / 'audio.webm')
    (folder / 'waveform.json').write_text(json.dumps(waveform(sound)), encoding='utf-8')
