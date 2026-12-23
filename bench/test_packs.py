"""Download errors, against a small local server: python bench/test_packs.py"""
import hashlib, os, re, sys, tempfile, threading, collections
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
home = tempfile.TemporaryDirectory(); os.environ['WHALE_HOME'] = home.name; os.environ['HF_HOME'] = home.name + '/none'
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'engine'))
import packs
DATA = os.urandom(5_000_000); calls = collections.Counter(); ranges = []


class Server(BaseHTTPRequestHandler):
    def log_message(self, *_): pass
    def do_GET(self):
        name = self.path[1:]; calls[name] += 1; start = int((re.findall(r'bytes=(\d+)-', self.headers.get('Range', '')) or [0])[0]); ranges.append(start)
        if name == 'gone': self.send_response(404); self.end_headers(); return
        body = (b'x' * len(DATA) if name == 'bad' or name == 'badonce' and calls[name] == 1 else DATA)[start:]
        self.send_response(206 if start else 200); self.send_header('Content-Length', str(len(body))); self.end_headers()
        self.wfile.write(body[:2_000_000] if name == 'drops' and calls[name] < 3 else body)      # hangs up early twice


server = ThreadingHTTPServer(('127.0.0.1', 0), Server); threading.Thread(target=server.serve_forever, daemon=True).start()
packs.time = type('T', (), dict(sleep=lambda s: None, monotonic=staticmethod(lambda: 0)))
entry = lambda name, port=server.server_port: dict(path=name, url=f'http://127.0.0.1:{port}/{name}', size=len(DATA), sha256=hashlib.sha256(DATA).hexdigest())
folder = Path(home.name) / 'f'; notes = []
def fails(name, words, **k):
    try: packs.fetch(entry(name, **k), folder, notes.append if False else lambda note=None: notes.append(note))
    except packs.SetupError as error: assert words in str(error), error; print('ok ', name, '->', error)
    else: raise AssertionError(name)
packs.fetch(entry('drops'), folder, lambda note=None: notes.append(note)); assert (folder / 'drops').read_bytes() == DATA and ranges[-1] > 0; print('ok  drops -> resumed at', ranges)
packs.fetch(entry('badonce'), folder, lambda note=None: None); assert (folder / 'badonce').read_bytes() == DATA; print('ok  damaged once -> downloaded again')
fails('bad', 'damaged twice'); fails('gone', 'no longer available'); fails('offline', 'internet connection', port=9)
packs._pack = dict(version='t', python={}, wheels=[], models={'large-v3': dict(repo='a/b', revision='c', files=[dict(entry('huge'), size=10**15)])})
packs.HOME = Path(home.name) / 'h'
try: packs.run(['large-v3'], lambda **k: None)
except packs.SetupError as error: print('ok  full drive ->', error)
print('download tests passed')
