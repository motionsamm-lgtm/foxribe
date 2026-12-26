// Where transcripts, edits, labels, names lists and settings live, and how they get there.
// Up to 0.2 they were in a folder called "Cache", which cleanup tools empty. They move once: copy, check, switch.
// The old copy is never touched. No Electron in here, so `node bench/test_storage.js` can run it.
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');

const MARK = 'whale-data.json';                       // says that this folder is complete and in use
const KEEP = ['transcripts', 'speaker-models', 'names.json', 'claude.json', 'settings.json', 'folders.json'];
const TEXT = ['transcripts', 'names.json', 'claude.json', 'settings.json', 'folders.json'];
const SKIP = /\.tmp$/i;
const HEAVY = new Set(['audio.webm', 'waveform.json']);          // can be made again from the recording

const exists = file => fs.promises.stat(file).then(() => true, () => false);

async function filesIn(root, names, skip = () => false) {
  const found = [];
  async function walk(relative) {
    const stat = await fs.promises.stat(path.join(root, relative)).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (!stat) return;
    if (stat.isDirectory()) { for (const name of (await fs.promises.readdir(path.join(root, relative))).sort()) await walk(path.join(relative, name)); return; }
    if (stat.isFile() && !SKIP.test(relative) && !skip(path.basename(relative))) found.push({ relative, size: stat.size, changed: stat.mtimeMs });
  }
  for (const name of names) await walk(name);
  return found;
}

const hash = file => new Promise((resolve, reject) => {
  const sum = createHash('sha256');
  fs.createReadStream(file).on('data', part => sum.update(part)).on('error', reject).on('end', () => resolve(sum.digest('hex')));
});

// Copies the files and reads every copy back. Any difference is an error.
async function copyChecked(from, to, files) {
  for (const { relative, changed } of files) {
    const source = path.join(from, relative), target = path.join(to, relative);
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    await fs.promises.copyFile(source, target);
    await fs.promises.utimes(target, new Date(changed), new Date(changed));
    if (await hash(source) !== await hash(target)) throw new Error(`The copy of ${path.basename(relative)} does not match.`);
  }
}

// Returns { root, moved, problem }. When anything goes wrong the old folder stays in use and nothing is lost.
async function open(oldRoot, newRoot, copy = copyChecked) {
  if (path.resolve(oldRoot) === path.resolve(newRoot)) { await fs.promises.mkdir(newRoot, { recursive: true }); return { root: newRoot, moved: 0 }; }
  if (await exists(path.join(newRoot, MARK))) return { root: newRoot, moved: 0 };
  const partial = newRoot + '.partial';
  try {
    const files = await filesIn(oldRoot, KEEP);
    if (await exists(newRoot) && (await fs.promises.readdir(newRoot)).length) throw new Error(`There are already other files in ${newRoot}.`);
    await fs.promises.rm(partial, { recursive: true, force: true });          // left by a power cut during an earlier try
    await fs.promises.mkdir(partial, { recursive: true });
    await copy(oldRoot, partial, files);
    const after = await filesIn(partial, KEEP);
    const list = found => JSON.stringify(found.map(({ relative, size }) => [relative, size]));
    if (list(after) !== list(files) || list(await filesIn(oldRoot, KEEP)) !== list(files)) throw new Error('The copy is not complete.');
    await fs.promises.writeFile(path.join(partial, MARK), JSON.stringify({ version: 1, created: Date.now(), files: files.length }));
    await fs.promises.rmdir(newRoot).catch(error => { if (error.code !== 'ENOENT') throw error; });      // only ever removes an empty folder
    await fs.promises.rename(partial, newRoot);
    return { root: newRoot, moved: files.length };
  } catch (error) {
    return { root: oldRoot, moved: 0, problem: error.code === 'ENOSPC' ? 'The drive is full.' : error.message };
  }
}

// A copy of everything that was typed or transcribed, kept apart from the originals. At most one a day, the last five stay.
const BACKUP = /^\d{4}-\d{2}-\d{2} \d{2}\.\d{2}$/;
async function backUp(root, folder, { keep = 5, now = new Date(), every = 20 * 3600e3 } = {}) {
  const files = await filesIn(root, TEXT, name => HEAVY.has(name));
  if (!files.length) return null;
  await fs.promises.mkdir(folder, { recursive: true });
  const earlier = async () => (await fs.promises.readdir(folder)).filter(name => BACKUP.test(name)).sort();
  const last = (await earlier()).at(-1);
  const state = JSON.stringify(files.map(({ relative, size, changed }) => [relative, size, Math.round(changed)]));
  const fingerprint = createHash('sha256').update(state).digest('hex');
  if (last) {
    const info = await fs.promises.readFile(path.join(folder, last, 'backup.json'), 'utf8').then(JSON.parse).catch(() => ({}));
    if (info.fingerprint === fingerprint || now - info.created < every) return null;
  }
  const two = n => String(n).padStart(2, '0');
  const name = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}`;
  const partial = path.join(folder, name + '.partial');
  for (const left of await fs.promises.readdir(folder)) if (left.endsWith('.partial')) await fs.promises.rm(path.join(folder, left), { recursive: true, force: true });
  await copyChecked(root, partial, files);
  await fs.promises.writeFile(path.join(partial, 'backup.json'), JSON.stringify({ created: +now, fingerprint, files: files.length }));
  await fs.promises.rename(partial, path.join(folder, name));
  const all = await earlier();
  for (const old of all.slice(0, Math.max(0, all.length - keep))) await fs.promises.rm(path.join(folder, old), { recursive: true, force: true });
  return path.join(folder, name);
}

module.exports = { open, backUp, filesIn, hash, MARK, KEEP };
