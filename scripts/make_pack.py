"""Writes engine/pack.json: every file the app downloads on first run, with its size and checksum.
Run it in the tested environment (engine/.venv) after changing requirements-whale.txt or a model:

  engine/.venv/Scripts/python scripts/make_pack.py"""
import hashlib, json, re, subprocess, sys, tempfile
from pathlib import Path
import requests
ROOT = Path(__file__).resolve().parent.parent
HUB = ROOT / 'models/hf/hub'
PYTHON = 'https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip'
MODELS = {'large-v3': 'Systran/faster-whisper-large-v3', 'large-v3-turbo': 'mobiuslabsgmbh/faster-whisper-large-v3-turbo',
          'Qwen/Qwen3-ASR-1.7B-hf': 'Qwen/Qwen3-ASR-1.7B-hf', 'Qwen/Qwen3-ForcedAligner-0.6B-hf': 'Qwen/Qwen3-ForcedAligner-0.6B-hf'}
SKIP = re.compile(r'\.md$|\.gitattributes$|\.(png|jpg)$')
get = requests.Session()
sys.path.insert(0, str(Path(__file__).resolve().parent)); from pick_wheel import pick


def size_of(url):
    r = get.head(url, allow_redirects=True, timeout=30); r.raise_for_status(); return int(r.headers['content-length'])


def wheels():
    """The exact package versions of this environment that the second model needs."""
    have = dict(re.split('==', l, maxsplit=1) for l in subprocess.run([sys.executable, '-m', 'pip', 'freeze'], capture_output=True, text=True).stdout.splitlines() if '==' in l)
    with tempfile.TemporaryDirectory() as t:
        t = Path(t); (t / 'pins.txt').write_text('\n'.join(f'{k}=={v}' for k, v in have.items()))
        wanted = [l for l in (ROOT / 'engine/requirements-whale.txt').read_text().splitlines() if not l.startswith('#')]
        (t / 'want.txt').write_text('\n'.join(wanted + ['numpy']))
        subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', '--dry-run', '--ignore-installed', '--only-binary', ':all:', '--report', str(t / 'r.json'),
                        '-r', str(t / 'want.txt'), '-c', str(t / 'pins.txt')], check=True)
        report = json.loads((t / 'r.json').read_text(encoding='utf-8'))
    out = []
    for x in report['install']:
        url, sha = x['download_info']['url'], (x['download_info'].get('archive_info', {}).get('hashes') or {}).get('sha256')
        if not sha: sha = hashlib.sha256(get.get(url, timeout=60).content).hexdigest()
        out.append(dict(name=f"{x['metadata']['name']} {x['metadata']['version']}", url=url, size=size_of(url), sha256=sha))
    out = [pick(w) if w['name'].startswith('torch ') else w for w in out]
    return sorted(out, key=lambda w: w['name'].lower())


def model(repo):
    folder = HUB / ('models--' + repo.replace('/', '--'))
    revision = (folder / 'refs/main').read_text().strip()           # the version that was tested here
    r = get.get(f'https://huggingface.co/api/models/{repo}/tree/{revision}?recursive=true', timeout=30); r.raise_for_status()
    files = []
    for f in r.json():
        if f['type'] != 'file' or SKIP.search(f['path']): continue
        url = f"https://huggingface.co/{repo}/resolve/{revision}/{f['path']}"
        local = folder / 'snapshots' / revision / f['path']
        sha = f['lfs']['oid'] if f.get('lfs') else hashlib.sha256(local.read_bytes() if local.exists() else get.get(url, timeout=60).content).hexdigest()
        files.append(dict(path=f['path'], url=url, size=f['size'], sha256=sha))
    return dict(repo=repo, revision=revision, files=files)


blob = get.get(PYTHON, timeout=60).content
pack = dict(python=dict(name='Python 3.12', url=PYTHON, size=len(blob), sha256=hashlib.sha256(blob).hexdigest()), wheels=wheels(), models={k: model(v) for k, v in MODELS.items()})
pack['version'] = hashlib.sha256(json.dumps([pack['python'], pack['wheels']]).encode()).hexdigest()[:10]
(ROOT / 'engine/pack.json').write_text(json.dumps(pack, indent=1) + '\n', encoding='utf-8')
total = lambda items: sum(i['size'] for i in items) / 1e9
print('packages', len(pack['wheels']), f"{total(pack['wheels']):.2f} GB", {k: f"{total(m['files']):.2f} GB" for k, m in pack['models'].items()}, pack['version'])
