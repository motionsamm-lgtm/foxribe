"""Downloads the speech models into models/hf (plain HTTPS, resumable)."""
import os, sys, time
from pathlib import Path
os.environ['HF_HUB_DISABLE_XET'] = '1'; os.environ['HF_HUB_DISABLE_PROGRESS_BARS'] = '1'
os.environ.setdefault('HF_HOME', str(Path(__file__).resolve().parent.parent / 'models/hf'))
from huggingface_hub import snapshot_download
# large-v3 and Qwen for Whale, the aligner for word times, turbo for Cheetah.
DEFAULT = ['mobiuslabsgmbh/faster-whisper-large-v3-turbo', 'Qwen/Qwen3-ASR-1.7B-hf', 'Qwen/Qwen3-ForcedAligner-0.6B-hf', 'Systran/faster-whisper-large-v3']
for repo in sys.argv[1:] or DEFAULT:
    for attempt in range(5):
        try:
            t = time.time(); snapshot_download(repo, max_workers=2); print('GOT', repo, round(time.time() - t), 's', flush=True); break
        except Exception as e:
            print('retry', repo, str(e)[:200], flush=True); time.sleep(3)
    else:
        raise SystemExit(f'{repo} could not be downloaded.')
