"""One model alone on the shared chunking, loaded once for all clips (fast model comparison, no word times).

  python bench/raw_models.py qwen | large-v3 | large-v2 ...  [--names "a, b"] [--only id,id]"""
import argparse, json, os, sys, time
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
os.environ.setdefault('HF_HOME', str(ROOT / 'models/hf')); os.environ['HF_HUB_OFFLINE'] = '1'
sys.path[:0] = [str(ROOT / 'engine'), str(ROOT / 'bench')]
import audio as A, bench
p = argparse.ArgumentParser(); p.add_argument('model'); p.add_argument('--names', default=''); p.add_argument('--only'); p.add_argument('--batch', type=int, default=4)
p.add_argument('--stamps', action='store_true'); p.add_argument('--held', action='store_true')
args = p.parse_args()
clips = [c for c in json.loads((bench.DATA / 'manifest.json').read_text(encoding='utf-8')) if (args.held or not c.get('held')) and (not args.only or c['id'] in args.only.split(','))]
out = bench.RESULTS / 'private' / f'raw_{args.model}{"_names" if args.names else ""}{"_ts" if args.stamps else ""}'; out.mkdir(parents=True, exist_ok=True)
if args.model == 'qwen':
    from qwen_asr_local import Qwen
    q = Qwen(dict(language_name='English', names=args.names)); q.batch = args.batch; q.load_asr()
else:
    from gpu import expose_nvidia_runtime
    expose_nvidia_runtime()
    from whisper_asr import Whisper
    q = Whisper(args.model, stamps=args.stamps)
for clip in clips:
    sound = A.load(str(bench.DATA / clip['audio'])); chunks = A.make_chunks(A.speech_regions(sound), len(sound) / A.SR)
    pieces = [A.cut(sound, c.start, c.end) for c in chunks]; t = time.time(); heard = []
    if args.model == 'qwen':
        q.job['language_name'] = None if clip.get('language') == 'auto' else 'English'
        for i in range(0, len(pieces), q.batch): heard += q.listen(pieces[i:i + q.batch])
    else:
        lang = q.detect_language(pieces) if clip.get('language') == 'auto' else 'en'
        heard = [q.transcribe(x, lang, args.names) for x in pieces]
    took = time.time() - t
    rows = [dict(start=c.start, end=c.end, text=h['text'], words=[dict(w, start=c.start, end=c.end) for w in h['words']]) for c, h in zip(chunks, heard)]
    (out / f"{clip['id']}.json").write_text(json.dumps(dict(chunks=rows), ensure_ascii=False), encoding='utf-8')
    r = bench.score(rows, clip); r.pop('time_err_ms', None)
    print(f"{clip['id']:12}WER {r.get('wer', '-'):>6} sub {r.get('sub', '-'):>3} miss {r.get('missing', '-'):>3} bdup {r['boundary_dups']} indup {r['inner_dups']} inv {r['invented']} x{len(sound) / 16000 / took:.0f}",
          ' '.join(f'{a[:14]} {b}' for a, b in r.get('expect', {}).items()), flush=True)
if args.model == 'qwen':
    import torch; print('peak MB', torch.cuda.max_memory_reserved() // 2**20)
