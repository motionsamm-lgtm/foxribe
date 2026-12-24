"""Downloads against a small local server that misbehaves: python bench/test_packs.py"""
import collections, hashlib, os, re, sys, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
home = tempfile.TemporaryDirectory(prefix='whale é '); os.environ['WHALE_HOME'] = home.name; os.environ['HF_HOME'] = home.name + '/none'
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'engine'))
import download as D, packs
D.BLOCK = 1 << 18; DATA = os.urandom(5_000_003); calls = collections.Counter(); asked = collections.defaultdict(list); offline = threading.Event()


class Server(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *_): pass
    def do_GET(self):
        name = self.path[1:]; calls[name] += 1; turn = calls[name]
        low, high = map(int, re.findall(r'bytes=(\d+)-(\d+)', self.headers['Range'])[0]); asked[name].append((low, high)); self.close_connection = True
        if offline.is_set(): return
        if name == 'gone': self.send_response(404); self.send_header('Content-Length', '0'); self.end_headers(); return
        data = b'x' * len(DATA) if name == 'bad' or name == 'badonce' and turn == 1 else DATA
        body = data if name == 'noranges' else data[low:high + 1]
        self.send_response(200 if name == 'noranges' else 206); self.send_header('Content-Length', str(len(body))); self.end_headers()
        try:
            if name == 'drops' and turn % 2: self.wfile.write(body[:100_000]); return                          # hangs up early
            if name == 'onecrawls' and turn == 1:
                for i in range(0, len(body), 200): self.wfile.write(body[i:i + 200]); time.sleep(.2)
                return
            if name in ('onecrawls', 'steady'):
                for i in range(0, len(body), 20_000): self.wfile.write(body[i:i + 20_000]); time.sleep(.09)
                return
            self.wfile.write(body)
        except OSError: pass


server = ThreadingHTTPServer(('127.0.0.1', 0), Server); server.daemon_threads = True
threading.Thread(target=server.serve_forever, daemon=True).start()
entry = lambda name, port=server.server_port, **k: dict(dict(path=name, url=f'http://127.0.0.1:{port}/{name}', size=len(DATA), sha256=hashlib.sha256(DATA).hexdigest()), **k)
folder = Path(home.name) / 'f'; seen = []
get = lambda *files: D.fetch_all(files, folder, lambda *a: seen.append(a))
def fails(words, *files):
    try: get(*files)
    except D.DownloadError as error: assert words in str(error), error; return str(error)
    raise AssertionError(words)
same = lambda name: (folder / name).read_bytes() == DATA and not list(folder.glob(name + '.*'))

get(entry('plain'), entry('drops')); assert same('plain') and same('drops'); print('ok  several files at once, one server hangs up early')
get(entry('noranges')); assert same('noranges'); print('ok  a server that ignores ranges')
get(entry('badonce')); assert same('badonce'); print('ok  damaged once -> downloaded again')
print('ok ', fails('damaged twice', entry('bad'))); print('ok ', fails('no longer available', entry('gone')))
pieces = [[1000, 700_000], [900_000, 900_010], [2_000_000, 4_500_000]]; part = b''.join(DATA[a:b] for a, b in pieces)
get(entry('pieces', ranges=pieces, size=len(part), sha256=hashlib.sha256(part).hexdigest())); assert (folder / 'pieces').read_bytes() == part; print('ok  only some pieces of a big file')
# Stopped in the middle, by a crash: finished blocks are not asked for again, a half-written note is ignored.
half = entry('half'); f = D.File(half, folder); f.open()
for n in (0, 1, 2, 7): f.keep(n, DATA[n * D.BLOCK:(n + 1) * D.BLOCK])
with open(f.map, 'a') as notes: notes.write('9')
get(half); assert same('half') and all(high < 0 or low >= 3 * D.BLOCK for low, high in asked['half']) and not any(low <= 7 * D.BLOCK < high for low, high in asked['half']); print('ok  goes on after a power cut')
(folder / 'old.part').write_bytes(DATA[:3 * D.BLOCK + 99]); get(entry('old')); assert same('old') and min(low for low, _ in asked['old']) == 3 * D.BLOCK; print('ok  goes on with a download of version 0.2')
D.PATIENCE = 4; offline.set(); print('ok ', fails('connection was lost', entry('later'))); offline.clear(); get(entry('later')); assert same('later'); print('ok  goes on when the connection is back')
D.PATIENCE = 90; began = time.monotonic(); get(entry('onecrawls')); assert same('onecrawls') and time.monotonic() - began < 40, time.monotonic() - began; print('ok  a crawling connection is replaced', round(time.monotonic() - began), 's')
seen.clear(); get(entry('steady')); speeds = [s for _, s, _, _ in seen if s]; dones = [d for d, *_ in seen]; assert speeds and dones == sorted(dones); print('ok  speed', round(speeds[-1] / 1e6, 1), 'MB/s, progress never goes back')
packs._pack = dict(version='t', python={}, wheels=[], models={'large-v3': dict(repo='a/b', revision='c', files=[dict(entry('huge'), size=10**15)])}); packs.HOME = Path(home.name) / 'h'
try: packs.run(['large-v3'], lambda **k: None)
except packs.SetupError as error: assert 'Not enough space' in str(error); print('ok ', error)
print('download tests passed')
