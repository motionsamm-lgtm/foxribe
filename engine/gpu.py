"""Makes the pip-installed NVIDIA libraries visible to CTranslate2 on Windows."""
import os, sys
from pathlib import Path
_handles = []


def expose_nvidia_runtime():
    if os.name != 'nt':
        return
    roots = [Path(sys.prefix) / 'Lib' / 'site-packages' / 'nvidia']
    if getattr(sys, '_MEIPASS', None):
        roots.append(Path(sys._MEIPASS) / 'nvidia')
    for folder in [p for root in roots if root.exists() for p in root.rglob('bin') if p.is_dir()]:
        os.environ['PATH'] = str(folder) + os.pathsep + os.environ.get('PATH', '')
        try:
            _handles.append(os.add_dll_directory(str(folder)))
        except (AttributeError, OSError):
            pass


def lend_nvidia_runtime(env):
    """The second model's own Python uses the cuBLAS and cuDNN of this program, so they are not downloaded twice."""
    expose_nvidia_runtime()
    roots = [Path(sys.prefix) / 'Lib' / 'site-packages' / 'nvidia', *([Path(sys._MEIPASS) / 'nvidia'] if getattr(sys, '_MEIPASS', None) else [])]
    env['WHALE_NVIDIA'] = os.pathsep.join(str(p) for root in roots if root.exists() for p in root.rglob('bin') if p.is_dir())


def borrow_nvidia_runtime():
    """In the second model's Python, before PyTorch loads. An older, complete PyTorch keeps its own copies."""
    folders = os.environ.get('WHALE_NVIDIA')
    if not folders or (Path(sys.prefix) / 'Lib/site-packages/torch/lib/cublas64_12.dll').is_file():
        return
    for folder in folders.split(os.pathsep):
        os.environ['PATH'] = folder + os.pathsep + os.environ.get('PATH', ''); _handles.append(os.add_dll_directory(folder))
