"""Cross-check of two transcripts, and the repeat check that listens to the audio instead of the text."""
import re
from difflib import SequenceMatcher
import numpy as np
import merge as M

QWEN_TRUST = 0.2      # Qwen's votes run about five times stronger than Whisper's (median, development clips); this evens them out
PASSAGE = 4           # from this many extra words on, it is a dropped passage and not a word choice
PASSAGE_COST = -2.5   # both votes together, per extra word: speech that was really said costs less than this
KEEP_WORDS = 7        # how much evidence it takes to leave out words that one model heard and the other did not
NAME_HELP = 12        # head start for a listed name that sounds like the other version; it stays marked as doubtful
MARK_RATE = 10        # several people: at most this many marks per minute
LOW = 0.6             # a word both models agree on is still doubtful when the main model was this unsure


def spans_of(main, other):
    return M.differences([w['text'] for w in main], [w['text'] for w in other])


def variants(main, other):
    """Candidate texts for a chunk: the main version, then the main version with one disagreement swapped each."""
    texts = [' '.join(w['text'] for w in main)]
    spans = spans_of(main, other)
    for i0, i1, j0, j1 in spans:
        texts.append(' '.join(w['text'] for w in main[:i0] + tidy(main, i0, i1, other[j0:j1]) + main[i1:]))
    return spans, texts


def tidy(main, i0, i1, new):
    """Fit swapped-in words to the sentence around them (capital letter and final punctuation)."""
    new = [dict(w) for w in new]
    if not new:
        return new
    first = new[0]['text']
    starts = i0 == 0 or main[i0 - 1]['text'][-1:] in '.!?\u0964'
    if starts and first[:1].islower():
        new[0]['text'] = first[:1].upper() + first[1:]
    elif not starts and first[:1].isupper() and first[1:].islower() and i0 < i1 and main[i0]['text'][:1].islower():
        new[0]['text'] = first[:1].lower() + first[1:]
    tail = re.search(r'[^\w]*$', main[i1 - 1]['text']).group() if i1 > i0 else ''
    new[-1]['text'] = re.sub(r'[.,!?;:]*$', '', new[-1]['text']) + tail
    return new


def note(words, at, text, start=None, end=None):
    """Leave a "possible missing word" mark before words[at]: the text one model heard there ('' = speech without text).

    It sits on the word before the gap, or on the first word when there is none before it."""
    if not words:
        return
    w, name = (words[at - 1], 'missed') if at else (words[0], 'missed_before')
    old = w.get(name)
    if old is None or (M.key(text) not in M.key(old)):
        w[name] = text if not old or M.key(old) in M.key(text) else f'{old} {text}'
    if start is not None:
        w[name + '_at'] = [round(min(start, (w.get(name + '_at') or [start])[0]), 3), round(max(end, (w.get(name + '_at') or [0, end])[1]), 3)]


def mark_only(main, other):
    """The simpler check: the first model's text stays as it is, every disagreement becomes a mark."""
    for w in main:
        w['agree'] = True
        if w.get('prob', 1) < LOW: w['low'] = True
    for i0, i1, j0, j1 in spans_of(main, other):
        text = ' '.join(w['text'] for w in other[j0:j1])
        if i0 == i1: note(main, i0, text)
        for k, w in enumerate(main[i0:i1]):
            w.update(agree=False, low=True, alt=text, alt_with_previous=k > 0)
    return main


def choose(main, other, spans, gain_a, gain_b, writer='whisper', names='', keep_heard=None):
    """Pick the better supported side of every disagreement.

    gain_a (Qwen) / gain_b (Whisper): how much more likely each model finds the audio with the swap (log probability, + = swap is better)."""
    out, at, listed, notes = [], 0, listed_names(names), []
    for w in main:
        w['agree'] = True
    for (i0, i1, j0, j1), a, b in zip(spans, gain_a, gain_b):
        out += main[at:i0]; at = i1
        mine, theirs = main[i0:i1], tidy(main, i0, i1, other[j0:j1])
        repeat_mine = M.repeat_at([M.key(w['text']) for w in main], i0, i1) if not theirs else None
        repeat_theirs = M.repeat_at([M.key(w['text']) for w in other], j0, j1) if not mine else None
        if repeat_mine:                      # only one model heard it twice: keep it for now, the audio check decides
            picked, alt = mine, ''
        elif repeat_theirs:
            picked, alt = theirs, ''
        else:
            # Equal votes where Qwen writes (languages other than English) and where a listed name is in question.
            named_mine, named_theirs = (any(M.key(w['text']) in listed for w in side) for side in (mine, theirs))
            help_ = NAME_HELP * (named_theirs - named_mine) if named_mine != named_theirs and alike(mine, theirs) else 0
            vote = a * (1 if named_mine or named_theirs or writer == 'qwen' else QWEN_TRUST) + b + help_
            # Leaving words out always scores better than writing them, and a word that is wrongly there is marked and easy to
            # remove, while one that is wrongly gone is hard to notice. So removing words needs clear evidence.
            if not mine or not theirs:
                vote += KEEP_WORDS if theirs else -KEEP_WORDS
            swap = vote > 0
            extra = len(theirs) - len(mine)
            if abs(extra) >= PASSAGE:
                # A longer text always scores lower than leaving words out, so a gap would win by default.
                # Judge the passage per word instead: keep it unless both models find it implausible.
                longer = a + b if extra > 0 else -(a + b)
                swap = (longer / abs(extra) > PASSAGE_COST) == (extra > 0)
            if keep_heard is not None and len(theirs) > len(mine) and a > keep_heard:
                swap = True                      # several people: words only the second model heard are usually real
            # Same number of words, and one version is a stutter ("the the" / "that the"): both models heard every word,
            # and models lean towards tidy sentences, so believe the stutter if the model that heard it stands by it.
            if len(mine) == len(theirs):
                stutter_mine = M.repeat_at([M.key(w['text']) for w in main], i0, i1)
                stutter_theirs = M.repeat_at([M.key(w['text']) for w in other], j0, j1)
                own, others = (b, a) if writer == 'whisper' else (a, b)
                if stutter_theirs and not stutter_mine and others > 0: swap = True
                if stutter_mine and not stutter_theirs and own < 0: swap = False
            picked, alt = (theirs, mine) if swap else (mine, theirs)
            alt = ' '.join(w['text'] for w in alt)
        for w in picked:
            w['agree'] = False; w['low'] = True; w['alt'] = alt
            if repeat_mine or repeat_theirs: w['maybe_repeat'] = True
        if picked:
            for w in picked[1:]:
                w['alt_with_previous'] = True    # one disagreement can cover several words; accept them together
        elif alt:
            notes.append((len(out), alt))        # the other model heard extra words here
        out += picked
    out += main[at:]
    for k, text in notes:
        note(out, k, text)
    for w in out:
        if w.get('prob', 1) < LOW:
            w['low'] = True
    return out


def listed_names(names):
    return {M.key(part) for name in names.split(',') for part in name.split() if len(M.key(part)) > 2}


def alike(a, b):
    a, b = (''.join(M.key(w['text']) for w in side) for side in (a, b))
    return bool(a and b) and SequenceMatcher(None, a, b).ratio() >= .6


def take_names(plain, hinted, names):
    """Use a names list without its side effect: a hinted Whisper sometimes skips whole passages.

    The text comes from a listen without hints. From the hinted listen only a listed name is taken, and only in place
    of words that already sound much like it, so a list can neither remove text nor insert a name nobody said."""
    listed, out, at = listed_names(names), [], 0
    for i0, i1, j0, j1 in spans_of(plain, hinted):
        if i0 == i1 or not any(M.key(w['text']) in listed for w in hinted[j0:j1]):
            continue
        if alike(plain[i0:i1], hinted[j0:j1]):
            out += plain[at:i0] + tidy(plain, i0, i1, hinted[j0:j1]); at = i1
    return out + plain[at:]


def repeats(keys, longest=14):
    """Every place where a run of words is directly followed by the same run: [(start, length)], longest runs first."""
    found, i = [], 0
    while i < len(keys):
        for n in range(min(longest, (len(keys) - i) // 2), 0, -1):
            if keys[i:i + n] == keys[i + n:i + 2 * n]:
                found.append((i, n)); break
        i += 1
    return found


def loud_seconds(audio, start, end, floor, sr=16000):
    piece = audio[max(0, int(start * sr)):int(end * sr)]
    n = len(piece) // 160
    if not n:
        return 0.0
    rms = np.sqrt(np.mean(piece[:n * 160].reshape(n, 160) ** 2, axis=1))
    return float(np.sum(rms > floor)) * .01


def carry(gone, words, at):
    """Marks on removed words move to the word that takes their place."""
    for w in gone:
        for name in ('missed', 'missed_before'):
            if w.get(name):
                note(words, min(at, len(words)), w[name])


def check_audio(words, chunk, audio):
    """Remove a repeated copy only when the audio has a single sound for both copies."""
    if len(words) < 2:
        return words
    piece = audio[int(chunk['start'] * 16000):int(chunk['end'] * 16000)]
    n = len(piece) // 160
    rms = np.sqrt(np.mean(piece[:n * 160].reshape(n, 160) ** 2, axis=1)) if n else np.zeros(1)
    floor = max(float(np.percentile(rms, 95)) * .06, 1e-4)
    changed = True
    while changed:
        changed = False
        for i, n in repeats([M.key(w['text']) for w in words]):
            one, two = words[i:i + n], words[i + n:i + 2 * n]
            seconds = [sum(loud_seconds(audio, w['start'], w['end'], floor) for w in part) for part in (one, two)]
            letters = sum(len(M.key(w['text'])) for w in one)
            need = max(.05, min(.022 * letters, .35 * max(seconds)))
            if min(seconds) >= need:
                for w in one + two: w['heard_twice'] = True
                continue
            if all(w.get('agree') for w in one + two):
                for w in one + two: w['low'] = True      # both models heard it twice; keep it, but flag it
                continue
            drop = i if seconds[0] < seconds[1] else i + n
            kept = two if drop == i else one
            a, b = min(w['start'] for w in one), max(w['end'] for w in two)
            gone = words[drop:drop + n]
            words = words[:drop] + words[drop + n:]
            carry(gone, words, drop)
            note(words, i + n, ' '.join(w['text'] for w in one), *((min(w['start'] for w in gone), max(w['end'] for w in gone))))
            if n == 1:
                kept[0]['start'], kept[0]['end'] = a, b
            changed = True
            break
    return words


def check_line_ends(lines, audio):
    """Long-form Whisper can write the end of a line again at the start of the next one. Remove a copy only when the audio
    has a single sound for both; returns all words in one list."""
    n = len(audio) // 160
    rms = np.sqrt(np.mean(audio[:n * 160].reshape(n, 160) ** 2, axis=1)) if n else np.zeros(1)
    out = []
    for line in lines:
        line = list(line)
        while line and out:
            size = next((k for k in range(min(14, len(out), len(line)), 0, -1)
                         if [M.key(w['text']) for w in out[-k:]] == [M.key(w['text']) for w in line[:k]]), 0)
            if not size:
                break
            one, two = out[-size:], line[:size]
            near = rms[max(0, int(one[0]['start'] * 100) - 1500):int(two[-1]['end'] * 100) + 1500]
            floor = max(float(np.percentile(near, 95)) * .06, 1e-4) if len(near) else 1e-4
            seconds = [sum(loud_seconds(audio, w['start'], w['end'], floor) for w in part) for part in (one, two)]
            letters = sum(len(M.key(w['text'])) for w in one)
            if min(seconds) >= max(.05, min(.022 * letters, .35 * max(seconds))):
                break                                 # two real sounds: the speaker did repeat it
            if size == 1:
                one[0]['end'] = max(one[0]['end'], two[0]['end'])
            line = line[size:]
        out += line
    return out


def strongest_doubts(words, chunks, heard, minutes, rate=MARK_RATE):
    """Several people: compare the finished text with the second listen and mark only the biggest, surest differences.

    heard is the second model's word list per chunk, or None when there was no second listen (then the least sure words are marked)."""
    found = []
    if heard is None:
        found = [(1 - w['prob'], k, k + 1, None) for k, w in enumerate(words) if w.get('prob', 1) < LOW]
    for n, (c, other) in enumerate(zip(chunks, heard or [])):
        joined = n + 1 < len(chunks) and chunks[n + 1]['overlap']          # the next chunk shares audio with this one
        end = chunks[n + 1]['start'] if joined else c['end']
        own = [k for k, w in enumerate(words) if c['start'] <= (w['start'] + w['end']) / 2 < end]
        if not own:
            continue
        first, part = own[0], words[own[0]:own[-1] + 1]
        for i0, i1, j0, j1 in spans_of(part, other):
            if (c['overlap'] and i0 == 0) or (joined and i1 == len(part)):
                continue
            mine, theirs = part[i0:i1], other[j0:j1]
            sure = sum(w['prob'] for w in theirs) / len(theirs) if theirs else .5
            unsure = 1 - min((w['prob'] for w in mine), default=.5)
            found.append((max(len(mine), len(theirs)) * (sure + unsure), first + i0, first + i1, ' '.join(w['text'] for w in theirs)))
    for _, i0, i1, text in sorted(found, key=lambda f: -f[0])[:round(rate * minutes)]:
        if i0 == i1:
            note(words, i0, text)
        for k, w in enumerate(words[i0:i1]):
            w['low'] = True
            if text is not None:
                w.update(alt=text, alt_with_previous=k > 0)
    return words


def uncovered(words, speech, least=.6):
    """Stretches of detected speech that no word claims: something was said there and is missing from the text."""
    out = []
    for a, b in speech:
        cursor = a
        for w in sorted(words, key=lambda w: w['start']):
            if w['end'] <= cursor or w['start'] >= b:
                continue
            if w['start'] - cursor >= least:
                out.append((cursor, w['start']))
            cursor = max(cursor, w['end'])
        if b - cursor >= least:
            out.append((cursor, b))
    return out


def around(words, a, b, neighbours=5):
    """The words next to an uncovered stretch: (first, last + 1, position of the stretch)."""
    middle = (a + b) / 2
    at = sum(1 for w in words if (w['start'] + w['end']) / 2 < middle)
    return max(0, at - neighbours), min(len(words), at + neighbours), at


def extra_words(known, heard, at):
    """Words in a fresh listen that belong in the gap, between neighbours both versions agree on: (first, last + 1, words).

    A long passage may also replace up to three words beside the gap that were heard differently this time."""
    for i0, i1, j0, j1 in spans_of(known, heard):
        added, clean = (j1 - j0) - (i1 - i0), i0 == i1 and abs(i0 - at) <= 1
        passage = i1 - i0 <= 3 and added >= PASSAGE and i0 - 1 <= at <= i1 + 1
        if added > 0 and (clean or passage):
            before, after = i0 == 0 or j0 > 0, i1 == len(known) or j1 < len(heard)
            if before and after:
                return i0, i1, [dict(w) for w in heard[j0:j1]]
    return 0, 0, []


def join_gaps(gaps, words):
    """Neighbouring uncovered stretches with no word between them are one stretch."""
    out = []
    for a, b in gaps:
        if out and not any(out[-1][1] <= (w['start'] + w['end']) / 2 <= a for w in words):
            out[-1] = (out[-1][0], b)
        else:
            out.append((a, b))
    return out


def pieces(words, size=8.0):
    """Split timed words into groups of at most `size` seconds, cut between words at the longest pauses."""
    span = words[-1]['end'] - words[0]['start'] if words else 0
    if len(words) < 2 or span <= size:
        return [words] if words else []
    def worth(i):
        place = ((words[i]['start'] + words[i - 1]['end']) / 2 - words[0]['start']) / span
        return min(words[i]['start'] - words[i - 1]['end'], 1) + .3 * min(place, 1 - place)
    k = max(range(1, len(words)), key=worth)
    return pieces(words[:k], size) + pieces(words[k:], size)


def windows(words, size=8.0):
    """(start, end, first word, last word + 1) of short pieces of a chunk, each with a little room but no part of a neighbouring word."""
    groups, out, at = pieces(words, size), [], 0
    for i, g in enumerate(groups):
        before = groups[i - 1][-1]['end'] if i else g[0]['start'] - .3
        after = groups[i + 1][0]['start'] if i + 1 < len(groups) else g[-1]['end'] + .3
        start = max(g[0]['start'] - .3, min(g[0]['start'], (before + g[0]['start']) / 2))
        end = min(g[-1]['end'] + .3, max(g[-1]['end'], (after + g[-1]['end']) / 2))
        out.append((max(0, start), end, at, at + len(g))); at += len(g)
    return out


def mark_differences(words, first, last, heard):
    """Compare words[first:last] with a second, short listen. Only adds marks; the text stays as it is."""
    part = words[first:last]
    for i0, i1, j0, j1 in spans_of(part, heard):
        text = ' '.join(w['text'] for w in heard[j0:j1])
        if i0 == i1:
            keys = [M.key(w['text']) for w in heard[j0:j1]]
            outside = words[max(0, first - len(keys)):first] if i0 == 0 else words[last:last + len(keys)] if i0 == len(part) else []
            if [M.key(w['text']) for w in outside] == keys:
                continue                          # the neighbouring piece already has these words
            at = first + i0
            if any(w.get('low') and M.key(w['text']) in keys for w in words[max(0, at - 1):at + 1]):
                continue                          # this very word is already marked beside the gap
            note(words, at, text, words[at - 1]['end'] if at else words[0]['start'], words[at]['start'] if at < len(words) else words[-1]['end'] + .3)
        elif not any(w.get('low') for w in part[i0:i1]):
            for k, w in enumerate(part[i0:i1]):
                w.update(low=True, alt=text, alt_with_previous=k > 0)


def note_overlap(words, side):
    """After two overlapping chunks were joined: mark words that one of them had and the joined text lost.

    The outer words of a chunk may be cut in half, so they don't count."""
    side = side[1:-1]
    if not side or not words:
        return
    a, b = side[0]['start'] - .2, side[-1]['end'] + .2
    near = [i for i, w in enumerate(words) if a <= (w['start'] + w['end']) / 2 <= b]
    if near:
        for i0, i1, j0, j1 in spans_of(words[near[0]:near[-1] + 1], side):
            if i0 == i1 and 0 < i0 < len(near):
                note(words, near[0] + i0, ' '.join(w['text'] for w in side[j0:j1]), side[j0]['start'], side[j1 - 1]['end'])
