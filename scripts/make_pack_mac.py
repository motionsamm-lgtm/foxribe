"""Writes engine/pack-mac.json: the models the Mac version downloads on first run, with size and checksum.
MLX reads the original files, so there is no converted copy. Python and the packages are inside the app.

  python scripts/make_pack_mac.py"""
import hashlib, json, urllib.request
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
WHISPER = ('config.json', 'generation_config.json', 'model.safetensors', 'preprocessor_config.json', 'tokenizer.json')
MODELS = {'large-v3': ('openai/whisper-large-v3', '06f233fe06e710322aca913c1bc4249a0d71fce1'),
          'large-v3-turbo': ('openai/whisper-large-v3-turbo', '41f01f3fe87f28c78e2fbf8b568835947dd65ed9')}
get = lambda url: urllib.request.urlopen(url, timeout=60).read()


def model(repo, revision):
    files = []
    for f in json.loads(get(f'https://huggingface.co/api/models/{repo}/tree/{revision}?recursive=true')):
        if f['path'] not in WHISPER: continue
        url = f"https://huggingface.co/{repo}/resolve/{revision}/{f['path']}"
        files.append(dict(path=f['path'], url=url, size=f['size'], sha256=f['lfs']['oid'] if f.get('lfs') else hashlib.sha256(get(url)).hexdigest()))
    assert len(files) == len(WHISPER), repo
    return dict(repo=repo, revision=revision, files=files)


same = json.loads((ROOT / 'engine/pack.json').read_text(encoding='utf-8'))['models']          # the second model has the same files as on Windows
models = {**{name: model(*where) for name, where in MODELS.items()}, **{name: m for name, m in same.items() if name.startswith('Qwen/')}}
(ROOT / 'engine/pack-mac.json').write_text(json.dumps(dict(version='mac', models=models), indent=1) + '\n', encoding='utf-8')
print({name: f"{sum(f['size'] for f in m['files']) / 1e9:.2f} GB" for name, m in models.items()})
