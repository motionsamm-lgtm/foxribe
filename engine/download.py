"""Downloads a set of files over several connections, and goes on after a pause, a restart or a power cut.

Every file is split into blocks. A block counts only after it is safely on disk (file.part) and noted (file.map), so at
most a few unfinished blocks are fetched again. Connections that are much slower than the others are replaced. A finished
file is compared with its checksum before it gets its real name.
A file can also be only some pieces of a bigger one: 'ranges' lists [from, to) in the file at the address."""
import collections, hashlib, os, threading, time
from pathlib import Path

BLOCK = 8 << 20
RUN = 8                     # blocks asked for in one request
FIRST, MOST = 4, 12         # connections: starts with FIRST and adds more only while that helps
PATIENCE = 90               # seconds without a single byte before giving up


class DownloadError(Exception):
    offline = False


class Offline(DownloadError):
    offline = True


class File:
    def __init__(self, f, folder):
        self.f, self.size = f, f['size']
        self.whole = Path(folder) / f['path']; self.part = self.whole.with_name(self.whole.name + '.part'); self.map = self.whole.with_name(self.whole.name + '.map')
        self.count = max(1, -(-self.size // BLOCK)); self.lock = threading.Lock(); self.tries = 0; self.partial = {}
        self.finished = self.whole.is_file() and self.whole.stat().st_size == self.size
        self.done = set() if self.finished else self.known()

    def length(self, n):
        return max(0, min(BLOCK, self.size - n * BLOCK))

    def known(self):
        if not self.part.is_file():
            return set()
        size = self.part.stat().st_size
        if not self.map.is_file():                   # stopped by version 0.2, which wrote from the front to the back
            return set(range(size // BLOCK)) if size <= self.size else set()
        done = set()
        for line in self.map.read_text('ascii', 'replace').splitlines():
            if line.endswith('.') and line[:-1].isdigit() and int(line[:-1]) < self.count:     # the full stop: the line is complete
                n = int(line[:-1])
                if n * BLOCK + self.length(n) <= size:
                    done.add(n)
        return done

    def held(self):
        return self.size if self.finished else sum(self.length(n) for n in list(self.done)) + sum(map(len, list(self.partial.values())))

    def open(self):
        self.whole.parent.mkdir(parents=True, exist_ok=True)
        fresh = not self.map.is_file(); self.part.touch()
        with open(self.map, 'a', encoding='ascii') as notes:
            notes.write('\n' if not fresh else ''.join(f'{n}.\n' for n in sorted(self.done)))

    def keep(self, n, data):
        with self.lock:
            with open(self.part, 'r+b') as out:
                out.seek(n * BLOCK); out.write(data); out.flush(); os.fsync(out.fileno())
            with open(self.map, 'a', encoding='ascii') as notes:
                notes.write(f'{n}.\n')
            self.done.add(n)

    def places(self, start, end):
        """The byte ranges at the address for [start, end) of this file."""
        ranges, at = self.f.get('ranges') or [[0, self.size]], 0
        for a, b in ranges:
            low, high = max(start, at), min(end, at + b - a)
            if low < high:
                yield a + low - at, a + high - at
            at += b - a

    def check(self):
        digest = hashlib.sha256()
        with open(self.part, 'rb') as done:
            while block := done.read(1 << 22):
                digest.update(block)
        if self.part.stat().st_size == self.size and digest.hexdigest() == self.f['sha256']:
            os.replace(self.part, self.whole); self.map.unlink(missing_ok=True); self.finished = True
            return True
        self.tries += 1; self.done = set(); self.partial = {}; self.part.unlink(missing_ok=True); self.map.unlink(missing_ok=True)
        return False


class Slow(Exception):
    pass


class Download:
    """report(done, speed, connections, note) is called about twice a second. speed: bytes a second over the last minute, or None."""
    def __init__(self, files, report, most=MOST):
        self.files, self.report, self.most = files, report, most
        self.lock = threading.Lock(); self.error = None; self.stop = threading.Event()
        self.lines = {}                 # connection number -> (since, bytes, address) of what it is fetching now
        self.flying = collections.Counter(); self.samples = collections.deque(); self.got = 0; self.last_byte = time.monotonic(); self.replaced = 0
        self.recent = collections.deque(maxlen=12); self.work = collections.deque(); self.open = 0; self.trouble = 0

    # ---- What to fetch next ----
    def plan(self, file):
        if file.finished:
            return
        file.open(); self.open += 1
        missing = [n for n in range(file.count) if n not in file.done]
        if not missing:
            self.work.appendleft((file, None)); return
        self.work.extend((file, n) for n in missing)

    def take(self):
        with self.lock:
            if not self.work:
                return None
            file, n = self.work.popleft()
            if n is None:
                return file, None
            run = [n]; limit = max(1, min(RUN, len(self.work) // (2 * max(1, len(self.lines)))))      # smaller pieces near the end
            while len(run) < limit and self.work and self.work[0] == (file, run[-1] + 1):
                run.append(self.work.popleft()[1])
            return file, run

    def give_back(self, file, run):
        with self.lock:
            self.work.extendleft((file, n) for n in reversed(run))

    # ---- One connection ----
    def connection(self, me):
        import requests, urllib3
        web, failures = requests.Session(), 0
        try:
            while not self.stop.is_set():
                job = self.take()
                if not job:
                    if not self.open:
                        return
                    time.sleep(.1); continue
                file, run = job
                try:
                    if run:
                        self.fetch(web, me, file, run); failures = 0
                    self.settle(file)
                except Slow:
                    self.replaced += 1; web.close(); web = requests.Session()
                except (requests.RequestException, urllib3.exceptions.HTTPError):
                    failures += 1; self.trouble += 1; web.close(); web = requests.Session()
                    self.stop.wait(min(15, 2 ** failures * .5))
        except DownloadError as error:
            self.fail(error)
        except OSError as error:
            self.fail(error)
        finally:
            self.flying.pop(me, None); self.lines.pop(me, None); web.close()

    def fail(self, error):
        self.error = self.error or error; self.stop.set()

    def fetch(self, web, me, file, run):
        import requests
        data = bytearray(file.partial.pop(run[0], b'')); todo = collections.deque(run); began = time.monotonic()      # goes on inside a block that broke off
        start, end = run[0] * BLOCK + len(data), min(file.size, (run[-1] + 1) * BLOCK)
        try:
            if file.size:
                self.lines[me] = [time.monotonic(), 0]
                for a, b in file.places(start, end):
                    with web.get(file.f['url'], headers={'Range': f'bytes={a}-{b - 1}', 'Accept-Encoding': 'identity'}, stream=True, timeout=(15, 20)) as r:
                        if r.status_code in (401, 403, 404, 410) and not (r.status_code == 403 and r.history):       # 403 after a redirect: the temporary address ran out
                            raise DownloadError(f'{file.f["path"]} is no longer available at its address (error {r.status_code}). Update Whale Local in Settings, or get the newest version from its GitHub page.')
                        r.raise_for_status()
                        whole = r.status_code == 200
                        if whole and a:                # a server or proxy that ignores ranges: read up to the place
                            skip = a
                        else:
                            skip = 0
                        need = b - a
                        while need and (piece := r.raw.read1(1 << 16)):          # whatever has arrived, so a crawling line is noticed
                            if self.stop.is_set():
                                return
                            if skip:
                                used = min(skip, len(piece)); skip -= used; piece = piece[used:]
                            piece = piece[:need]; need -= len(piece); data += piece
                            line = self.lines.get(me)
                            if isinstance(line, list):
                                line[1] += len(piece)
                            self.flying[me] = len(data)
                            with self.lock:
                                self.got += len(piece); self.last_byte = time.monotonic()
                            while todo and len(data) >= file.length(todo[0]) and data:
                                n = todo[0]; size = file.length(n); file.keep(n, bytes(data[:size])); del data[:size]; todo.popleft(); self.flying[me] = len(data)
                            if line == 'slow':
                                raise Slow
                        if need:
                            raise requests.ConnectionError('The connection closed early.')
            else:
                file.keep(run[0], b''); todo.clear()              # an empty file
        finally:
            self.flying[me] = 0
            line = self.lines.get(me)
            if isinstance(line, list) and line[1] > 2e5:
                self.recent.append((time.monotonic(), line[1] / max(.01, time.monotonic() - began)))
            self.lines[me] = None
            if todo:
                if data:
                    file.partial[todo[0]] = bytes(data)
                self.give_back(file, list(todo))

    def settle(self, file):
        with file.lock:
            if file.finished or len(file.done) < file.count:
                return
            if file.check():
                with self.lock:
                    self.open -= 1
                return
            if file.tries > 1:
                raise DownloadError(f'{file.f["path"]} arrived damaged twice. Check the internet connection, then press Try again.')
        with self.lock:
            self.open -= 1
        self.plan(file)

    # ---- Everything together ----
    def speed(self, now, window=60):
        while len(self.samples) > 2 and now - self.samples[1][0] >= window:
            self.samples.popleft()
        if len(self.samples) < 2 or now - self.samples[0][0] < 3:
            return None
        return (self.got - self.samples[0][1]) / (now - self.samples[0][0])

    def held(self):
        return min(sum(f.size for f in self.files), sum(f.held() for f in self.files) + sum(list(self.flying.values())))

    def run(self):
        for file in self.files:
            self.plan(file)
        threads, number = {}, 0
        def add():
            nonlocal number
            number += 1; self.lines[number] = None
            threads[number] = threading.Thread(target=self.connection, args=(number,), daemon=True); threads[number].start()
        for _ in range(min(FIRST, self.most)):
            add()
        level = [time.monotonic(), 0, 0.0]; growing = True          # since, bytes then, speed with fewer connections
        while any(t.is_alive() for t in threads.values()):
            time.sleep(.25); now = time.monotonic()
            if not self.samples or now - self.samples[-1][0] >= .5:
                self.samples.append((now, self.got))
                quiet = now - self.last_byte
                checking = not self.work and not any(isinstance(l, list) for l in self.lines.values())
                if quiet > PATIENCE and not checking:
                    self.fail(Offline('The internet connection was lost. What is here is kept, and the download goes on by itself when the connection is back.'))
                self.report(self.held(), self.speed(now), len(threads), 'Checking the files' if checking else 'Connection lost, trying again' if quiet > 6 else None)
            # A connection that is far behind the others is replaced; its blocks go on from where it was.
            busy = {k: l for k, l in list(self.lines.items()) if isinstance(l, list)}
            rates = {k: l[1] / (now - l[0]) for k, l in busy.items() if now - l[0] > 8}
            others = sorted([*rates.values(), *(rate for at, rate in list(self.recent) if now - at < 30)])
            if len(others) > 1:
                middle = others[len(others) // 2]
                for k, rate in rates.items():
                    if rate < middle / 5 and middle > 5e4:
                        self.lines[k] = 'slow'; break
            # More connections only while they make the whole faster.
            if growing and now - level[0] >= 8:
                rate = (self.got - level[1]) / (now - level[0])
                if rate > level[2] * 1.1 and len(threads) + 2 <= self.most and len(self.work) > 4 * len(threads):
                    level = [now, self.got, rate]; add(); add()
                else:
                    growing = False
        if self.error:
            raise self.error
        self.report(self.held(), self.speed(time.monotonic()), 0, None)


def fetch_all(files, folder, report, most=MOST):
    todo = [File(f, folder) for f in files]
    Download(todo, report, most).run()
    if not all(f.finished for f in todo):
        raise DownloadError('The download finished but some files are missing. Press Try again.')
