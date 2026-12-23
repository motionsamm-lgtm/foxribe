"""Word-by-word comparison of two transcripts, repeat checking, and joining chunks."""
import re

_NUM = {w: str(i) for i, w in enumerate(
    'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen '
    'seventeen eighteen nineteen'.split())}
_NUM.update({w: str((i + 2) * 10) for i, w in enumerate('twenty thirty forty fifty sixty seventy eighty ninety'.split())})
_SAME = {'okay': 'ok', 'alright': 'allright', 'cause': 'because', 'gonna': 'goingto', 'wanna': 'wantto', 'gotta': 'gotto'}


def key(text):
    """Comparison key: ignores case, punctuation and spelling of numbers."""
    t = re.sub(r"[^\w%\u0900-\u097f\u0600-\u06ff]+", '', text.casefold())
    return _SAME.get(t, _NUM.get(t, t))


def matches(a, b):
    """Levenshtein alignment of two key lists -> list of (i or None, j or None), equal pairs only when keys match."""
    n, m = len(a), len(b)
    cost = [list(range(m + 1))] + [[i] + [0] * m for i in range(1, n + 1)]
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            cost[i][j] = min(cost[i - 1][j - 1] + (0 if a[i - 1] == b[j - 1] else 1.2), cost[i - 1][j] + 1, cost[i][j - 1] + 1)
    out, i, j = [], n, m
    while i or j:
        if i and j and a[i - 1] == b[j - 1] and abs(cost[i][j] - cost[i - 1][j - 1]) < 1e-9:
            i -= 1; j -= 1; out.append((i, j))
        elif i and j and abs(cost[i][j] - cost[i - 1][j - 1] - 1.2) < 1e-9 and a[i - 1] != b[j - 1]:
            i -= 1; j -= 1; out.append((i, None)); out.append((None, j))
        elif i and abs(cost[i][j] - cost[i - 1][j] - 1) < 1e-9:
            i -= 1; out.append((i, None))
        else:
            j -= 1; out.append((None, j))
    return out[::-1]


COINS = {'dollars': '$', 'dollar': '$', 'pounds': '£', 'pound': '£', 'euros': '€', 'euro': '€'}
LOOSE = {'yup': 'yep', 'gonna': 'goingto', 'wanna': 'wantto', 'gotta': 'gotto', 'kinda': 'kindof', 'k': 'thousand', 'names': 'nameis'}


def plain(word):
    """One spelling for things that sound the same, so that a difference in writing is not shown as a doubt."""
    k = key(word)
    return LOOSE.get(k, ''.join(key(p) for p in number_words(int(k)).split()) if k.isdigit() and len(k) < 13 else k)


def differences(a, b):
    """Spans where two word lists disagree: [(i0, i1, j0, j1)]. Joined-up spellings count as agreement."""
    ka, kb = [key(w) for w in a], [key(w) for w in b]
    spans, i, j, open_ = [], 0, 0, None
    for x, y in matches(ka, kb) + [(len(a), len(b))]:
        if x is not None and y is not None:
            if open_:
                spans.append((open_[0], x, open_[1], y)); open_ = None
            i, j = x + 1, y + 1
        elif open_ is None:
            open_ = (i, j)
    said = lambda words: ''.join(plain(part) for w in words for part in spoken(w).split()).replace('ahundred', '1hundred').replace('athousand', '1thousand')      # "1%" is "one percent"
    def same(s):
        # With the word before it too: "$15" against "fifteen dollars" shows up as an extra "dollars" after a matching number.
        return any(said(a[max(0, s[0] - n):s[1]]) == said(b[max(0, s[2] - n):s[3]]) for n in (0, 1))
    def trim(s):
        # "£5 more" against "five pounds to more": only "to" is extra, the coin name is already in the number
        i0, i1, j0, j1 = s
        coin = lambda words, at, other, k: at and k < len(other) and key(other[k]) in COINS and COINS[key(other[k])] in words[at - 1]
        if i0 == i1 and coin(a, i0, b, j0): j0 += 1
        elif j0 == j1 and coin(b, j0, a, i0): i0 += 1
        return i0, i1, j0, j1
    return [trim(s) for s in spans if not same(s)]


def repeat_at(keys, i0, i1):
    """If keys[i0:i1] is a second copy of the words right before or after it, return (first copy, second copy) spans."""
    n = i1 - i0
    if n <= 0:
        return None
    if i0 - n >= 0 and keys[i0 - n:i0] == keys[i0:i1]:
        return (i0 - n, i0), (i0, i1)
    if i1 + n <= len(keys) and keys[i1:i1 + n] == keys[i0:i1]:
        return (i0, i1), (i1, i1 + n)
    return None


def join_overlap(left, right, share_start, share_end):
    """Join two word lists that both cover [share_start, share_end], using word times.

    Finds the longest run of matching words whose times agree and switches lists in the middle of it."""
    if not left or not right:
        return left + right
    li = [i for i, w in enumerate(left) if w['end'] > share_start - .3]
    ri = [j for j, w in enumerate(right) if w['start'] < share_end + .3]
    best = None
    for i in li:
        for j in ri:
            n = 0
            while i + n < len(left) and j + n < len(right) and key(left[i + n]['text']) == key(right[j + n]['text']) \
                    and abs(left[i + n]['start'] - right[j + n]['start']) < .6:
                n += 1
            if n and (best is None or n > best[0]):
                best = (n, i, j)
    if best:
        n, i, j = best
        return left[:i + (n + 1) // 2] + right[j + (n + 1) // 2:]
    middle = (share_start + share_end) / 2
    return [w for w in left if (w['start'] + w['end']) / 2 < middle] + [w for w in right if (w['start'] + w['end']) / 2 >= middle]


def make_lines(words, max_chars=160, gap=1.0):
    """Readable lines: end at sentence punctuation, at a clear pause or a speaker change."""
    lines, current = [], []

    def flush():
        nonlocal current
        if current:
            line = dict(start=current[0]['start'], end=max(w['end'] for w in current), text=' '.join(w['text'] for w in current), words=current)
            if current[0].get('speaker'): line['speaker'] = current[0]['speaker']
            lines.append(line); current = []
    for w in words:
        if current:
            size = sum(len(x['text']) + 1 for x in current)
            ended = re.search(r'[.!?\u0964\u06d4\u3002\uff01\uff1f]["\')\]]*$', current[-1]['text'])
            if (w['start'] - current[-1]['end'] >= gap or w.get('speaker') != current[-1].get('speaker')
                    or (ended and size >= 25) or (size >= max_chars * .6 and current[-1]['text'][-1] in ',;:') or size >= max_chars):
                flush()
        current.append(w)
    flush()
    return lines


def borrow_times(words, timed, start, end):
    """Give words the times of the matching words in another transcript; spread the rest evenly between them."""
    for w in words:
        w['start'] = w['end'] = None
    for i, j in matches([key(w['text']) for w in words], [key(w['text']) for w in timed]):
        if i is not None and j is not None:
            words[i]['start'], words[i]['end'] = timed[j]['start'], timed[j]['end']
    i = 0
    while i < len(words):
        if words[i]['start'] is not None:
            i += 1; continue
        k = i
        while k < len(words) and words[k]['start'] is None:
            k += 1
        a = words[i - 1]['end'] if i else start
        b = words[k]['start'] if k < len(words) else end
        b = max(b, a)
        if k == len(words): b = min(b, a + .4 * (k - i))
        if not i: a = max(a, b - .4 * (k - i))
        for n in range(i, k):
            words[n]['start'] = a + (b - a) * (n - i) / (k - i); words[n]['end'] = a + (b - a) * (n - i + 1) / (k - i)
        i = k


ONES = ('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen '
        'eighteen nineteen').split()
TENS = 'x x twenty thirty forty fifty sixty seventy eighty ninety'.split()


def number_words(n):
    for size, name in ((10**9, 'billion'), (10**6, 'million'), (1000, 'thousand'), (100, 'hundred')):
        if n >= size:
            return f'{number_words(n // size)} {name}' + (f' {number_words(n % size)}' if n % size else '')
    return ONES[n] if n < 20 else TENS[n // 10] + (f' {ONES[n % 10]}' if n % 10 else '')


def spoken(word):
    """How an English number is said. Used only to time words; the transcript keeps its own spelling."""
    m = re.fullmatch(r'[^\w$£€]*([$£€]?)(\d{1,3}(?:,\d{3})+|\d{1,12})(\.\d+)?([kKmM]|%|th|st|nd|rd|s)?[^\w%]*', word)
    if not m:
        return word
    coin, whole, part, tail = m.groups()
    n = int(whole.replace(',', ''))
    year = 1100 <= n <= 1999 and not coin and ',' not in whole and n % 100
    text = f'{number_words(n // 100)} {number_words(n % 100)}' if year else number_words(n)
    if part:
        text += ' point ' + ' '.join(ONES[int(c)] for c in part[1:])
    text += {'k': ' thousand', 'm': ' million', '%': ' percent'}.get((tail or '').lower(), '')
    return text + {'$': ' dollars', '£': ' pounds', '€': ' euros'}.get(coin, '')
