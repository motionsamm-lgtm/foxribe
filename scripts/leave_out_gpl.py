"""Takes the x264 and x265 video encoders (GPL) out of the bundled FFmpeg.

Whale Local only reads recordings and writes sound, so nothing ever calls them. FFmpeg still wants files with these names when it
starts; it gets empty stand-ins in which every function answers "not available". The rest of this FFmpeg build is LGPL.
  <python with ziglang and pefile> scripts/leave_out_gpl.py <folder of av.libs>"""
import subprocess, sys, tempfile
from pathlib import Path


def leave_out(folder):
    import pefile
    folder, wanted = Path(folder), {}
    for dll in folder.glob('*.dll'):
        pe = pefile.PE(str(dll), fast_load=True); pe.parse_data_directories([1])
        for entry in getattr(pe, 'DIRECTORY_ENTRY_IMPORT', []):
            if entry.dll.lower().startswith((b'libx264', b'libx265')):
                wanted.setdefault(entry.dll.decode(), set()).update(i.name.decode() for i in entry.imports)
        pe.close()
    if len(wanted) != 2:
        raise SystemExit(f'Expected FFmpeg to use x264 and x265, found: {sorted(wanted) or "neither"}. Check the licence of this build.')
    with tempfile.TemporaryDirectory() as temp:
        for name, functions in wanted.items():
            source = Path(temp) / 'stand_in.c'
            source.write_text('/* Stand-in made by Whale Local. Contains no x264 or x265 code. */\n' + '\n'.join(
                f'__declspec(dllexport) {"char x264_levels[8192] = {0};" if f == "x264_levels" else f"long long {f}(void) {{ return 0; }}" if "open" in f or "api_get" in f else f"long long {f}(void) {{ return -1; }}"}'
                for f in sorted(functions)) + '\n', encoding='ascii')
            made = Path(temp) / name
            subprocess.run([sys.executable, '-m', 'ziglang', 'cc', '-target', 'x86_64-windows-gnu', '-shared', '-O2', '-s', str(source), '-o', str(made)], check=True)
            made.replace(folder / name) if made.drive == (folder / name).drive else (folder / name).write_bytes(made.read_bytes())
    for gone in ('libx264', 'libx265'):
        big = [f.name for f in folder.glob(gone + '*') if f.stat().st_size > 400_000]
        if big:
            raise SystemExit(f'Still the real encoder: {big}')
    print('Left out:', ', '.join(sorted(wanted)))


if __name__ == '__main__':
    leave_out(sys.argv[1])
