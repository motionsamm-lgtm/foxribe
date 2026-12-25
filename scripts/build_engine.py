"""Builds engine/dist/whale-engine, the program inside the installer. The same script runs here and in the GitHub workflow.

  <python 3.12 with engine/requirements.txt, -c engine/constraints.txt, pyinstaller==6.22.3 pefile ziglang> scripts/build_engine.py

PyTorch and the second model are left out on purpose: the app downloads them on first run (engine/packs.py)."""
import shutil, subprocess, sys
from pathlib import Path
import PyInstaller.__main__ as builder
ROOT = Path(__file__).resolve().parent.parent
E = ROOT / 'engine'
COLLECT = ['faster_whisper', 'ctranslate2', 'av', 'tokenizers', 'huggingface_hub', 'onnxruntime', 'sherpa_onnx', 'nvidia.cublas', 'nvidia.cudnn']
OWN = ['audio', 'decide', 'download', 'gpu', 'mac', 'merge', 'packs', 'preview', 'speakers', 'timing', 'trim', 'whisper_asr', 'worker']
builder.run(['--noconfirm', '--clean', '--onedir', '--console', '--name', 'whale-engine', '--log-level', 'WARN', '--paths', str(E),
             '--distpath', str(E / 'dist'), '--workpath', str(ROOT / 'build/pyinstaller'), '--specpath', str(ROOT / 'build/pyinstaller'),
             *[a for c in COLLECT for a in ('--collect-all', c)], *[a for m in OWN for a in ('--hidden-import', m)],
             *[a for m in ('torch', 'transformers', 'qwen_asr_local', 'mlx', 'mlx_audio', 'qwen_mlx', 'whisper_mlx', 'tkinter') for a in ('--exclude-module', m)], str(E / 'transcribe.py')])
# FFmpeg without the GPL parts, and the licence texts.
from leave_out_gpl import leave_out
from collect_licences import collect
leave_out(E / 'dist/whale-engine/_internal/av.libs')
collect(E / 'dist/licences')
# The second model runs the same source files with its own downloaded Python.
source = E / 'dist/engine-src'
shutil.rmtree(source, ignore_errors=True); source.mkdir()
for f in [*E.glob('*.py'), E / 'pack.json']:
    shutil.copy2(f, source)
exe = E / 'dist/whale-engine/whale-engine.exe'
for check in ('--check', '--check-speakers', '--setup-status'):
    subprocess.run([str(exe), check], check=True)
print('Engine', round(sum(f.stat().st_size for f in exe.parent.rglob('*') if f.is_file()) / 1e9, 2), 'GB')
