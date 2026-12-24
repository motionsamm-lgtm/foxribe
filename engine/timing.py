"""Times for words that were typed or picked after the transcription (no models in here)."""

AROUND = 5.0            # seconds of neighbouring words to align along with the changed ones
LONGEST = 24.0


def windows(words, total):
    """Pieces of the recording to align: every changed word, with known words around it so text and sound match at both ends."""
    out, i, n = [], 0, len(words)
    while i < n:
        if not words[i].get('est'):
            i += 1; continue
        first = i
        while first and words[i]['s'] - words[first - 1]['s'] < AROUND:
            first -= 1
        last, still = i + 1, i
        while last < n and words[last]['e'] - words[first]['s'] < LONGEST and (words[last].get('est') or words[last]['e'] - words[still]['e'] < AROUND):
            if words[last].get('est'):
                still = last
            last += 1
        # Stop at a known word when there is one: a guessed edge may leave its own sound outside.
        before = words[first - 1]['e'] if first else 0.0
        after = words[last]['s'] if last < n else total
        slack = .3 if not (words[first].get('est') or words[last - 1].get('est')) else .8
        out.append(dict(first=first, last=last, todo=[k for k in range(i, last) if words[k].get('est')],
                        start=max(0.0, min(before, words[first]['s']) if words[first]['s'] - before < slack else words[first]['s'] - slack),
                        end=min(total, max(after, words[last - 1]['e']) if after - words[last - 1]['e'] < slack else words[last - 1]['e'] + slack)))
        i = last
    return out


def place(words, windows, found):
    """[[start, end] or None] per word. A measured time never crosses a neighbour whose time was already exact."""
    out = [None] * len(words)
    for window, times in zip(windows, found):
        for k in window['todo']:
            at = times[k - window['first']] if times and k - window['first'] < len(times) else None
            if at is None:
                continue
            low = next((words[j]['e'] for j in range(k - 1, -1, -1) if not words[j].get('est')), 0.0)
            high = next((words[j]['s'] for j in range(k + 1, len(words)) if not words[j].get('est')), float('inf'))
            a, b = window['start'] + at[0], window['start'] + at[1]
            if high <= low:                      # typed between two words that touch: a sliver at the seam
                a = b = low
            a = min(max(a, low), high); b = min(max(b, a), high)
            out[k] = [round(a, 3), round(max(b, a + .02), 3)]
    return out


def off_pauses(times, offset, regions):
    """A word that seems to cover a pause belongs to the speech after it, and the word before it lasts until the pause."""
    out = [tuple(at) if at else None for at in times]
    for k, at in enumerate(out):
        if not at:
            continue
        a, b = at[0] + offset, at[1] + offset
        parts = [(x, y) for x, y in regions if y > a + .02 and x < b + .12]
        if parts and parts[-1][0] > a + .1:
            begin = parts[-1][0]
            out[k] = (begin - offset, max(b, begin + .06) - offset)
            before = next((y for x, y in reversed(regions) if y < begin), None)
            if k and out[k - 1] and before is not None and 0 < before - offset - out[k - 1][1] < .6:
                out[k - 1] = (out[k - 1][0], before - offset)
    return out
