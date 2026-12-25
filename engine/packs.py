"""First-run downloads: speech models, and the second model with the Python packages it needs.

The installer stays small and works without any of this file's downloads being complete:
  large-v3 / large-v3-turbo   what Whisper itself needs
  second                      Python + PyTorch + Qwen3-ASR + its aligner, run as a separate program
pack.json holds every address, size and checksum (scripts/make_pack.py writes it). download.py fetches them."""
import json, os, shutil, struct, sys, time, zipfile, zlib
from pathlib import Path
import mac

FROZEN = getattr(sys, 'frozen', False)
SOURCE = Path(sys.executable).resolve().parent.parent / 'engine-src' if FROZEN else Path(__file__).resolve().parent
HOME = Path(os.environ.get('WHALE_HOME') or (Path.home() / 'Library/Application Support/Foxribe' if mac.MAC else Path(os.environ.get('LOCALAPPDATA') or Path.home()) / 'WhaleLocal'))
ASR, ALIGN = 'Qwen/Qwen3-ASR-1.7B-hf', 'Qwen/Qwen3-ForcedAligner-0.6B-hf'
LABEL = {'large-v3': 'Speech model', 'large-v3-turbo': 'Quick speech model', ASR: 'Second model', ALIGN: 'Word timing model'}
SKIP = ('torch/include/', 'torch/share/')          # only for compiling, and very long paths
_pack = None


class SetupError(Exception):
    pass


def pack():
    global _pack
    if _pack is None:
        _pack = json.loads((SOURCE / ('pack-mac.json' if mac.MLX else 'pack.json')).read_text(encoding='utf-8'))
    return _pack


# ---- What is already here ------------------------------------------------------------------------
def complete(folder, files):
    return all((folder / f['path']).is_file() and (folder / f['path']).stat().st_size == f['size'] for f in files)


def model_path(name):
    """The folder of a finished model: downloaded by this app, or already in the Hugging Face cache. None when it is missing."""
    m = pack()['models'].get(name)
    if not m:
        return None
    own = HOME / 'Models' / name.split('/')[-1]
    if (own / 'ready').is_file() and complete(own, m['files']):
        return str(own)
    hub = Path(os.environ.get('HF_HOME') or Path.home() / '.cache' / 'huggingface') / 'hub'
    cached = hub / ('models--' + m['repo'].replace('/', '--')) / 'snapshots' / m['revision']
    return str(cached) if complete(cached, m['files']) else None


def second_python():
    """The program that runs the second model, or None when it is not installed yet. On a Mac both models are part of this program."""
    if mac.MLX:
        return sys.executable
    if not FROZEN and not os.environ.get('WHALE_HOME'):
        return sys.executable
    for version in (pack()['version'], *pack().get('also', [])):          # 'also': earlier installations with the same packages
        folder = HOME / 'Second' / version
        if (folder / 'ready').is_file() and (folder / 'python.exe').is_file():
            return str(folder / 'python.exe')
    return None


def ready(part):
    return bool(second_python() and model_path(ASR) and model_path(ALIGN)) if part == 'second' else bool(model_path(part))


def has_card():
    if mac.MLX:
        return True
    try:
        from gpu import expose_nvidia_runtime
        expose_nvidia_runtime()
        import ctranslate2
        return ctranslate2.get_cuda_device_count() > 0
    except Exception:
        return False


def card_memory():
    """Bytes of memory on the biggest NVIDIA card, 0 when that cannot be told. On a Mac: all memory, which the chip shares."""
    if mac.MLX:
        return mac.memory()
    try:
        import ctypes
        nvml = ctypes.WinDLL(str(Path(os.environ.get('SystemRoot', 'C:/Windows')) / 'System32' / 'nvml.dll'))
        if nvml.nvmlInit_v2():
            return 0
        count, best = ctypes.c_uint(), 0; nvml.nvmlDeviceGetCount_v2(ctypes.byref(count))
        for n in range(count.value):
            card, memory = ctypes.c_void_p(), (ctypes.c_ulonglong * 3)()
            if not nvml.nvmlDeviceGetHandleByIndex_v2(n, ctypes.byref(card)) and not nvml.nvmlDeviceGetMemoryInfo(card, memory):
                best = max(best, memory[0])
        nvml.nvmlShutdown(); return best
    except (OSError, AttributeError):
        return 0


def tasks(part):
    """[(label, files, folder)] still to download for one part."""
    models = [ASR, ALIGN] if part == 'second' else [part]
    out = []
    if part == 'second' and not second_python():
        files = [dict(p, path=p['url'].split('/')[-1].replace('%2B', '+')) for p in [pack()['python'], *pack()['wheels']]]
        out.append(('Second model tools', files, HOME / 'Second' / 'downloads'))
    return out + [(LABEL[m], pack()['models'][m]['files'], HOME / 'Models' / m.split('/')[-1]) for m in models if not model_path(m)]


def held(folder, f):
    from download import File
    return File(f, folder).held()


def status():
    parts = {}
    for p in ('large-v3', 'large-v3-turbo', 'second'):
        todo = tasks(p)
        parts[p] = dict(ready=ready(p), size=sum(f['size'] for _, files, _ in todo for f in files), held=sum(held(d, f) for _, files, d in todo for f in files),
                        room=room(todo))
    place = HOME
    while not place.exists():
        place = place.parent
    return dict(card=has_card(), memory=card_memory(), parts=parts, free=shutil.disk_usage(place).free, drive=HOME.anchor[:2])


def room(todo):
    """Space this still needs on the drive: what is left to download, and room to unpack."""
    left = sum(f['size'] for _, files, _ in todo for f in files) - sum(held(d, f) for _, files, d in todo for f in files)
    return int(left + (4e9 if any(label.endswith('tools') for label, *_ in todo) else 5e8)) if todo else 0


# ---- Installing ----------------------------------------------------------------------------------
def unpack(wheel, members, site, tick):
    """The files of a wheel of which only some pieces were downloaded."""
    with open(wheel, 'rb') as f:
        for name, at, packed, kind, crc in members:
            f.seek(at); names, extra = struct.unpack('<HH', f.read(30)[26:30]); f.seek(names + extra, 1)
            data = f.read(packed); data = zlib.decompress(data, -15) if kind == 8 else data
            if zlib.crc32(data) != crc:
                raise SetupError('A downloaded file is damaged. Press Try again.')
            target = site / name; target.parent.mkdir(parents=True, exist_ok=True); target.write_bytes(data); tick()


def install_tools(files, folder, tick):
    """Unpacks Python and the packages into their own folder. The name only becomes final when everything is in place."""
    final = HOME / 'Second' / pack()['version']; new = final.with_name(final.name + '.new')
    shutil.rmtree(new, ignore_errors=True); site = new / 'Lib' / 'site-packages'; site.mkdir(parents=True)
    for n, f in enumerate(files):
        if f.get('members'):
            unpack(folder / f['path'], f['members'], site, tick); continue
        with zipfile.ZipFile(folder / f['path']) as z:
            for item in z.infolist():
                name, target = item.filename, new if n == 0 else site
                if item.is_dir() or name.startswith(SKIP) or name.startswith('torch/lib/') and name.endswith('.lib'):
                    continue
                parts = name.split('/')
                if n and parts[0].endswith('.data'):               # wheels keep some files one level deeper
                    if parts[1] not in ('purelib', 'platlib'):
                        continue
                    item.filename = '/'.join(parts[2:])
                z.extract(item, target); tick()
    # Python looks only here, never in packages from another installation.
    next(new.glob('python*._pth')).write_text('python312.zip\n.\nLib/site-packages\n', encoding='utf-8')
    if FROZEN:                                                    # a fresh PC may not have Microsoft's C++ files
        for dll in Path(sys._MEIPASS).rglob('*.dll'):
            if dll.name.lower().startswith(('msvcp140', 'vcruntime140', 'concrt140', 'vcomp140')) and not (new / dll.name).exists():
                shutil.copy2(dll, new / dll.name)
    (new / 'ready').write_text(pack()['version'], encoding='utf-8')
    shutil.rmtree(final, ignore_errors=True); os.replace(new, final)
    shutil.rmtree(folder, ignore_errors=True)


def only_one(lock):
    """Fails when another window is downloading. The lock goes away with the program that holds it."""
    if os.name != 'nt':
        import fcntl
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB); return
    import msvcrt
    lock.seek(0); msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)


def drive():
    return 'The disk' if mac.MLX else f'Drive {HOME.anchor[:2]}'


def run(parts, emit):
    from download import DownloadError, Offline, fetch_all
    try:
        HOME.mkdir(parents=True, exist_ok=True)
        lock = open(HOME / 'setup.lock', 'a+')
    except OSError as error:
        raise SetupError(f'{mac.SYSTEM} does not allow writing to {HOME}. Check that the drive is there and that no security program blocks Foxribe. ({error.strerror})') from None
    try:
        only_one(lock)
    except OSError:
        raise SetupError('Another download is already running. Close other Foxribe windows, then press Try again.') from None
    for part in parts:
        todo = tasks(part); total = sum(f['size'] for _, files, _ in todo for f in files); before = 0
        need, free = room(todo), shutil.disk_usage(HOME).free
        if free < need:
            raise SetupError(f'Not enough space on {"the disk." if mac.MLX else "drive " + HOME.anchor[:2]} {need / 1e9:.1f} GB is needed and {free / 1e9:.1f} GB is free. Free up {(need - free) / 1e9:.1f} GB, then press Try again.')
        for label, files, folder in todo:
            size = sum(f['size'] for f in files); last = [0.0]

            def report(done, speed, lines, note):
                rest = total - before - done
                emit(stage='setup', part=part, label=label, note=note, total=total, done=before + done, speed=speed and round(speed), lines=lines,
                     left=round(rest / speed) if speed and speed > 2e4 else None)

            def tick():
                if time.monotonic() - last[0] > .5:
                    last[0] = time.monotonic(); emit(stage='setup', part=part, label=label, note='Unpacking', total=total, done=before + size, speed=None, left=None)
            try:
                while True:                  # no internet: wait for it instead of giving up
                    try:
                        fetch_all(files, folder, report); break
                    except Offline:
                        emit(stage='setup', part=part, label=label, note='No internet connection. It goes on by itself when the connection is back', total=total,
                             done=before + sum(held(folder, f) for f in files), speed=None, left=None)
                        time.sleep(5)
                if folder.name == 'downloads':
                    install_tools(files, folder, tick)
                else:
                    (folder / 'ready').write_text('1')
                before += size
            except DownloadError as error:
                raise SetupError(str(error)) from None
            except PermissionError as error:
                raise SetupError(f'{mac.SYSTEM} did not allow writing to {HOME}. {"A security program" if mac.MLX else "An antivirus"} may be blocking it: allow Foxribe there, then press Try again. ({error.strerror})') from None
            except OSError as error:
                full = shutil.disk_usage(HOME).free < 2e8
                raise SetupError(f'{drive()} is full. Free up some space, then press Try again.' if full else f'The download could not be saved: {error.strerror or error}. Check the drive, then press Try again.') from None
        if not ready(part):
            raise SetupError('The download finished but some files are missing. Press Try again.')
        emit(stage='setup', part=part, ready=True)
