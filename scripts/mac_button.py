"""Switches the Mac card on the landing page between "Coming soon" and the beta button.

  python scripts/mac_button.py on      (only after the beta was tried on a real Mac)
  python scripts/mac_button.py off

It changes landing/index.html only. Copy that file to the gh-pages branch to publish it."""
import sys
from pathlib import Path
PAGE = Path(__file__).resolve().parent.parent / 'landing/index.html'
TAG = 'mac-v0.4.0-beta.1'
LINK = f'https://github.com/motionsamm-lgtm/foxribe/releases/tag/{TAG}'
ARROW = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12M6 11l6 6 6-6M5 21h14"/></svg>'
OFF = '<div class="dl" id="mac"><h3>Mac</h3><ul><li>For Apple Silicon: M1 and newer</li><li>In the works, starting as a beta</li></ul><span class="btn off">Coming soon</span></div>'
ON = ('<div class="dl on" id="mac"><h3>Mac</h3><ul><li>For Apple Silicon: M1 and newer, macOS 14 or newer</li><li>16 GB of memory for both models, 8 GB for one</li><li>A beta: expect rough edges</li></ul>'
      f'<a class="btn" href="{LINK}">{ARROW}Download the Mac beta</a></div>')

want = sys.argv[1] if len(sys.argv) == 2 else ''
if want not in ('on', 'off'):
    raise SystemExit(__doc__)
old, new = (OFF, ON) if want == 'on' else (ON, OFF)
page = PAGE.read_bytes().decode('utf-8')
if new in page:
    raise SystemExit(f'The Mac button is already {want}.')
if page.count(old) != 1:
    raise SystemExit('The Mac card on the page looks different than expected. Nothing was changed.')
PAGE.write_bytes(page.replace(old, new).encode('utf-8'))
print('The Mac button is', want)
