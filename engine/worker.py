"""One model family per process. The orchestrator hands the graphics card from one to the other,
so only one model is ever in VRAM.

Reads one JSON command per line on stdin; prints progress lines and one {"reply": ...} line per command."""
import json, sys
from pathlib import Path
import numpy as np
# The packaged program and the second model's Python ignore PYTHONUTF8, and Windows' own code page cannot hold every language.
for stream in (sys.stdin, sys.stdout, sys.stderr):
    if stream:
        stream.reconfigure(encoding='utf-8', errors='replace' if stream is sys.stderr else 'strict')
import decide
import mac
from audio import cut


def emit(**data):
    print(json.dumps(data, ensure_ascii=False), flush=True)


def ways(job):
    """The processors to try, best first. A Mac has one: MLX on the Apple chip."""
    if mac.MLX:
        return [('mlx', 'float16')]
    return [('cpu', 'int8')] if job.get('device') == 'cpu' else [('cuda', 'float16'), ('cuda', 'int8_float16'), ('cpu', 'int8')]


class WhisperWorker:
    def __init__(self, job, audio):
        self.job, self.audio, self.engine = job, audio, None

    def clips(self):
        return [cut(self.audio, c['start'], c['end']) for c in self.job['chunks']]

    def listen(self, _):
        from gpu import expose_nvidia_runtime
        expose_nvidia_runtime()
        from whisper_asr import Whisper
        job = self.job
        chunks, clips = job['chunks'], self.clips()
        tries = ways(job)
        for n, (device, precision) in enumerate(tries):
            try:
                if device == 'cpu' and job.get('device') != 'cpu':
                    emit(stage='loading', message='Graphics card unavailable; continuing on the processor. This takes longer')
                self.engine = Whisper(job['model'], device, precision, job.get('beam', 5), job.get('stamps', False))
                language = job['language']
                if language == 'auto':
                    step = max(1, len(chunks) // 8)
                    language = self.engine.detect_language(clips[::step][:9])
                out = []
                for c, clip in zip(chunks, clips):
                    r = self.engine.transcribe(clip, language)
                    if job.get('names'):
                        hinted = self.engine.transcribe(clip, language, job['names'])
                        r['words'] = decide.take_names(r['words'], hinted['words'], job['names'])
                    for w in r['words']:
                        w['start'] += c['start']; w['end'] = min(w['end'] + c['start'], c['end'])
                    out.append(r)
                    emit(stage='progress', seconds=c['end'], duration=job['duration'])
                self.language = language
                return dict(language=language, chunks=out, device=device, precision=precision)
            except Exception as error:
                self.engine = None
                if n == len(tries) - 1:
                    raise
                print(f'{device}/{precision} failed: {error}', file=sys.stderr)

    def long_listen(self, command):
        from gpu import expose_nvidia_runtime
        expose_nvidia_runtime()
        from whisper_asr import Whisper
        job = self.job
        tries = ways(job)
        for n, (device, precision) in enumerate(tries):
            try:
                if device == 'cpu' and job.get('device') != 'cpu':
                    emit(stage='loading', message='Graphics card unavailable; continuing on the processor. This takes longer')
                self.engine = Whisper(job['model'], device, precision)
                self.language, lines = self.engine.long_listen(self.audio, job['language'], lambda t: emit(stage='progress', seconds=t, duration=job['duration']))
                words = decide.check_line_ends(lines, self.audio) if command.get('fix', True) else [w for l in lines for w in l]
                return dict(language=self.language, words=words, device=device, precision=precision)
            except Exception as error:
                self.engine = None
                if n == len(tries) - 1:
                    raise
                print(f'{device}/{precision} failed: {error}', file=sys.stderr)

    def time_clips(self, command):
        """Times for text that is already known, for languages without the exact aligner or without a graphics card."""
        from gpu import expose_nvidia_runtime
        expose_nvidia_runtime()
        from whisper_asr import Whisper
        job = self.job
        for device, precision in ways(job):
            try:
                engine = Whisper(job['model'], device, precision)
                sounds = [cut(self.audio, c['start'], c['end']) for c in command['clips']]
                language = engine.detect_language(sounds[:6]) if job['language'] == 'auto' else job['language']
                return [engine.time_words(sound, language, c['words']) for sound, c in zip(sounds, command['clips'])]
            except Exception as error:
                if device in ('cpu', 'mlx'):
                    raise
                print(f'{device}/{precision} failed: {error}', file=sys.stderr)

    def park(self, _):
        self.engine.model.model.unload_model(to_cpu=True); return True

    def score(self, command):
        self.engine.model.model.load_model()
        out = [self.engine.score(clip, self.language, texts) if len(texts) > 1 else [0.0]
               for clip, texts in zip(self.clips(), command['texts'])]
        self.engine.model.model.unload_model()
        return out


class QwenWorker:
    def __init__(self, job, audio):
        if mac.MLX:
            from qwen_mlx import QwenMlx
            self.engine = QwenMlx(job, audio, emit); return
        from gpu import borrow_nvidia_runtime
        borrow_nvidia_runtime()
        from qwen_asr_local import Qwen
        import transformers.models.qwen3_asr.modeling_qwen3_asr   # slow import, done while the first model listens
        self.engine = Qwen(job, audio, emit)

    def __getattr__(self, name):
        return getattr(self.engine, name)


def main(folder, stage):
    folder = Path(folder)
    job = json.loads((folder / f'{stage}.job.json').read_text(encoding='utf-8'))
    audio = np.load(folder / 'audio.npy')
    worker = {'whisper': WhisperWorker, 'qwen': QwenWorker}[stage](job, audio)
    for line in sys.stdin:
        command = json.loads(line)
        emit(reply=getattr(worker, command['do'])(command))
    return 0
