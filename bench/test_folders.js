'use strict';
// node bench/test_folders.js: folders never lose a transcript and never write anything but folders.json.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { randomUUID } = require('crypto');
const Folders = require('../folders.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fox-folders-')), file = path.join(root, 'folders.json');
let broken = false; const write = async (to, text) => { if (broken) throw new Error('The drive is full.'); fs.writeFileSync(to + '.tmp', text); fs.renameSync(to + '.tmp', to); };
const make = (warnings = []) => Folders({ file: () => file, write, warn: w => warnings.push(w) });
const refuses = (work, text) => assert.rejects(work, error => error.forClaude && error.message.includes(text));

(async () => {
  let f = make(); const ids = Array.from({ length: 500 }, randomUUID), names = async () => (await f.get()).folders.map(x => x.name);
  assert.deepEqual(await names(), ['Claude', 'Unsorted']); assert(!fs.existsSync(file), 'looking at folders writes nothing');
  assert.equal(f.of({ id: ids[0] }), 'unsorted'); assert.equal(f.of({ id: ids[0], by: 'claude' }), 'claude');
  const a = await f.create('  Client \n A '), b = await f.create('Podcast'); assert.deepEqual(await names(), ['Client A', 'Podcast', 'Claude', 'Unsorted']);
  await refuses(f.create('client a'), 'already'); await refuses(f.create('claude'), 'already'); await refuses(f.create(' \u200b '), 'name'); await refuses(f.create('x'.repeat(61)), '60'); await refuses(f.create(5), 'name');
  await refuses(f.rename('claude', 'x'), 'keeps'); await refuses(f.rename(a, 'PODCAST'), 'already'); await f.rename(a, 'client a'); assert.equal((await names())[0], 'client a');
  await f.reorder(b, a); assert.deepEqual(await names(), ['Podcast', 'client a', 'Claude', 'Unsorted']); await f.reorder('claude', b); await f.reorder(b, null); assert.deepEqual(await names(), ['Claude', 'client a', 'Unsorted', 'Podcast']);
  await f.show(a, true); assert.equal((await f.get()).current, a); await f.show(a, false); assert.equal((await f.get()).current, 'unsorted');
  await refuses(f.move([], a), 'at least'); await refuses(f.move(['../x'], a), 'at least'); await refuses(f.move([ids[0]], 'nope'), 'no longer');
  const was = await f.move(ids.slice(0, 300), a, id => id === ids[1] ? 'claude' : 'unsorted'); assert.equal(was[ids[1]], 'claude'); assert.equal(was[ids[0]], 'unsorted');
  const own = await f.move([ids[400]], a, id => f.of({ id })); assert.equal(own[ids[400]], 'unsorted', 'where it was, not where it is now'); await f.putBack(own); assert.equal(f.of({ id: ids[400] }), 'unsorted');
  await Promise.all(ids.slice(0, 50).map(id => f.move([id], b)));                                        // many at the same time
  f = make(); let s = await f.get(); assert.equal(Object.values(s.places).filter(x => x === a).length, 250); assert.equal(Object.values(s.places).filter(x => x === b).length, 50); assert.equal(s.folders.find(x => x.id === a).open, false, 'open and closed is remembered');
  await refuses(f.remove('unsorted'), 'always'); await refuses(f.remove('claude'), 'always');
  const gone = await f.remove(a); assert.equal(gone.ids.length, 250); assert(ids.slice(50, 300).every(id => f.of({ id, by: 'claude' }) === 'unsorted'), 'they go to Unsorted, also what Claude made');
  await f.move([ids[60]], b); await f.restore(gone); assert.equal(f.of({ id: ids[60] }), b); assert.equal(f.of({ id: ids[61] }), a); assert.deepEqual(await names(), ['Claude', 'client a', 'Unsorted', 'Podcast']); await refuses(f.restore(gone), 'brought back');
  await f.putBack({ [ids[60]]: 'unsorted', [ids[61]]: 'a folder that is gone', bad: a }); assert.equal(f.of({ id: ids[61] }), 'unsorted'); assert(!('bad' in (await f.get()).places));
  broken = true; const before = await f.get(); await assert.rejects(f.move([ids[0]], a), /full/); await assert.rejects(f.create('New'), /full/); broken = false; assert.deepEqual(await f.get(), before, 'nothing changed when saving failed');
  fs.writeFileSync(file, '{"folders": [{"id"'); const warnings = []; f = make(warnings); assert.deepEqual(await names(), ['Claude', 'Unsorted']); assert.equal(warnings.length, 1);
  assert.equal(fs.readdirSync(root).filter(n => /^folders-damaged-\d+\.json$/.test(n)).length, 1, 'the damaged file is kept'); assert((await f.get()).damaged);
  fs.writeFileSync(file, JSON.stringify({ folders: [{ id: 'claude', name: 'Hacked' }, { id: 5 }, null], places: { [ids[0]]: 'nowhere', x: 'claude' }, current: 7 })); f = make(); assert.deepEqual(await names(), ['Claude', 'Unsorted']); assert.deepEqual((await f.get()).places, {});
  fs.rmSync(file); fs.mkdirSync(file); f = make(); await assert.rejects(f.create('x')); assert(fs.statSync(file).isDirectory(), 'something unreadable is never replaced');
  fs.rmSync(root, { recursive: true }); console.log('Folders: OK');
})().catch(error => { console.error(error); process.exit(1); });
