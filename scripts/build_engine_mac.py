"""Builds engine/dist/whale-engine for Macs with an Apple chip. Only runs on such a Mac: MLX does not exist for Intel Macs.

  python3.12 -m pip install -r engine/requirements-mac.txt -c engine/constraints.txt pyinstaller==6.22.3
  python3.12 scripts/build_engine_mac.py

Windows has its own script (build_engine.py) and its own engine. The rules are shared; only the model calls differ."""
import os, platform, re, shutil, subprocess, sys, tempfile
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
E = ROOT / 'engine'
OLDEST = '14.0'                        # the oldest macOS the app starts on
MLX = '0.32.5'                         # the newest one that still has a version for macOS 14
COLLECT = ['faster_whisper', 'ctranslate2', 'av', 'tokenizers', 'huggingface_hub', 'onnxruntime', 'sherpa_onnx', 'mlx']
OWN = ['audio', 'decide', 'download', 'gpu', 'mac', 'merge', 'packs', 'preview', 'qwen_asr_local', 'qwen_mlx', 'speakers', 'timing', 'trim', 'whisper_asr', 'whisper_mlx', 'worker',
       'mlx_audio.stt.models.whisper.whisper', 'mlx_audio.stt.models.whisper.timing', 'mlx_audio.stt.models.qwen3_asr.qwen3_asr', 'mlx_audio.lm.models.cache']
LEAVE = ['torch', 'transformers', 'tkinter', 'scipy', 'librosa', 'sounddevice', 'soundfile']
run = lambda *a, **k: subprocess.run([str(x) for x in a], check=True, **k)


def packages():
    """pip would pick the MLX for the macOS of this computer, and that one does not start on an older Mac."""
    with tempfile.TemporaryDirectory() as t:
        run(sys.executable, '-m', 'pip', 'download', '-q', '--platform', 'macosx_14_0_arm64', '--only-binary=:all:', '--no-deps', '-d', t, f'mlx=={MLX}', f'mlx-metal=={MLX}')
        run(sys.executable, '-m', 'pip', 'install', '-q', '--no-deps', '--force-reinstall', *Path(t).glob('*.whl'))
    run(sys.executable, '-m', 'pip', 'install', '-q', '--no-deps', 'mlx-audio==0.6.13')


def leave_out_gpl(folder):
    """The same as leave_out_gpl.py for Windows: empty stand-ins for the x264 and x265 encoders, which nothing here ever calls."""
    wanted = {}
    libraries = sorted({f.resolve() for f in folder.rglob('*.dylib')})
    for lib in libraries:
        for symbol, source in re.findall(r'\(undefined\).*? external _(\S+) \(from (libx26[45])', subprocess.run(['nm', '-m', str(lib)], capture_output=True, text=True).stdout):
            wanted.setdefault(source, set()).add(symbol)
    if sorted(wanted) != ['libx264', 'libx265']:
        raise SystemExit(f'Expected FFmpeg to use x264 and x265, found: {sorted(wanted) or "neither"}. Check the licence of this build.')
    for name, functions in wanted.items():
        for lib in [f for f in libraries if f.name.startswith(name)]:
            ident = subprocess.run(['otool', '-D', str(lib)], capture_output=True, text=True, check=True).stdout.strip().splitlines()[-1]
            version = re.search(r'compatibility version ([\d.]+)', subprocess.run(['otool', '-L', str(lib)], capture_output=True, text=True, check=True).stdout.split(ident, 2)[-1]).group(1)
            with tempfile.TemporaryDirectory() as t:
                source = Path(t) / 'stand_in.c'
                source.write_text('/* Stand-in made by Foxribe. Contains no x264 or x265 code. */\n' + '\n'.join(
                    'char x264_levels[8192] = {0};' if f == 'x264_levels' else f'long long {f}(void) {{ return {0 if "open" in f or "api_get" in f else -1}; }}' for f in sorted(functions)) + '\n')
                lib.unlink()
                run('clang', '-dynamiclib', '-arch', 'arm64', f'-mmacosx-version-min={OLDEST}', '-O2', '-install_name', ident, '-compatibility_version', version, '-current_version', version, source, '-o', lib)
            run('codesign', '--force', '--sign', '-', lib)
            if lib.stat().st_size > 400_000:
                raise SystemExit(f'Still the real encoder: {lib}')
    print('Left out:', ', '.join(sorted(wanted)))


def oldest_system(folder):
    """Every program file must start on macOS 14."""
    late = []
    for f in {f.resolve() for f in folder.rglob('*') if f.is_file() and (f.suffix in ('.dylib', '.so') or f.name in ('whale-engine', 'Python'))}:
        needs = re.findall(r'minos (\d+)\.(\d+)', subprocess.run(['vtool', '-arch', 'arm64', '-show-build', str(f)], capture_output=True, text=True).stdout)
        if any((int(a), int(b)) > (14, 0) for a, b in needs):
            late.append(f'{f.name} {needs}')
    if late:
        raise SystemExit('Needs a newer macOS: ' + ', '.join(sorted(late)))
    print('Starts on macOS 14 and newer')


def main():
    if sys.platform != 'darwin' or platform.machine() != 'arm64':
        raise SystemExit('This engine can only be built on a Mac with an Apple chip.')
    packages()
    import PyInstaller.__main__ as builder
    import mlx_audio
    speech = Path(mlx_audio.__file__).parent       # it looks at its own folders when it starts; only these two models are used
    folders = [a for m in ('stt/models/whisper', 'stt/models/qwen3_asr') for a in ('--add-data', f'{speech / m}:mlx_audio/{m}')]
    builder.run(['--noconfirm', '--clean', '--onedir', '--console', '--name', 'whale-engine', '--log-level', 'WARN', '--paths', str(E), '--target-arch', 'arm64', *folders,
                 '--distpath', str(E / 'dist'), '--workpath', str(ROOT / 'build/pyinstaller'), '--specpath', str(ROOT / 'build/pyinstaller'),
                 *[a for c in COLLECT for a in ('--collect-all', c)], *[a for m in OWN for a in ('--hidden-import', m)],
                 *[a for m in LEAVE for a in ('--exclude-module', m)], str(E / 'transcribe.py')])
    out = E / 'dist/whale-engine'
    leave_out_gpl(out / '_internal')
    oldest_system(out)
    from collect_licences import collect
    collect(E / 'dist/licences')
    source = E / 'dist/engine-src'             # packs.py reads the model list from here, as on Windows
    shutil.rmtree(source, ignore_errors=True); source.mkdir()
    shutil.copy2(E / 'pack-mac.json', source)
    env = {k: v for k, v in os.environ.items() if not k.startswith(('PYTHON', 'WHALE'))}
    for check in ('--check', '--check-speakers', '--setup-status'):
        run(out / 'whale-engine', check, env=env)
    print('Engine', round(sum(f.stat().st_size for f in out.rglob('*') if f.is_file() and not f.is_symlink()) / 1e9, 2), 'GB')


if __name__ == '__main__':
    main()
