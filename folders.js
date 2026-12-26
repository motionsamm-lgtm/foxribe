'use strict';
// Folders are extra information only: folders.json says which folder a transcript is shown in. No transcript is ever moved, changed or
// deleted here. A transcript the file does not mention is in "Claude" when Claude made it, otherwise in "Unsorted".
// No Electron in here, so `node bench/test_folders.js` can run it.
const fs = require('fs'), path = require('path');
const { randomUUID } = require('crypto');

const BUILT_IN = { claude: 'Claude', unsorted: 'Unsorted' }, MOST = 300, LONGEST = 60;
const fail = message => { throw Object.assign(new Error(message), { forClaude: true }); };
const same = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;
const known = id => typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);
const fresh = () => ({ version: 1, current: 'unsorted', folders: Object.entries(BUILT_IN).map(([id, name]) => ({ id, name, open: true })), places: {} });

function cleanName(value) {
  const name = typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim() : '';
  if (!name) fail('Give the folder a name.');
  if (name.length > LONGEST) fail(`A folder name has at most ${LONGEST} characters.`);
  return name;
}

// Whatever is in the file, the result is complete and safe to use. Throws when it is not this kind of file at all.
function read(text) {
  const saved = JSON.parse(text), state = fresh();
  if (!saved || !Array.isArray(saved.folders) || !saved.places || typeof saved.places !== 'object' || Array.isArray(saved.places)) throw new SyntaxError('This is not a list of folders.');
  const folders = [];
  for (const f of saved.folders) {
    if (typeof f?.id !== 'string' || typeof f.name !== 'string' || folders.some(x => x.id === f.id)) continue;
    folders.push({ id: f.id, name: Object.hasOwn(BUILT_IN, f.id) ? BUILT_IN[f.id] : f.name.slice(0, LONGEST), open: f.open !== false });
  }
  for (const f of state.folders) if (!folders.some(x => x.id === f.id)) folders.push(f);
  state.folders = folders;
  for (const [id, folder] of Object.entries(saved.places)) if (known(id) && folders.some(f => f.id === folder)) state.places[id] = folder;
  if (folders.some(f => f.id === saved.current && f.open)) state.current = saved.current;
  return state;
}

// file: () -> where folders.json is. write(file, text): replaces the file in one step.
module.exports = ({ file, write, warn = () => {} }) => {
  let state = null, line = Promise.resolve();
  const find = id => state.folders.find(f => f.id === id) || fail('This folder is no longer there.');
  const view = () => structuredClone(state);

  async function load() {
    if (state) return;
    let text;
    try { text = await fs.promises.readFile(file(), 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; state = fresh(); return; }      // unreadable for a moment: try again later, never start over
    try { state = read(text); } catch (error) {
      // Damaged: the file is kept under another name, so nothing in it is lost.
      const kept = path.join(path.dirname(file()), `folders-damaged-${Date.now()}.json`);
      await fs.promises.rename(file(), kept); warn(`The folders could not be read (${error.message}). The old file is ${path.basename(kept)}.`); state = fresh(); state.damaged = true;
    }
  }
  // One change at a time. When saving fails, nothing has changed.
  const change = work => line = line.catch(() => {}).then(async () => {
    await load(); const before = structuredClone(state);
    try { const result = work(); delete state.damaged; await write(file(), JSON.stringify(state, null, 1)); return result; } catch (error) { state = before; throw error; }
  });
  const freeName = (name, except) => { if (state.folders.some(f => f.id !== except && same(f.name, name))) fail(`There is already a folder called "${name}".`); return name; };
  const put = (id, folder) => { state.places[id] = folder; };

  return {
    get: () => line = line.catch(() => {}).then(async () => { await load(); return view(); }),
    create: name => change(() => {
      const f = { id: randomUUID(), name: freeName(cleanName(name)), open: true }; if (state.folders.length >= MOST) fail('There are too many folders.');
      const at = state.folders.findIndex(x => Object.hasOwn(BUILT_IN, x.id)); state.folders.splice(at, 0, f); return f.id;           // new ones stand above the built-in ones
    }),
    rename: (id, name) => change(() => { if (Object.hasOwn(BUILT_IN, id)) fail('This folder keeps its name.'); const f = find(id); f.name = freeName(cleanName(name), id); }),
    // Puts a folder in front of another one, or last.
    reorder: (id, before) => change(() => { const f = find(id); if (id === before) return; if (before !== null) find(before); state.folders = state.folders.filter(x => x !== f); state.folders.splice(before === null ? state.folders.length : state.folders.findIndex(x => x.id === before), 0, f); }),
    // Opening a folder makes it the one new transcriptions go to. Closing that one sends them to Unsorted.
    show: (id, open) => change(() => { const f = find(id); f.open = Boolean(open); if (open) state.current = id; else if (state.current === id) state.current = 'unsorted'; }),
    // Moves transcripts. Returns where they were, for undo. `of` tells where one is that the file does not mention.
    move: (ids, folder, of = () => 'unsorted') => change(() => {
      if (!Array.isArray(ids) || !ids.length || ids.length > 20000 || !ids.every(known)) fail('Choose at least one transcript.');
      find(folder); const was = Object.fromEntries(ids.map(id => [id, state.places[id] || of(id)])); for (const id of ids) put(id, folder); return was;
    }),
    putBack: places => change(() => { for (const [id, folder] of Object.entries(places || {})) if (known(id)) put(id, state.folders.some(f => f.id === folder) ? folder : 'unsorted'); }),
    // The transcripts of a deleted folder go to Unsorted. Returns what is needed to bring the folder back.
    remove: id => change(() => {
      if (Object.hasOwn(BUILT_IN, id)) fail('This folder always stays.');
      const folder = find(id), at = state.folders.indexOf(folder), ids = Object.keys(state.places).filter(x => state.places[x] === id);
      state.folders.splice(at, 1); for (const x of ids) state.places[x] = 'unsorted'; if (state.current === id) state.current = 'unsorted';
      return { folder, at, ids };
    }),
    restore: ({ folder, at, ids } = {}) => change(() => {
      if (!known(folder?.id) || !Array.isArray(ids) || state.folders.some(f => f.id === folder.id)) fail('This folder could not be brought back.');
      state.folders.splice(Number.isInteger(at) ? at : 0, 0, { id: folder.id, name: freeName(cleanName(folder.name)), open: folder.open !== false });
      for (const id of ids) if (known(id) && state.places[id] === 'unsorted') state.places[id] = folder.id;                            // moved somewhere else meanwhile: stays there
    }),
    of: item => { const f = state?.places[item.id]; return f || (item.by === 'claude' ? 'claude' : 'unsorted'); }
  };
};
module.exports.BUILT_IN = BUILT_IN;
