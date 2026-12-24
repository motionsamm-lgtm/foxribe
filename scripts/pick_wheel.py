"""Takes only the needed files out of a big wheel, straight from its official address (a wheel is a zip file).
PyTorch for NVIDIA cards is 2.6 GB. A quarter is cuBLAS and cuDNN, which the installer already has, and some of it is only
for compiling or for several graphics cards. Used by make_pack.py; on its own it updates PyTorch in engine/pack.json:

  engine/.venv/Scripts/python scripts/pick_wheel.py [folder of an unpacked, checked copy to compare with]"""
import hashlib, io, json, re, struct, sys, zipfile, zlib
from pathlib import Path
import requests
DROP = re.compile(r'^torch/(include|share|test)/|^torch/lib/[^/]+\.lib$|^torch/bin/protoc|^torch/lib/(cublas|cublasLt|cudnn|cusolverMg|curand|nvperf_host)[^/]*\.dll$|^torch/lib/nvrtc64_120_0\.alt\.dll$')
web = requests.Session()


class Remote(io.RawIOBase):
    def __init__(self, url, size): self.url, self.size, self.at = url, size, 0
    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.at
    def seek(self, to, how=0): self.at = {0: 0, 1: self.at, 2: self.size}[how] + to; return self.at
    def readinto(self, room):
        if self.at >= self.size: return 0
        r = web.get(self.url, headers={'Range': f'bytes={self.at}-{min(self.size, self.at + len(room)) - 1}', 'Accept-Encoding': 'identity'}, timeout=60)
        if r.status_code != 206: raise SystemExit('This address does not allow parts of a file.')
        room[:len(r.content)] = r.content; self.at += len(r.content); return len(r.content)


def pick(wheel, compare=None):
    """The same entry with 'ranges' (what to download), 'members' (what is in it) and the checksum of exactly these bytes."""
    full = wheel.get('of', wheel['size'])
    with zipfile.ZipFile(io.BufferedReader(Remote(wheel['url'], full), 1 << 20)) as z:
        every = sorted((i for i in z.infolist() if not i.is_dir()), key=lambda i: i.header_offset); directory = z.start_dir
    ends = [i.header_offset for i in every[1:]] + [directory]
    ranges, members, at = [], [], 0
    for item, end in zip(every, ends):
        if DROP.search(item.filename): continue
        if ranges and item.header_offset == ranges[-1][1]: ranges[-1][1] = end
        else: ranges.append([item.header_offset, end])
        members.append([item.filename, at, item.compress_size, item.compress_type, item.CRC]); at += end - item.header_offset
    size, digest, held, n, begin = at, hashlib.sha256(), bytearray(), 0, 0
    for a, b in ranges:                                      # read once: checksum of the bytes, and every file against its own
        with web.get(wheel['url'], headers={'Range': f'bytes={a}-{b - 1}', 'Accept-Encoding': 'identity'}, stream=True, timeout=60) as r:
            for block in r.iter_content(1 << 20):
                digest.update(block); held += block
                while n < len(members):
                    stop = members[n + 1][1] if n + 1 < len(members) else size
                    if begin + len(held) < stop: break
                    data = unpack(held, 0, members[n]); name = members[n][0]
                    if compare and not name.endswith(('RECORD', '_pth')) and (Path(compare) / name).is_file() and (Path(compare) / name).read_bytes() != data: raise SystemExit(name + ' differs from the checked copy')
                    del held[:stop - begin]; begin = stop; n += 1
    assert n == len(members), 'incomplete'
    return dict(name=wheel['name'], url=wheel['url'], of=full, size=size, sha256=digest.hexdigest(), ranges=ranges, members=members)


def unpack(blob, at, member):
    name, _, packed, kind, crc = member
    names, extra = struct.unpack('<HH', blob[at + 26:at + 30]); start = at + 30 + names + extra; raw = bytes(blob[start:start + packed])
    data = zlib.decompress(raw, -15) if kind == 8 else raw
    if zlib.crc32(data) != crc: raise SystemExit(name + ' is damaged')
    return data


if __name__ == '__main__':
    file = Path(__file__).resolve().parent.parent / 'engine/pack.json'; pack = json.loads(file.read_text(encoding='utf-8'))
    pack['wheels'] = [pick(w, sys.argv[1] if len(sys.argv) > 1 else None) if w['name'].startswith('torch ') else w for w in pack['wheels']]
    # An installation of an earlier version has the same packages, only more files: it stays in use.
    pack['also'] = sorted({*pack.get('also', []), pack['version']})
    pack['version'] = hashlib.sha256(json.dumps([pack['python'], pack['wheels']]).encode()).hexdigest()[:10]
    file.write_text(json.dumps(pack, indent=1) + '\n', encoding='utf-8')
    t = next(w for w in pack['wheels'] if w['name'].startswith('torch '))
    print('PyTorch', round(t['of'] / 1e9, 2), '->', round(t['size'] / 1e9, 2), 'GB in', len(t['ranges']), 'pieces,', len(t['members']), 'files; second model now', round((pack['python']['size'] + sum(w['size'] for w in pack['wheels']) + sum(f['size'] for m in pack['models'] if 'Qwen' in m for f in pack['models'][m]['files'])) / 1e9, 2), 'GB')
