// Moving the data and the automatic backups: node bench/test_storage.js [folder with real data to copy]
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const Storage = require('../storage.js');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'whale store é '));
const put = (root, name, text) => { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const same = async (a, b, names = Storage.KEEP) => {
  const left = await Storage.filesIn(a, names), right = await Storage.filesIn(b, names);
  assert.deepStrictEqual(left.map(f => f.relative), right.map(f => f.relative));
  for (const { relative } of left) assert.strictEqual(await Storage.hash(path.join(a, relative)), await Storage.hash(path.join(b, relative)));
  return left.length;
};
(async () => {
  try {
    let old = path.join(home, 'Cache', 'app');
    if (process.argv[2]) fs.cpSync(process.argv[2], old, { recursive: true });          // works on a copy, never on the folder itself
    else { put(old, 'transcripts/a/result.json', '{"text":"ünï"}'); put(old, 'transcripts/a/edits.json', '{}'); put(old, 'transcripts/a/audio.webm', 'x'.repeat(9e5)); }
    put(old, 'names.json', '[]'); put(old, 'transcripts/x/half.tmp', 'junk');

    const target = path.join(home, 'Whale Local');
    fs.mkdirSync(target + '.partial/transcripts', { recursive: true }); put(target + '.partial', 'names.json', 'left by a power cut');
    let state = await Storage.open(old, target);
    assert.ok(state.moved && !state.problem && state.root === target, state.problem);
    console.log('ok  moved and compared', await same(old, target), 'files, the old copy is still there');
    put(old, 'names.json', '["later change in the old folder"]');
    state = await Storage.open(old, target); assert.ok(state.root === target && !state.moved);
    assert.strictEqual(fs.readFileSync(path.join(target, 'names.json'), 'utf8'), '[]'); console.log('ok  second start does not copy again');

    const bad = path.join(home, 'Bad');
    state = await Storage.open(old, bad, async (from, to, files) => { for (const f of files) put(to, f.relative, 'short'); });
    assert.ok(state.root === old && state.problem && !fs.existsSync(bad)); console.log('ok  a wrong copy -> stays on the old folder:', state.problem);
    state = await Storage.open(old, bad, async () => { throw Object.assign(new Error('x'), { code: 'ENOSPC' }); });
    assert.ok(state.root === old && /full/.test(state.problem)); console.log('ok  full drive -> stays on the old folder');
    put(path.join(home, 'Taken'), 'other.txt', 'mine'); state = await Storage.open(old, path.join(home, 'Taken'));
    assert.ok(state.root === old && fs.readFileSync(path.join(home, 'Taken', 'other.txt'), 'utf8') === 'mine'); console.log('ok  a folder with other files is left alone');
    state = await Storage.open(path.join(home, 'nothing'), path.join(home, 'New user')); assert.ok(!state.problem && state.root.endsWith('New user')); console.log('ok  new user');

    const backups = path.join(home, 'Backups'), day = n => new Date(2027, 0, n, 9, 0);
    assert.ok(await Storage.backUp(target, backups, { now: day(1) }));
    assert.strictEqual(await Storage.backUp(target, backups, { now: day(2) }), null); console.log('ok  no new backup when nothing changed');
    for (let n = 3; n < 11; n++) { put(target, 'names.json', JSON.stringify([n])); assert.ok(await Storage.backUp(target, backups, { now: day(n) })); }
    put(target, 'names.json', '[99]'); assert.strictEqual(await Storage.backUp(target, backups, { now: new Date(2027, 0, 10, 11) }), null);
    const kept = fs.readdirSync(backups); assert.strictEqual(kept.length, 5); assert.ok(kept.at(-1).startsWith('2027-01-10'));
    assert.strictEqual(fs.readFileSync(path.join(backups, kept.at(-1), 'names.json'), 'utf8'), '[10]');
    assert.ok(!(await Storage.filesIn(path.join(backups, kept.at(-1)), ['transcripts'])).some(f => f.relative.endsWith('audio.webm')));
    console.log('ok  the last 5 backups stay:', kept.join(', '));
    console.log('storage tests passed');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exit(1); });
