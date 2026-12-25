"""Made-up recordings, spoken by the Mac's own voices, to compare the Mac engine with the Windows engine.

  python3 bench/made_up.py clips FOLDER                       (Mac only) makes the recordings
  python3 bench/made_up.py download HOME ENGINE PART...       real downloads, stopped halfway once and continued
  python3 bench/made_up.py run FOLDER NAME ENGINE...          transcribes them all; results in FOLDER/NAME
  python3 bench/made_up.py compare FOLDER NAME NAME           how much two sets of results differ"""
import difflib, json, os, re, subprocess, sys, time
from pathlib import Path

# Pauses are in milliseconds. Retakes and doubled words are on purpose: they must stay in the text.
CLIPS = {
    'pauses': ('Samantha', 'en', 'whale', 'one', ['Most people start a project with energy, but they finish it with excuses.', 1800, 'If a task has no date, it never happens.', 3000,
               'When we measured the work,', 900, 'half of the time went into looking for files.', 600, 'Not editing.', 700, 'Not writing.', 1500, 'Just looking for files.']),
    'retakes': ('Daniel', 'en', 'whale', 'one', ['The biggest mistake is waiting', 700, 'The biggest mistake is waiting too long.', 1200, 'We we need to ship the the first version early.', 900,
                'It costs one thousand two hundred dollars, and it takes three weeks.', 800, 'It costs one thousand three hundred dollars, and it takes three weeks.']),
    'german': ('Anna', 'de', 'whale', 'one', ['Guten Morgen, heute sprechen wir über die Planung für das nächste Jahr.', 1200, 'Jede Aufgabe braucht ein Datum und eine Person.', 900, 'Größere Projekte teilen wir in kleine Schritte.']),
    'quick': ('Samantha', 'en', 'cheetah', 'one', ['This is the quick mode.', 800, 'It uses the small and fast model, and it does not check twice.']),
    'talk': (('Samantha', 'Daniel'), 'en', 'whale', 'several', ['Good morning. Did you finish the report about the new office?', 500, 'Almost. I still need the numbers for October and November.', 400,
             'I can send them to you before lunch.', 600, 'Perfect. Then we can talk about the budget in the afternoon.', 500, 'Sounds good. Let us meet at three.', 400, 'Three is fine. See you then.']),
}
words = lambda text: re.findall(r"[^\W_]+(?:'[^\W_]+)?", text.lower())


def clips(folder):
    folder.mkdir(parents=True, exist_ok=True)
    for name, (voice, language, _, _, parts) in CLIPS.items():
        voices, sound, turn = (voice if isinstance(voice, tuple) else (voice,)), b'', 0
        for part in parts:
            if isinstance(part, int):
                sound += bytes(part * 32); continue
            made = folder / 'part.wav'
            subprocess.run(['say', '-v', voices[turn % len(voices)], '-o', str(made), '--file-format=WAVE', '--data-format=LEI16@16000', part], check=True)
            data = made.read_bytes(); at = data.index(b'data'); sound += data[at + 8:]; made.unlink(); turn += 1
        if len(sound) < 64000:
            raise SystemExit(f'{name}: the voice of this Mac said nothing')
        import wave
        with wave.open(str(folder / f'{name}.wav'), 'wb') as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000); w.writeframes(sound)
        (folder / f'{name}.said.txt').write_text(' '.join(p for p in parts if isinstance(p, str)), encoding='utf-8')
        print(name, round(len(sound) / 32000, 1), 's')


def download(home, engine, parts):
    env = {**os.environ, 'WHALE_HOME': str(home), 'HF_HOME': str(home / 'none')}
    status = lambda: json.loads(subprocess.run([*engine, '--setup-status'], env=env, capture_output=True, text=True, encoding='utf-8', check=True).stdout.splitlines()[-1])
    start = lambda: subprocess.Popen([*engine, '--setup', *parts], env=env, stdout=subprocess.PIPE, text=True, encoding='utf-8')
    child = start()
    for line in child.stdout:
        if json.loads(line).get('done', 0) > 3e8:
            break
    child.kill(); child.wait(); held = status()['parts'][parts[0]]['held']
    assert held > 1e8, held
    print('Stopped after', round(held / 1e6), 'MB', flush=True); began, first = time.time(), None
    child = start()
    for line in child.stdout:
        first = json.loads(line).get('done', 0) if first is None else first
    assert child.wait() == 0 and first >= held * .8, (child.returncode, first, held)
    after = status(); assert all(after['parts'][p]['ready'] for p in parts), after
    print('Continued at', round(first / 1e6), 'MB. All files complete and checked,', round(time.time() - began), 's')


def run(folder, name, engine):
    out = folder / name; out.mkdir(exist_ok=True); failed = []
    for clip, (_, language, mode, people, _) in CLIPS.items():
        began = time.time()
        extra = ['--speakers', '--speaker-count', '2', '--speaker-cache', str(out / 'speaker-models')] if people == 'several' else []
        p = subprocess.run([*engine, '--file', str(folder / f'{clip}.wav'), '--outdir', str(out), '--mode', mode, '--people', people, '--language', 'auto', *extra], capture_output=True, text=True, encoding='utf-8')
        (out / f'{clip}.log').write_text(p.stdout + '\n---\n' + p.stderr, encoding='utf-8')
        try:
            r = json.loads(p.stdout.strip().splitlines()[-1]); assert p.returncode == 0 and r['stage'] == 'done'
        except (IndexError, ValueError, KeyError, AssertionError):
            print(clip, 'FAILED', p.stderr.strip()[-600:], flush=True); failed.append(clip); continue
        (out / f'{clip}.json').write_text(json.dumps(r, ensure_ascii=False), encoding='utf-8')
        said, heard = words((folder / f'{clip}.said.txt').read_text(encoding='utf-8')), words(r['text'])
        print(clip, r['device'], r['engines'], r['language'], f'{r["duration"]:.0f} s of sound in {time.time() - began:.0f} s,', f'{difflib.SequenceMatcher(None, said, heard, False).ratio():.1%} as said', r['warning'] or '', flush=True)
        print('   ', r['text'].replace('\n', ' / '), flush=True)
    if failed:
        raise SystemExit('Failed: ' + ', '.join(failed))


def compare(folder, a, b):
    for clip in CLIPS:
        one, two = (json.loads((folder / n / f'{clip}.json').read_text(encoding='utf-8')) for n in (a, b))
        flat = lambda r: [w for l in r['chunks'] for w in l.get('words', [])]
        x, y = flat(one), flat(two); key = lambda w: ''.join(words(w.get('t') or w.get('text') or w.get('word') or ''))
        m = difflib.SequenceMatcher(None, [key(w) for w in x], [key(w) for w in y], False)
        start = lambda w: w['start'] if 'start' in w else w['s']
        gaps = sorted(abs(start(x[i + k]) - start(y[j + k])) for i, j, n in m.get_matching_blocks() for k in range(n))
        print(clip, 'text identical' if one['text'] == two['text'] else 'words identical' if words(one['text']) == words(two['text']) else 'DIFFERENT', f'{m.ratio():.1%}',
              f'starts: middle {gaps[len(gaps) // 2] * 1000:.0f} ms, furthest {gaps[-1] * 1000:.0f} ms' if gaps else '')
        for op, i, k, j, n in m.get_opcodes():
            if op != 'equal': print('   ', a, [w.get('t') or w.get('text') for w in x[i:k]], b, [w.get('t') or w.get('text') for w in y[j:n]])


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8'); what, where, rest = sys.argv[1], Path(sys.argv[2]).resolve(), sys.argv[3:]
    if what == 'clips': clips(where)
    elif what == 'download': download(where, [rest[0]], rest[1:])
    elif what == 'run': run(where, rest[0], rest[1:])
    else: compare(where, *rest)
