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
