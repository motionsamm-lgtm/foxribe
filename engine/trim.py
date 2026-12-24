"""Finds the quiet spot for every cut, on a frame of the original file, and writes the kept sound for a check."""
from fractions import Fraction
from pathlib import Path
import numpy as np
import audio as A

STEP = 80               # 5 ms at 16 kHz
AUDIO_ONLY = (60, 1)    # frames per second of the timeline when there is no picture


def media(path):
    """What Premiere needs to know about the file."""
    import av
    with av.open(str(path)) as f:
        video = next((s for s in f.streams.video if not s.disposition & av.stream.Disposition.attached_pic), None)
        sounds = list(f.streams.audio)
        if not sounds:
            raise ValueError('This file has no audio track.')
        length = max([float(s.duration * s.time_base) for s in ([video] if video else sounds) if s.duration] or [0]) or (f.duration or 0) / 1e6
        begin = lambda s: float((s.start_time or 0) * s.time_base)
        fps = Fraction(*AUDIO_ONLY)
        uneven = False
        if video:
            fps = Fraction(video.average_rate or video.guessed_rate or 25)
            for known in (Fraction(24000, 1001), Fraction(30000, 1001), Fraction(60000, 1001), Fraction(48000, 1001), Fraction(120000, 1001), *map(Fraction, (24, 25, 30, 48, 50, 60, 100, 120))):
                if abs(float(fps) / float(known) - 1) < 2e-4:
                    fps = known; break
            else:
                uneven = True
        return dict(fps=[fps.numerator, fps.denominator], uneven=uneven, frames=int(video.frames) if video and video.frames else int(length * fps),
                    width=video.width if video else 0, height=video.height if video else 0,
                    audio=[s.channels for s in sounds], rate=sounds[0].rate,
                    late=round(begin(sounds[0]) - (begin(video) if video else begin(sounds[0])), 4))


class Sound:
    def __init__(self, samples):
        n = len(samples) // STEP
        self.level = np.sqrt(np.mean(samples[:n * STEP].reshape(n, STEP).astype('float64') ** 2, axis=1) + 1e-12)

    def around(self, t, side=.015):
        """The loudest 5 ms close to t."""
        a = max(0, int((t - side) * A.SR / STEP)); b = max(a + 1, int(np.ceil((t + side) * A.SR / STEP)))
        part = self.level[a:b]
        return float(part.max()) if len(part) else 0.0

    def limit(self, t):
        """Below this it is a pause here: well under the voice and close to the background of this place."""
        a = max(0, int((t - 4) * A.SR / STEP)); part = self.level[a:int((t + 4) * A.SR / STEP)]
        if not len(part):
            return 0.0
        voice, ground = np.percentile(part, 85), np.percentile(part, 8)
        return float(min(max(ground * 3, voice * .06), voice * .2))


def spot(sound, window, fps, late, frames):
    """(frame, quiet) for a cut in window = [from, to, best], in seconds of the sound."""
    low, high, best = window
    first, last = int(np.ceil((low + late) * fps)), int(np.floor((high + late) * fps))
    first, last = max(0, first), min(frames, max(last, first))
    options = [(f, f / fps - late) for f in range(first, last + 1)]
    limit = sound.limit(best)
    quiet = [(abs(t - best), f) for f, t in options if sound.around(t) <= limit]
    if quiet:
        return min(quiet)[1], True
    return min(options, key=lambda o: sound.around(o[1]))[0], False


def plan(path, request):
    info = media(path)
    sound = Sound(A.load(path)); fps, late, out = info['fps'][0] / info['fps'][1], info['late'], []
    for joint in request['joints']:
        a, quiet_a = spot(sound, joint['out'], fps, late, info['frames']) if joint['out'] else (0, True)
        b, quiet_b = spot(sound, joint['in'], fps, late, info['frames']) if joint['in'] else (info['frames'], True)
        out.append(dict(joint, out=a, **{'in': b}, ok=bool(quiet_a and quiet_b and b > a)))
    return dict(media=info, joints=out)


def render(path, kept, folder):
    """The kept pieces ([[from, to]] in seconds) of the original sound, joined sample by sample, as a lossless file. Only for the check."""
    import av
    out = Path(folder) / 'trimmed.wav'
    with av.open(str(path)) as f, av.open(str(out), 'w') as w:
        stream = f.streams.audio[0]; rate = stream.rate; layout = 'mono' if stream.channels == 1 else 'stereo'
        target = w.add_stream('pcm_s24le', rate=rate, layout=layout)
        change = av.AudioResampler(format='s32', layout=layout, rate=rate); ranges = [(round(a * rate), round(b * rate)) for a, b in kept]
        at, k, sent = 0, 0, 0

        def write(frame):
            nonlocal at, k, sent
            data = frame.to_ndarray(); channels = 1 if layout == 'mono' else 2; data = data.reshape(-1, channels); start, at = at, at + len(data)
            while k < len(ranges) and ranges[k][0] < at:
                a, b = max(ranges[k][0], start), min(ranges[k][1], at)
                if b > a:
                    piece = av.AudioFrame.from_ndarray(np.ascontiguousarray(data[a - start:b - start]).reshape(1, -1), format='s32', layout=layout)
                    piece.rate = rate; piece.pts = sent; piece.time_base = Fraction(1, rate); sent += b - a
                    w.mux(target.encode(piece))
                if ranges[k][1] > at:
                    break
                k += 1
        for frame in f.decode(stream):
            frame.pts = None
            for part in change.resample(frame):
                write(part)
        for part in change.resample(None):
            write(part)
        w.mux(target.encode(None))
    return str(out)
