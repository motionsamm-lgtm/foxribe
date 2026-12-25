"""Puts the licence text of everything inside the engine into engine/dist/licences. Run with the Python that built the engine."""
import importlib.metadata as meta, re, shutil, sys, urllib.request
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
PACKED = ('faster-whisper', 'ctranslate2', 'av', 'tokenizers', 'huggingface-hub', 'onnxruntime', 'sherpa-onnx', 'sherpa-onnx-core', 'numpy', 'protobuf', 'requests', 'urllib3', 'idna',
          'certifi', 'charset-normalizer', 'nvidia-cublas-cu12', 'nvidia-cudnn-cu12', 'nvidia-cuda-nvrtc-cu12', 'filelock', 'fsspec', 'hf-xet', 'httpx2', 'httpcore2', 'h11', 'anyio', 'truststore',
          'packaging', 'pyyaml', 'tqdm', 'typing-extensions', 'click', 'colorama', 'flatbuffers', 'setuptools', 'pyinstaller', 'mlx', 'mlx-metal', 'mlx-audio')


def collect(target):
    shutil.rmtree(target, ignore_errors=True); target.mkdir(parents=True)
    for name in PACKED:
        try:
            dist = meta.distribution(name)
        except meta.PackageNotFoundError:
            continue
        texts = [f for f in dist.files or [] if re.match(r'(licen[cs]e|copying|notice|thirdparty)', f.name, re.I) and Path(dist.locate_file(f)).is_file()]
        body = '\n\n'.join(Path(dist.locate_file(f)).read_text(encoding='utf-8', errors='replace') for f in texts)
        m = dist.metadata
        kind = m.get('License-Expression') or '; '.join(c.split('::')[-1].strip() for c in m.get_all('Classifier') or [] if c.startswith('License')) or (m.get('License') or '').split('\n')[0]
        links = [m.get('Home-page') or '', *(u.split(',', 1)[-1].strip() for u in m.get_all('Project-URL') or [])]
        (target / f'{name}.txt').write_text(f'{m["Name"]} {dist.version}\nLicence: {kind}\n{next((l for l in links if l), "")}\n\n{body}\n', encoding='utf-8')
    places = [Path(sys.base_prefix) / 'LICENSE.txt', Path(sys.base_prefix) / f'lib/python{sys.version_info[0]}.{sys.version_info[1]}/LICENSE.txt']       # Windows, Mac
    python = next((p for p in places if p.is_file()), None)
    if python:
        shutil.copy2(python, target / 'python.txt')
    for f in (ROOT / 'docs/licences').glob('*.txt'):
        shutil.copy2(f, target)
    shutil.copy2(ROOT / 'THIRD_PARTY.md', target / 'README.md')
    print('Licences', len(list(target.iterdir())))


if __name__ == '__main__':
    collect(ROOT / 'engine/dist/licences')
