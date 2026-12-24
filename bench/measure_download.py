"""Real download speed on this line, in turns so a busy moment hits all alike: the 0.2.6 way, the new way, and the line itself.
python bench/measure_download.py <folder with old_packs.py and its pack.json> [seconds each] [rounds]"""
import json, os, shutil, sys, threading, time
from pathlib import Path
import requests
work = Path(sys.argv[1]); seconds = int(sys.argv[2]) if len(sys.argv) > 2 else 12; rounds = int(sys.argv[3]) if len(sys.argv) > 3 else 2
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'engine'))
import download as D
pack = json.loads((work / 'pack.json').read_text(encoding='utf-8'))
model = max(pack['models']['Qwen/Qwen3-ASR-1.7B-hf']['files'], key=lambda f: f['size'])
torch = next(w for w in pack['wheels'] if w['name'].startswith('torch '))


def one_connection(f):            # how 0.2.6 fetched: one request, front to back
    got, began = 0, time.monotonic()
    with requests.get(f['url'], stream=True, timeout=30) as r:
        r.raise_for_status()
        for block in r.iter_content(1 << 20):
            got += len(block)
            if time.monotonic() - began > seconds: break
    return got / (time.monotonic() - began) / 1e6


def new(f):
    folder = work / 'new'; shutil.rmtree(folder, ignore_errors=True)
    d = D.Download([D.File(dict(f, path='x'), folder)], lambda *a: None); began = time.monotonic(); t = threading.Thread(target=lambda: quiet(d.run)); t.start()
    time.sleep(seconds); got = d.got; took = time.monotonic() - began; d.stop.set(); t.join(30); shutil.rmtree(folder, ignore_errors=True)
    return got / took / 1e6


def quiet(f):
    try: f()
    except Exception: pass


def line():                       # Cloudflare's own speed test, eight connections
    got, stop, lock = [0], time.monotonic() + seconds, threading.Lock()
    def pull():
        while time.monotonic() < stop:
            try:
                with requests.get('https://speed.cloudflare.com/__down?bytes=50000000', stream=True, timeout=15) as r:
                    if r.status_code != 200: time.sleep(1); continue
                    for b in r.iter_content(1 << 16):
                        got[0] += len(b)
                        if time.monotonic() > stop: break
            except requests.RequestException: time.sleep(1)
    ts = [threading.Thread(target=pull) for _ in range(8)]; [t.start() for t in ts]; [t.join() for t in ts]
    return got[0] / seconds / 1e6


out = {}
for _ in range(rounds):
    for name, what in (('old, model', lambda: one_connection(model)), ('new, model', lambda: new(model)), ('old, PyTorch', lambda: one_connection(torch)), ('new, PyTorch', lambda: new(torch)), ('line', line)):
        try: out.setdefault(name, []).append(round(what(), 1))
        except Exception as error: out.setdefault(name, []).append(type(error).__name__)
for name, v in out.items(): print(f'{name:14}', v, 'MB/s')
