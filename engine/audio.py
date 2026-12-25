"""Decoding, level repair, speech detection and safe chunking."""
from dataclasses import dataclass, field
import numpy as np
from mac import PC, SYSTEM

SR = 16000
FRAME = 512  # Silero window, 32 ms
MAX_CHUNK = 28.0
OVERLAP = 5.0


@dataclass
class Chunk:
    start: float            # seconds in the recording, padding included
    end: float
    speech: list = field(default_factory=list)   # [(start, end)] in recording time
    overlap: bool = False   # True when it shares audio with the previous chunk (no silence to cut at)


def load(path):
    """Decode anything PyAV can read to 16 kHz mono and lift very quiet recordings."""
    from faster_whisper.audio import decode_audio
    try:
        audio = decode_audio(path, sampling_rate=SR)
    except IndexError:                   # PyAV: no audio stream
        audio = []
    except FileNotFoundError:
        raise ValueError('The file was moved or deleted. Add it again from where it is now.') from None
    except PermissionError:
        raise ValueError(f'{SYSTEM} does not allow opening this file. Close the program that is using it, or copy the file to another folder.') from None
    except MemoryError:
        raise ValueError(f'This recording is too long for the memory of this {PC}. Close other programs, or split the recording into parts.') from None
    except (OSError, ValueError) as error:
        raise ValueError(f'This file could not be read. It may be damaged or still copying. Check that it plays in a video player, then try again. ({error.__class__.__name__})') from None
    if not len(audio):
        raise ValueError('This file has no sound in it. Choose a recording with an audio track.')
    return fix_level(audio)


def fix_level(audio):
    """Only touches recordings that are far too quiet; normal audio passes through unchanged."""
    audio = audio - float(np.mean(audio))
    n = len(audio) // 1600
    if not n:
        return audio
    rms = np.sqrt(np.mean(audio[:n * 1600].reshape(n, 1600) ** 2, axis=1))
    loud = float(np.percentile(rms, 95))
    if loud < 1e-5 or loud >= 0.02:      # digital silence, or already fine (about -34 dBFS and up)
        return audio
    return np.clip(audio * min(0.08 / loud, 400), -1, 1).astype('float32')


def speech_probabilities(audio):
    from faster_whisper.vad import get_vad_model
    padded = np.pad(audio, (0, -len(audio) % FRAME)).astype('float32')
    model = get_vad_model()
    # Long files go through in blocks so memory stays flat.
    out, block = [], FRAME * 20000
    for i in range(0, len(padded), block):
        out.append(np.asarray(model(padded[None, i:i + block])).reshape(-1))
    return np.concatenate(out)


def speech_regions(audio):
    """[(start, end)] of detected speech, tight, without padding."""
    probs, total = speech_probabilities(audio), len(audio) / SR
    out = []
    for a, b in _regions(probs, total):
        if b - a <= MAX_CHUNK / 2:
            out.append((a, b)); continue
        # A long stretch without a clear pause: look again for shorter breaths to cut at.
        i, j = round(a * SR / FRAME), round(b * SR / FRAME)
        fine = _regions(probs[i:j], b - a, off=.5, min_silence=.09)
        out += [(a + x, a + y) for x, y in fine] or [(a, b)]
    return out


def _regions(probs, total, on=0.5, off=0.3, min_silence=0.16, min_speech=0.1):
    step, regions, start, quiet = FRAME / SR, [], None, 0
    for i, p in enumerate(probs):
        if start is None:
            if p >= on:
                start, quiet = i, 0
        elif p < off:
            quiet += 1
            if quiet * step >= min_silence:
                regions.append((start, i - quiet + 1)); start = None
        else:
            quiet = 0
    if start is not None:
        regions.append((start, len(probs) - quiet))
    return [(a * step, min(b * step, total)) for a, b in regions if (b - a) * step >= min_speech]


def make_chunks(regions, total, max_len=MAX_CHUNK, split_gap=2.0, pad=0.3):
    """Group speech into chunks under 30 s, cutting only inside real silences.

    A stretch with no silence to cut at is covered by overlapping chunks instead."""
    groups, current = [], []

    def flush():
        nonlocal current
        if current:
            groups.append(current); current = []
    for region in regions:
        if current and region[0] - current[-1][1] >= split_gap:
            flush()
        current.append(region)
        while current[-1][1] - current[0][0] > max_len and len(current) > 1:
            # Cut at the longest silence that leaves a useful first part.
            gaps = [(current[i + 1][0] - current[i][1], i) for i in range(len(current) - 1)
                    if current[i][1] - current[0][0] <= max_len]
            if not gaps:
                gaps = [(0, 0)]
            late = [g for g in gaps if current[g[1]][1] - current[0][0] >= max_len * .4] or gaps
            _, i = max(late)
            groups.append(current[:i + 1]); current = current[i + 1:]
    flush()
    chunks = []
    for n, group in enumerate(groups):
        a, b = group[0][0], group[-1][1]
        before = (a - groups[n - 1][-1][1]) / 2 if n else a
        after = (groups[n + 1][0][0] - b) / 2 if n + 1 < len(groups) else total - b
        lo, hi = a - min(pad, before), b + min(pad, after)
        if b - a <= max_len:
            chunks.append(Chunk(lo, hi, group)); continue
        t, first = lo, True
        while True:
            stop = min(hi, t + max_len)
            if hi - stop < OVERLAP:
                stop = min(hi, t + max_len + 1.5)
            chunks.append(Chunk(t, stop, [(max(x, t), min(y, stop)) for x, y in group if y > t and x < stop], not first))
            if stop >= hi - .01:
                break
            t, first = stop - OVERLAP, False
    return chunks


def cut(audio, start, end):
    return audio[max(0, round(start * SR)):round(end * SR)]
