"""First-run downloads: speech models, and the second model with the Python packages it needs.

The installer stays small and works without any of this file's downloads being complete:
  large-v3 / large-v3-turbo   what Whisper itself needs
  second                      Python + PyTorch + Qwen3-ASR + its aligner, run as a separate program
pack.json holds every address, size and checksum (scripts/make_pack.py writes it). Files keep a .part copy while they
download, so a stopped download goes on where it was."""
import hashlib, json, os, shutil, sys, time, zipfile
from pathlib import Path

FROZEN = getattr(sys, 'frozen', False)
SOURCE = Path(sys.executable).resolve().parent.parent / 'engine-src' if FROZEN else Path(__file__).resolve().parent
HOME = Path(os.environ.get('WHALE_HOME') or Path(os.environ.get('LOCALAPPDATA') or Path.home()) / 'WhaleLocal')
ASR, ALIGN = 'Qwen/Qwen3-ASR-1.7B-hf', 'Qwen/Qwen3-ForcedAligner-0.6B-hf'
LABEL = {'large-v3': 'Speech model', 'large-v3-turbo': 'Quick speech model', ASR: 'Second model', ALIGN: 'Word timing model'}
SKIP = ('torch/include/', 'torch/share/')          # only for compiling, and very long paths
_pack = None


class SetupError(Exception):
    pass


def pack():
    global _pack
    if _pack is None:
        _pack = json.loads((SOURCE / 'pack.json').read_text(encoding='utf-8'))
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
    """The program that runs the second model, or None when it is not installed yet."""
    if not FROZEN and not os.environ.get('WHALE_HOME'):
        return sys.executable
    folder = HOME / 'Second' / pack()['version']
    return str(folder / 'python.exe') if (folder / 'ready').is_file() and (folder / 'python.exe').is_file() else None


def ready(part):
    return bool(second_python() and model_path(ASR) and model_path(ALIGN)) if part == 'second' else bool(model_path(part))


def has_card():
    try:
        from gpu import expose_nvidia_runtime
        expose_nvidia_runtime()
        import ctranslate2
        return ctranslate2.get_cuda_device_count() > 0
    except Exception:
        return False


def tasks(part):
    """[(label, files, folder)] still to download for one part."""
    models = [ASR, ALIGN] if part == 'second' else [part]
    out = []
    if part == 'second' and not second_python():
        files = [dict(p, path=p['url'].split('/')[-1].replace('%2B', '+')) for p in [pack()['python'], *pack()['wheels']]]
        out.append(('Second model tools', files, HOME / 'Second' / 'downloads'))
    return out + [(LABEL[m], pack()['models'][m]['files'], HOME / 'Models' / m.split('/')[-1]) for m in models if not model_path(m)]


def status():
    return dict(card=has_card(), parts={p: dict(ready=ready(p), size=sum(f['size'] for _, files, _ in tasks(p) for f in files))
                                       for p in ('large-v3', 'large-v3-turbo', 'second')})


# ---- Downloading ---------------------------------------------------------------------------------
def held(folder, f):
    """Bytes of this file that are already on disk."""
    whole, part = folder / f['path'], folder / (f['path'] + '.part')
    if whole.is_file() and whole.stat().st_size == f['size']:
        return f['size']
    return min(part.stat().st_size, f['size']) if part.is_file() else 0


def fetch(f, folder, tick):
    """One file, resumed where it stopped and checked against its checksum."""
    import requests
    whole = folder / f['path']; part = folder / (f['path'] + '.part')
    if whole.is_file() and whole.stat().st_size == f['size']:
        return
    whole.parent.mkdir(parents=True, exist_ok=True)
    failures, restarted = 0, False
    while True:
        have = part.stat().st_size if part.is_file() else 0
        if have > f['size']:
            part.unlink(); have = 0
        try:
            if have < f['size']:
                with requests.get(f['url'], headers={'Range': f'bytes={have}-', 'Accept-Encoding': 'identity'} if have else {'Accept-Encoding': 'identity'},
                                  stream=True, timeout=(15, 30)) as r:
                    if r.status_code in (401, 403, 404, 410):
                        raise SetupError(f'{f["path"]} is no longer available at its address (error {r.status_code}). Please update Whale Local.')
                    r.raise_for_status()
                    resumed = have and r.status_code == 206
                    with open(part, 'ab' if resumed else 'wb') as out:
                        for block in r.iter_content(1 << 20):
                            out.write(block); failures = 0; tick()
            if part.stat().st_size < f['size']:
                raise requests.ConnectionError('The connection closed early.')
        except requests.RequestException as error:
            failures += 1
            if failures > 6:
                raise SetupError('The download stopped because the internet connection was lost. Try again and it goes on from here.') from error
            tick(f'Connection lost, trying again ({failures} of 6)'); time.sleep(min(20, 2 ** failures)); continue
        digest = hashlib.sha256()
        with open(part, 'rb') as done:
            while block := done.read(1 << 22):
                digest.update(block); tick()
        if digest.hexdigest() == f['sha256']:
            os.replace(part, whole); return
        part.unlink()
        if restarted:
            raise SetupError(f'{f["path"]} arrived damaged twice. Check the internet connection and try again.')
        restarted = True


def install_tools(files, folder, tick):
    """Unpacks Python and the packages into their own folder. The name only becomes final when everything is in place."""
    final = HOME / 'Second' / pack()['version']; new = final.with_name(final.name + '.new')
    shutil.rmtree(new, ignore_errors=True); site = new / 'Lib' / 'site-packages'; site.mkdir(parents=True)
    for n, f in enumerate(files):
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
                z.extract(item, target); tick('Unpacking the second model tools')
    # Python looks only here, never in packages from another installation.
    next(new.glob('python*._pth')).write_text('python312.zip\n.\nLib/site-packages\n', encoding='utf-8')
    if FROZEN:                                                    # a fresh PC may not have Microsoft's C++ files
        for dll in Path(sys._MEIPASS).rglob('*.dll'):
            if dll.name.lower().startswith(('msvcp140', 'vcruntime140', 'concrt140', 'vcomp140')) and not (new / dll.name).exists():
                shutil.copy2(dll, new / dll.name)
    (new / 'ready').write_text(pack()['version'], encoding='utf-8')
    shutil.rmtree(final, ignore_errors=True); os.replace(new, final)
    shutil.rmtree(folder, ignore_errors=True)


def run(parts, emit):
    import msvcrt
    HOME.mkdir(parents=True, exist_ok=True)
    lock = open(HOME / 'setup.lock', 'a+')
    try:
        lock.seek(0); msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
    except OSError:
        raise SetupError('Another download is already running.') from None
    for part in parts:
        todo = tasks(part); total = sum(f['size'] for _, files, _ in todo for f in files); last = [0.0, None]
        have = sum(held(folder, f) for _, files, folder in todo for f in files)
        extra = 6e9 if any(label.endswith('tools') for label, *_ in todo) else 5e8      # room to unpack
        if (free := shutil.disk_usage(HOME).free) < total - have + extra:
            raise SetupError(f'Not enough space on drive {HOME.anchor[:2]} {(total - have + extra) / 1e9:.0f} GB is needed and {free / 1e9:.0f} GB is free.')
        for label, files, folder in todo:
            def tick(note=None):
                if time.monotonic() - last[0] < .5 and note == last[1]:
                    return
                last[:] = time.monotonic(), note
                emit(stage='setup', part=part, label=label, note=note, total=total,
                     done=sum(held(d, f) for _, some, d in todo for f in some))
            try:
                tick()
                for f in files:
                    fetch(f, folder, tick)
                if folder.name == 'downloads':
                    size = sum(f['size'] for f in files); install_tools(files, folder, tick); todo = [t for t in todo if t[2] != folder]; total -= size
                else:
                    (folder / 'ready').write_text('1')
            except PermissionError as error:
                raise SetupError(f'Windows did not allow writing to {HOME}. An antivirus may be blocking it. ({error.strerror})') from None
            except OSError as error:
                raise SetupError(f'The download could not be saved: {error.strerror or error}.') from None
        if not ready(part):
            raise SetupError('The download finished but some files are missing. Try again.')
        emit(stage='setup', part=part, ready=True)
