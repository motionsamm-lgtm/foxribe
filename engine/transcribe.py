"""Whale Local engine.

Cheetah / Dolphin: one Whisper model on silence-cut chunks.
Whale: main model + second model as checker + forced alignment + audio-based repeat check.
Every model runs in its own process (worker.py), one at a time, so 8 GB of VRAM is enough."""
import argparse, json, os, subprocess, sys, tempfile, time
from pathlib import Path
from types import SimpleNamespace

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
import packs
os.environ['USE_HUB_KERNELS'] = 'NO'            # never fetch model code from the internet
os.environ.setdefault('HF_HUB_DISABLE_PROGRESS_BARS', '1')
os.environ.setdefault('HF_HUB_DISABLE_XET', '1')
# Timestamp tokens stay off: they let Whisper jump past a sentence. A wider beam than 3 smooths real stutters away.
MODES = {
    'cheetah': {'whisper': 'large-v3-turbo', 'beam': 1, 'check': False},
    'dolphin': {'whisper': 'large-v3', 'beam': 3, 'check': False},
    'whale': {'whisper': 'large-v3', 'beam': 3, 'check': True},
}
QWEN = {'zh': 'Chinese', 'en': 'English', 'yue': 'Cantonese', 'ar': 'Arabic', 'de': 'German', 'fr': 'French', 'es': 'Spanish',
        'pt': 'Portuguese', 'id': 'Indonesian', 'it': 'Italian', 'ko': 'Korean', 'ru': 'Russian', 'vi': 'Vietnamese',
        'tr': 'Turkish', 'hi': 'Hindi', 'ms': 'Malay', 'nl': 'Dutch', 'sv': 'Swedish', 'da': 'Danish',
        'fi': 'Finnish', 'pl': 'Polish', 'cs': 'Czech', 'tl': 'Filipino', 'fa': 'Persian', 'el': 'Greek', 'hu': 'Hungarian',
        'mk': 'Macedonian', 'ro': 'Romanian'}   # Urdu is not supported by Qwen3-ASR: Whisper handles it alone.
MAIN = {'en': 'whisper'}   # who writes the text; the other model checks it. Elsewhere Qwen writes: Whisper left out much more Hindi.
NOT_YET = 'The second model was not ready on this PC yet, so this transcript was not double-checked.'
ALIGNER = {'zh', 'en', 'yue', 'fr', 'de', 'it', 'ja', 'ko', 'pt', 'ru', 'es'}


def emit(**data):
    print(json.dumps(data, ensure_ascii=False), flush=True)


def self_command(*args):
    return [sys.executable, *([] if getattr(sys, 'frozen', False) else [str(Path(__file__).resolve())]), *args]


class Stage:
    """A model in its own process; it stays alive so models can take turns on the graphics card."""
    def __init__(self, folder, stage, job):
        (folder / f'{stage}.job.json').write_text(json.dumps(job, ensure_ascii=False), encoding='utf-8')
        self.log = folder / f'{stage}.err'
        self.err = open(self.log, 'w', encoding='utf-8')
        command, env = self_command('--worker', str(folder), stage), None
        if stage == 'qwen' and packs.second_python() != sys.executable:      # the second model has its own Python
            command = [packs.second_python(), str(packs.SOURCE / 'transcribe.py'), '--worker', str(folder), stage]
            env = {k: v for k, v in os.environ.items() if not k.startswith(('PYTHON', '_PYI', '_MEI'))}
            env.update(PYTHONUTF8='1', HF_HUB_OFFLINE='1')
            if packs.FROZEN:                                                 # or it would load this program's libraries
                import ctypes
                ctypes.windll.kernel32.SetDllDirectoryW(None)
        self.p = subprocess.Popen(command, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.err,
                                  text=True, encoding='utf-8', errors='replace', creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))

    def ask(self, do, step=None, message=None, **data):
        if step:
            emit(stage='step', step=step, message=message)
        try:
            self.p.stdin.write(json.dumps({'do': do, **data}, ensure_ascii=False) + '\n'); self.p.stdin.flush()
        except OSError:
            pass
        for line in self.p.stdout:
            try:
                reply = json.loads(line)
            except ValueError:
                continue
            if 'reply' in reply:
                return reply['reply']
            if reply.get('stage') and step:
                emit(**{'step': step, 'message': message, **reply})
        self.p.wait(); self.err.flush()
        tail = self.log.read_text(encoding='utf-8', errors='replace').strip().splitlines()
        raise RuntimeError(tail[-1] if tail else f'The model stopped unexpectedly (code {self.p.returncode}).')

    def close(self):
        if self.p.poll() is None:
            self.p.kill()
        self.p.wait(); self.err.close()


def make_player(args, sound=None):
    """Playback file + waveform next to the transcript. Never fatal: a transcript without a player is still useful."""
    try:
        import preview
        emit(stage='step', step='prepare', message='Preparing playback')
        preview.make(args.file, args.outdir, sound)
        return True
    except Exception as error:
        print(f'Playback file failed: {error}', file=sys.stderr)
        return False


def transcribe(args, cfg):
    import audio as A
    emit(stage='step', step='prepare', message='Reading the recording')
    sound = A.load(args.file)
    duration = len(sound) / A.SR
    if args.player:
        make_player(args, sound)
    regions = A.speech_regions(sound)
    chunks = A.make_chunks(regions, duration)
    if chunks and args.people == 'several':
        return dict(duration=duration, **run_several(args, cfg, sound, chunks))
    if not chunks:
        return dict(language='', duration=duration, device='cpu', words=[], lines=[], warning='No speech was found in this recording.')
    r = run_models(args, cfg, sound, chunks)
    words = join(r['per_chunk'], chunks)
    return dict(language=r['language'], duration=duration, device=r['device'], words=words, warning=r['warning'], engines=r['engines'])


def join(per_chunk, chunks):
    """One word list for the whole recording. Speech or words that get lost here leave a mark."""
    import decide
    import merge as M
    words, silent = [], []
    for i, chunk in enumerate(chunks):
        new = per_chunk[i]
        if chunk.overlap and words:
            left, end = [w for w in words if w['end'] > chunk.start], min(chunks[i - 1].end, chunk.end)
            words = M.join_overlap(words, new, chunk.start, end)
            decide.note_overlap(words, left); decide.note_overlap(words, [w for w in new if w['start'] < end])
        else:
            words += new
        if not new:
            silent += [s for s in chunk.speech if s[1] - s[0] >= .6]
    for a, b in silent:       # clear speech, but no model wrote anything for the whole piece
        decide.note(words, sum(w['start'] < a for w in words), '', a, b)
    return words


def run_models(args, cfg, sound, chunks):
    """Everything that needs a model. Each chunk is independent of the others."""
    import numpy as np
    import decide
    duration = len(sound) / 16000
    warning = None
    model = args.whisper or cfg['whisper']
    marks_only = getattr(args, 'marks_only', False)
    check = cfg['check'] and args.device != 'cpu' and args.main != 'none' and args.language in ('auto', *QWEN)
    if check and not packs.ready('second'):
        check, warning = False, NOT_YET
    with tempfile.TemporaryDirectory(prefix='whale-', ignore_cleanup_errors=True) as temp:
        folder, stages = Path(temp), []
        np.save(folder / 'audio.npy', sound)
        base = dict(chunks=[{'start': c.start, 'end': c.end, 'speech': c.speech} for c in chunks], duration=duration,
                    language=args.language, names=args.names, device=args.device)
        try:
            whisper = Stage(folder, 'whisper', {**base, 'model': model, 'beam': cfg['beam'], 'stamps': args.stamps}); stages.append(whisper)
            if check:
                qwen = Stage(folder, 'qwen', base); stages.append(qwen)
            first = whisper.ask('listen', 'listen', 'First listen' if check else 'Listening')
            language, device = first['language'], first['device']
            per_chunk, engines = [c['words'] for c in first['chunks']], [model]
            main = args.main if args.main in ('whisper', 'qwen') else MAIN.get(language, 'qwen')
            if check and device == 'cuda' and language in QWEN:
                try:
                    whisper.ask('park')
                    second = qwen.ask('second_listen', 'second', 'Second listen', language_name=QWEN[language], align=language in ALIGNER,
                                      whisper=first['chunks'], main=main, raw=args.raw, marks_only=marks_only)
                    if marks_only:
                        chosen = [decide.mark_only(words, s['words']) for words, s in zip(per_chunk, second)]
                    elif args.raw:
                        chosen = [s['words'] for s in second] if main == 'qwen' else per_chunk
                    else:
                        scores = whisper.ask('score', 'compare', 'Comparing both versions', texts=[s['texts'] for s in second])
                        chosen = []
                        for s, w, words in zip(second, scores, per_chunk):
                            a, b = (s['words'], words) if main == 'qwen' else (words, s['words'])
                            chosen.append(decide.choose(a, b, decide.spans_of(a, b), [x - s['scores'][0] for x in s['scores'][1:]],
                                                        [x - w[0] for x in w[1:]], main, args.names, getattr(args, 'keep_heard', None)))
                    timed = qwen.ask('time_words', 'timing', 'Timing every word', words=chosen)
                    per_chunk = timed['words']; engines.append('Qwen3-ASR-1.7B')
                    if args.debug:
                        Path(args.debug).write_text(json.dumps(dict(first=first, second=second, chosen=chosen, timed=timed,
                                                                    scores=None if args.raw or marks_only else scores), ensure_ascii=False), encoding='utf-8')
                except Exception as error:
                    print(f'Second model skipped: {error}', file=sys.stderr)
                    warning = 'The second model could not run on this PC, so this transcript was not double-checked.'
        finally:
            for s in stages:
                s.close()
    if cfg['check'] and language not in QWEN and not warning:
        warning = 'This language has no second model, so most mistakes are not marked. Please read the whole transcript.'
    if len(engines) == 1:          # no second opinion: at least mark the words the model itself was unsure of
        for w in (w for words in per_chunk for w in words):
            if w.get('prob', 1) < decide.LOW:
                w['low'] = True
    return dict(per_chunk=per_chunk, language=language, device=device, warning=warning, engines=engines)


def run_several(args, cfg, sound, chunks):
    """Several people: Whisper follows the whole conversation in one go and writes the text. The second model only points at doubts."""
    import numpy as np
    import decide
    duration, warning, heard = len(sound) / 16000, None, None
    model = args.whisper or cfg['whisper']
    engines = [model]
    check = cfg['check'] and args.device != 'cpu' and args.language in ('auto', *QWEN)
    if check and not packs.ready('second'):
        check, warning = False, NOT_YET
    with tempfile.TemporaryDirectory(prefix='whale-', ignore_cleanup_errors=True) as temp:
        folder, stages = Path(temp), []
        np.save(folder / 'audio.npy', sound)
        base = dict(chunks=[{'start': c.start, 'end': c.end, 'speech': c.speech, 'overlap': c.overlap} for c in chunks], duration=duration,
                    language=args.language, names=args.names, device=args.device, model=model)
        try:
            whisper = Stage(folder, 'whisper', base); stages.append(whisper)
            if check:
                qwen = Stage(folder, 'qwen', base); stages.append(qwen)
            r = whisper.ask('long_listen', 'listen', 'First listen' if check else 'Listening')
            whisper.close()
            words, language = r['words'], r['language']
            if check and r['device'] == 'cuda' and language in QWEN:
                try:
                    second = qwen.ask('second_listen', 'second', 'Second listen', language_name=QWEN[language], align=False,
                                      whisper=[{'words': []} for _ in chunks], main='whisper', marks_only=True)
                    heard = [s['words'] for s in second]; engines.append('Qwen3-ASR-1.7B')
                except Exception as error:
                    print(f'Second model skipped: {error}', file=sys.stderr)
                    warning = 'The second model could not run on this PC, so this transcript was not double-checked.'
        finally:
            for s in stages:
                s.close()
    decide.strongest_doubts(words, base['chunks'], heard, duration / 60)
    return dict(language=language, device=r['device'], words=words, warning=warning, engines=engines)


def add_speakers(args, words):
    """Runs speaker detection in its own process and gives every word a speaker."""
    from speakers import label_chunks
    with tempfile.TemporaryDirectory() as temp:
        output = Path(temp) / 'turns.json'
        p = subprocess.run(self_command('--speaker-worker', str(output), '--file', args.file, '--speaker-cache', args.speaker_cache,
                                        '--speaker-count', str(args.speaker_count)), check=False,
                           creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        if p.returncode or not output.is_file():
            raise RuntimeError('The local speaker worker failed. Check connectivity on first use and try again.')
        turns = [SimpleNamespace(**t) for t in json.loads(output.read_text(encoding='utf-8'))]
    labelled = label_chunks([{'start': w['start'], 'end': w['end'], 'text': w['text']} for w in words], turns)
    if len(labelled) != len(words) or not any(x.get('speaker') for x in labelled):
        raise ValueError('No reliable speaker labels were found.')
    for w, x in zip(words, labelled):
        w['speaker'] = x.get('speaker')
    for i, w in enumerate(words):     # a word nobody claims belongs with its neighbour
        if not w['speaker']:
            w['speaker'] = (words[i - 1].get('speaker') if i else None) or next((x['speaker'] for x in words[i:] if x.get('speaker')), None)


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--file'); p.add_argument('--mode', choices=MODES, default='whale')
    p.add_argument('--language', default='auto'); p.add_argument('--outdir')
    p.add_argument('--people', choices=['one', 'several'], default='one')
    p.add_argument('--names', default='', help='comma separated names and terms that may be said')
    p.add_argument('--device', choices=['auto', 'cpu'], default='auto')
    p.add_argument('--check', action='store_true', help='verify bundled transcription dependencies')
    p.add_argument('--speakers', action='store_true'); p.add_argument('--speaker-cache')
    p.add_argument('--speaker-count', type=int, choices=[-1, *range(2, 11)], default=-1)
    p.add_argument('--speaker-worker', metavar='OUTPUT'); p.add_argument('--check-speakers', action='store_true')
    p.add_argument('--player', action='store_true', help='also write a small playback file and waveform')
    p.add_argument('--player-only', action='store_true')
    p.add_argument('--worker', nargs=2, metavar=('FOLDER', 'STAGE'))
    p.add_argument('--setup-status', action='store_true', help='which downloads are finished')
    p.add_argument('--setup', nargs='+', choices=['large-v3', 'large-v3-turbo', 'second'], help='download what these need')
    # Benchmark switches
    p.add_argument('--whisper'); p.add_argument('--main', default='auto', choices=['auto', 'qwen', 'whisper', 'none'])
    p.add_argument('--stamps', action='store_true'); p.add_argument('--debug')
    p.add_argument('--raw', action='store_true', help='main model only, no cross-check')
    p.add_argument('--marks-only', action='store_true', help='the second model only marks doubts, it never changes the text')
    args = p.parse_args()
    if args.check_speakers:
        from sherpa_onnx import OfflineSpeakerDiarization
        emit(stage='check', message='Speaker detection dependencies loaded.'); return 0
    if args.speaker_worker:
        from speakers import analyze
        turns = analyze(args.file, Path(args.speaker_cache), emit, args.speaker_count)
        Path(args.speaker_worker).write_text(json.dumps([{'start': t.start, 'end': t.end, 'speaker': t.speaker} for t in turns]), encoding='utf-8')
        return 0
    if args.worker:
        import worker
        return worker.main(*args.worker)
    if args.check:
        import faster_whisper
        emit(stage='check', message='Bundled transcription dependencies loaded.'); return 0
    if args.setup_status:
        emit(stage='done', **packs.status()); return 0
    if args.setup:
        try:
            packs.run(args.setup, emit); emit(stage='done', ready=args.setup); return 0
        except packs.SetupError as error:
            print(error, file=sys.stderr); return 6
    if not args.file or not args.outdir:
        p.error('--file and --outdir are required unless --check is used')
    if args.player_only:
        return 0 if make_player(args) else 5
    if args.speakers and not args.speaker_cache:
        p.error('--speaker-cache is required when speaker detection is enabled')
    import merge as M
    began = time.time()
    try:
        r = transcribe(args, MODES[args.mode])
        words = r['words']
        if args.speakers and words:
            emit(stage='step', step='speakers', message='Detecting speakers')
            try:
                add_speakers(args, words)
            except Exception as error:
                r['warning'] = ' '.join(filter(None, [r['warning'], f'Speaker detection did not complete: {error}']))
        for w in words:
            w['start'], w['end'] = round(w['start'], 3), round(max(w['end'], w['start'] + .02), 3)
        lines = M.make_lines(words)
        text = '\n'.join(l['text'] for l in lines)
        outdir = Path(args.outdir); outdir.mkdir(parents=True, exist_ok=True)
        base = Path(args.file).stem
        def stamp(t):
            ms = round(t * 1000); h, ms = divmod(ms, 3600000); m, ms = divmod(ms, 60000); s, ms = divmod(ms, 1000)
            return f'{h:02}:{m:02}:{s:02},{ms:03}'
        (outdir / f'{base}.txt').write_text(text + '\n', encoding='utf-8')
        (outdir / f'{base}.srt').write_text('\n\n'.join(f'{i}\n{stamp(c["start"])} --> {stamp(c["end"])}\n{c["text"]}' for i, c in enumerate(lines, 1)) + '\n', encoding='utf-8')
        emit(stage='done', text=text, chunks=lines, txt=str(outdir / f'{base}.txt'), srt=str(outdir / f'{base}.srt'), language=r['language'],
             duration=r['duration'], device=r['device'], warning=r['warning'], engines=r.get('engines', []), mode=args.mode, people=args.people,
             seconds=round(time.time() - began, 1), version=2)
    except Exception as e:
        print(f'Transcription failed: {e}', file=sys.stderr); return 4
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
