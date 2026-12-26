'use strict';
// node bench/test_report.js: nothing private gets into a bug report, and what is shown is what is sent.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), R = require('../report'), root = path.join(__dirname, '..');
const files = R.ours(root), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fox-report-')); let now = Date.UTC(2027, 0, 5, 9);
const secret = ['Marlow', 'Quill', 'Orchard', 'secret take', 'C:\\', '/Users/', 'said that', 'Kestrel'];
const clean = text => { for (const s of secret) assert(!text.toLowerCase().includes(s.toLowerCase()), `"${s}" is in: ${text}`); };
const nasty = [
  new Error("ENOENT: no such file or directory, open 'C:\\Users\\Marlow Quill\\Orchard\\secret take 3.mp4'"),
  'Traceback (most recent call last):\n  File "C:\\Users\\Marlow\\app\\transcribe.py", line 212, in main\n  File "C:\\Users\\Marlow\\venv\\torch\\nn.py", line 9\nRuntimeError: CUDA out of memory. Tried to allocate for Kestrel Orchard',
  'KeyError: \'and then Marlow said that the Orchard was closed\'', 'Marlow Quill', 'The original recording is not at /Users/marlow/Movies/Orchard.mov. Where is it?', 'PermissionError: [WinError 5] Access is denied: \'D:\\Kestrel\\final.wav\'', { toString() { throw new Error('Marlow'); } }, null, undefined, 'MarlowError: Quill', 'Orchard.js:12 Marlow.py:3 main.js:44'
];
const recent = new R.Recent({ file: path.join(dir, 'e.json'), root, now: () => now }); for (const e of nasty) recent.note('Transcribing', e, 'Best'); clean(JSON.stringify(recent.lines)); clean(fs.readFileSync(path.join(dir, 'e.json'), 'utf8'));
assert.match(R.safe(nasty[1], files), /^CUDA out of memory \| RuntimeError \| at transcribe\.py:212$/); assert.match(R.safe(nasty[0].message, files), /^ENOENT$/); assert.equal(R.safe(nasty[3], files), ''); assert.equal(R.safe(nasty.at(-1), files), 'at main.js:44');
recent.note('Trim', 'timed out'); recent.note('Trim', 'timed out'); assert.match(recent.list().at(-1), /^2027-01-05 09:00 Trim: timed out, 2 times$/); assert.equal(recent.list().length, 5); assert.equal(new R.Recent({ file: path.join(dir, 'e.json'), root, now: () => now }).list().length, 5, 'kept after a restart'); now += 2 * 864e5; assert.equal(recent.list().length, 0, 'old ones are left out');

const secrets = { recordings: ['Orchard secret take 3.mp4', 'a.mp4'], names: ['Marlow', 'Kestrel', 'Claude', 'Al'] };
for (const text of ['It broke with C:\\Users\\Marlow Quill\\My Films\\secret take 3.mp4 today', 'D:/Orchard/x and \\\\nas\\Kestrel\\b.wav', 'open "/Users/quill/Movies/Orchard/x.mov" fails', '~/Orchard/secret take.mov', 'orchard SECRET take 3 was cut', 'marlow could not open it', 'Kestrel.mp4 fails']) clean(R.tidy(text, secrets).replace(/today|fails/g, ''));
assert.equal(R.tidy('mail me: someone@example.com', secrets), 'mail me: [address]'); assert.equal(R.tidy('Claude is almost OK, 3/4 of it. See 10:30.', secrets), 'Claude is almost OK, 3/4 of it. See 10:30.', 'normal words stay'); assert.equal(R.tidy('a\u202eb\u0000c', {}), 'a b c');

const details = R.details({ version: '0.5.0', system: 'Windows 11 (26300) x64', card: 'NVIDIA GeForce RTX 4060, 8 GB', mode: 'Best, One voice', errors: ['x'] }), made = R.make({ what: 'It stops at 40%.\nEvery time.', steps: '1. Add a file\n2. Press Best', part: 'Transcribing', details, secrets }), url = new URL(made.url);
assert.equal(made.problem, ''); assert.equal(url.origin + url.pathname, 'https://github.com/motionsamm-lgtm/foxribe/issues/new'); assert.equal(made.title, 'Bug: It stops at 40%.');
const form = fs.readFileSync(path.join(root, '.github/ISSUE_TEMPLATE/bug.yml'), 'utf8'), ids = [...form.matchAll(/id: (\w+)/g)].map(m => m[1]), labels = [...form.matchAll(/label: "?([^",\n]+)"?/g)].map(m => m[1].trim());
assert.deepEqual(ids, Object.keys(R.TITLES)); assert.deepEqual(labels, Object.values(R.TITLES), 'the form on GitHub has the same titles');
assert.equal(ids.map((id, i) => `### ${labels[i]}\n\n${url.searchParams.get(id)}`).join('\n\n'), made.text, 'what is shown is what is sent'); assert.deepEqual([...url.searchParams.keys()], ['template', 'title', ...ids], 'nothing else is in the address');
assert.match(R.make({ what: '', steps: 'x', details }).problem, /what went wrong/); assert.match(R.make({ what: 'x', steps: '', details }).problem, /just before/); assert.match(R.make({ what: 'x'.repeat(1501), steps: 'y', details }).problem, /1500/); assert.match(R.make({ what: 'ا'.repeat(1400), steps: 'y', details }).problem, /shorter/); assert.equal(R.make({ what: 'x', steps: 'y', part: 'evil', details }).text.includes('evil'), false);
assert.equal(R.cardName('ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 (0x00002882) Direct3D11 vs_5_0 ps_5_0, D3D11)'), 'NVIDIA GeForce RTX 4060'); assert.equal(R.cardName('ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)'), 'Apple M2'); assert.equal(R.cardName(''), 'not known');
fs.rmSync(dir, { recursive: true }); console.log('Bug reports: OK');
