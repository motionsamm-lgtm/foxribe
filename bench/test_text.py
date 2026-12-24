"""The engine must be able to say anything in any language, also as the packaged program, where Windows picks an old code page:
  python bench/test_text.py [path of whale-engine.exe]"""
import json, os, subprocess, sys, tempfile, wave
from pathlib import Path
sys.stdout.reconfigure(encoding='utf-8')
root = Path(__file__).resolve().parent.parent
engine = [str(Path(sys.argv[1]).resolve())] if len(sys.argv) > 1 else [sys.executable, str(root / 'engine/transcribe.py')]
env = {k: v for k, v in os.environ.items() if not k.startswith('PYTHON')} | {'PYTHONLEGACYWINDOWSSTDIO': '0', 'PYTHONUTF8': '0'}
with tempfile.TemporaryDirectory(prefix='Zoë 日本 हिन्दी ') as home:
    sound, plan = Path(home) / 'اردو.wav', Path(home) / 'plan.json'
    with wave.open(str(sound), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000); w.writeframes(bytes(16000 * 2 * 3))
    plan.write_text(json.dumps([[0.5, 1.0], [1.5, 2.5]]), encoding='utf-8')
    r = subprocess.run([*engine, '--file', str(sound), '--render', str(plan), '--outdir', home], capture_output=True, env=env)
    print(r.returncode, r.stdout.decode('utf-8', 'replace')[-300:], r.stderr.decode('utf-8', 'replace')[-300:])
    done = json.loads(r.stdout.decode('utf-8').strip().splitlines()[-1])
    assert r.returncode == 0 and Path(done['file']).is_file() and 'हिन्दी' in done['file'], done
print('text test passed')
