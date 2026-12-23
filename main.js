const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { createHash, randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { spawn } = require('child_process');
const { autoUpdater } = require('electron-updater');

// Running from source (Whale v2): keep data apart from the installed app, which stays untouched.
// Its transcripts are still listed, read-only; edits to them are saved on this side.
const development = !app.isPackaged;
const installedData = path.join(app.getPath('appData'), 'whale-local-transcriber');
if (process.env.WHALE_USERDATA) app.setPath('userData', path.resolve(process.env.WHALE_USERDATA));
else if (development) app.setPath('userData', path.join(app.getPath('appData'), 'whale-local-v2'));
const olderRoots = development && process.env.WHALE_OLD !== '0' ? [path.join(installedData, 'transcripts')] : [];

// Give Chromium its own writable session/cache folder, and avoid multiple app
// instances competing for the same persistent cache files on Windows.
const sessionRoot = development || process.env.WHALE_USERDATA ? path.join(app.getPath('userData'), 'SessionData')
  : path.join(process.env.LOCALAPPDATA || app.getPath('userData'), 'WhaleLocal', 'SessionData');
try {
  fs.mkdirSync(sessionRoot, { recursive: true });
  app.setPath('sessionData', sessionRoot);
  app.setPath('cache', path.join(sessionRoot, 'Cache'));
  app.commandLine.appendSwitch('disk-cache-dir', path.join(sessionRoot, 'Cache'));
} catch (error) {
  console.warn('Could not configure the optional Chromium cache directory:', error.message);
}

// Set WHALE_SOFTWARE_UI=1 if a graphics driver misbehaves.
if (process.env.WHALE_SOFTWARE_UI === '1') app.disableHardwareAcceleration();

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

let win;
let activeTranscriptions = 0;
let updateDownloaded = false;
let updateRestartScheduled = false;
let updateCheckInFlight = null;
let updateCheckIsManual = false;

function sendUpdateStatus(state, extra = {}) {
  if (win && !win.isDestroyed()) win.webContents.send('app-update-status', { state, ...extra });
}

function restartToInstallUpdateWhenIdle() {
  if (!updateDownloaded || activeTranscriptions > 0 || updateRestartScheduled) return;
  updateRestartScheduled = true;
  sendUpdateStatus('installing');
  setTimeout(() => {
    if (activeTranscriptions > 0) {
      updateRestartScheduled = false;
      return;
    }
    autoUpdater.quitAndInstall(false, true);
  }, 2500);
}

function requestUpdateCheck(manual = false) {
  if (!app.isPackaged) {
    if (manual) sendUpdateStatus('error', { manual: true });
    return Promise.resolve(null);
  }
  if (manual) {
    updateCheckIsManual = true;
    sendUpdateStatus('checking');
  }
  if (updateCheckInFlight) return updateCheckInFlight;
  updateCheckInFlight = autoUpdater.checkForUpdates()
    .catch(error => {
      console.warn('Automatic update check failed:', error.message);
      if (updateCheckIsManual) sendUpdateStatus('error', { manual: true });
      return null;
    })
    .finally(() => {
      updateCheckInFlight = null;
      updateCheckIsManual = false;
    });
  return updateCheckInFlight;
}

function startAutomaticUpdates() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.on('update-available', info => sendUpdateStatus('available', { version: info.version }));
  autoUpdater.on('update-not-available', () => {
    if (updateCheckIsManual) sendUpdateStatus('up-to-date', { version: app.getVersion() });
  });
  autoUpdater.on('download-progress', progress => sendUpdateStatus('downloading', { percent: Math.round(progress.percent) }));
  autoUpdater.on('update-downloaded', info => {
    updateDownloaded = true;
    sendUpdateStatus('downloaded', { version: info.version });
    restartToInstallUpdateWhenIdle();
  });
  autoUpdater.on('error', error => {
    console.warn('Automatic update check failed:', error.message);
    if (updateCheckIsManual) sendUpdateStatus('error', { manual: true });
  });

  // Start background checks after the UI is ready. Settings can also request
  // a check without overlapping an automatic check already in progress.
  setTimeout(() => requestUpdateCheck(false), 12000);
  setInterval(() => requestUpdateCheck(false), 4 * 60 * 60 * 1000);
}

ipcMain.handle('check-for-updates', () => requestUpdateCheck(true));
function createWindow() {
  win = new BrowserWindow({
    width: 1240, height: 820, minWidth: 720, minHeight: 520, show: false,
    backgroundColor: '#0f1420', title: 'Whale — Local Transcriber',
    ...(process.platform === 'win32' ? { titleBarStyle: 'hidden', titleBarOverlay: {
      color: '#0f1420', symbolColor: '#e8ecf6', height: 46
    } } : {}),
    icon: path.join(__dirname, 'assets', 'app-icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  win.once('ready-to-show', () => { if (process.env.WHALE_HIDDEN !== '1') win.show(); });
  win.removeMenu();
  win.on('close', event => {
    if (!activeTranscriptions) return;
    event.preventDefault();
    win.webContents.send('close-blocked');
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.loadFile('index.html');
}
if (hasSingleInstanceLock) {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(() => {
    createWindow();
    startAutomaticUpdates();
    beginSetup();
  });
}
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

ipcMain.handle('pick-audio', async () => {
  const result = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Audio and video', extensions: [...mediaExtensions] }] });
  return result.canceled ? [] : result.filePaths.map(p => ({ path: p, name: path.basename(p) }));
});
const mediaExtensions = new Set(['mp3','wav','m4a','aac','flac','ogg','opus','wma','aif','aiff','mp4','mov','mkv','webm','avi','mxf','m4v','mts']);
const modes = new Set(['cheetah', 'dolphin', 'whale']);

const colour = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
ipcMain.handle('set-window-theme', (_, { background, text }) => {
  if (!colour(background) || !colour(text) || !win || win.isDestroyed()) return;
  win.setBackgroundColor(background);
  if (process.platform === 'win32') win.setTitleBarOverlay({ color: background, symbolColor: text, height: 46 });
});

// ---- Engine -------------------------------------------------------------------------------------
let current = null;     // { child, cancelled }

function runEngine(args, onMessage = () => {}) {
  const engine = app.isPackaged
    ? path.join(process.resourcesPath, 'engine', 'whale-engine.exe')
    : path.join(__dirname, 'engine', '.venv', 'Scripts', 'python.exe');
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' };
  const localModels = path.join(__dirname, 'models', 'hf');
  if (development && fs.existsSync(localModels)) env.HF_HOME = localModels;
  const root = app.getPath('userData');
  fs.mkdirSync(root, { recursive: true });
  const child = spawn(engine, [...(app.isPackaged ? [] : [path.join(__dirname, 'engine', 'transcribe.py')]), ...args],
    { windowsHide: true, cwd: root, env });
  const run = { child, cancelled: false };
  run.finished = new Promise((resolve, reject) => {
    let pending = '', stderr = '', result;
    function consume(line) {
      if (!line.trim()) return;
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (message?.stage === 'done') result = message;
      else if (message?.stage) onMessage(message);
    }
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', data => {
      const lines = (pending + data).split('\n');
      pending = lines.pop();
      for (const line of lines) consume(line);
    });
    child.stderr.on('data', data => { stderr = (stderr + data).slice(-4096); });
    child.once('error', reject);
    child.once('close', code => {
      consume(pending);
      if (run.cancelled) return reject(Object.assign(new Error('Cancelled.'), { cancelled: true }));
      if (code !== 0) return reject(new Error(stderr.trim().split('\n').at(-1) || 'Transcription failed.'));
      resolve(result);
    });
  });
  return run;
}

// ---- First-run downloads ------------------------------------------------------------------------
// The installer has everything except the models. They download here while the app is already usable:
// a transcription only waits for the one speech model it needs, and works without the second model.
const needs = { whale: 'large-v3', dolphin: 'large-v3', cheetah: 'large-v3-turbo' };
const setup = { parts: null, card: true, queue: [], run: null, state: 'checking', error: '', progress: null };
const waiting = new Set();      // transcriptions that wait for a download

function sendSetup() {
  const { parts, card, queue, state, error, progress } = setup;
  if (win && !win.isDestroyed()) win.webContents.send('setup-status', { parts, card, queue, state, error, progress });
  for (const check of [...waiting]) check();
}

async function readSetup() {
  const { parts, card } = await runEngine(['--setup-status']).finished;
  Object.assign(setup, { parts, card });
}

function startSetup(first) {
  const wanted = [first, 'large-v3', setup.card && 'second'].filter(part => part && !setup.parts?.[part]?.ready);
  const queue = [...new Set([...wanted, ...setup.queue.filter(part => !setup.parts?.[part]?.ready)])];
  if (setup.run) {
    if (queue[0] === setup.queue[0]) return sendSetup();
    pauseSetup();                                   // what a waiting transcription needs goes first; the rest resumes later
  }
  Object.assign(setup, { queue, error: '', progress: null, state: queue.length ? 'downloading' : 'ready' });
  if (!queue.length) return sendSetup();
  const run = setup.run = runEngine(['--setup', ...queue], message => {
    if (message.stage !== 'setup' || setup.run !== run) return;
    if (message.ready) { setup.parts[message.part] = { ready: true, size: 0 }; setup.queue = setup.queue.filter(part => part !== message.part); setup.progress = null; }
    else setup.progress = message;
    sendSetup();
  });
  run.finished.then(() => { if (setup.run === run) Object.assign(setup, { run: null, state: 'ready', progress: null }); })
    .catch(error => { if (setup.run === run) Object.assign(setup, { run: null, state: 'failed', error: error.message }); })
    .finally(sendSetup);
  sendSetup();
}

function pauseSetup() {
  const run = setup.run;
  if (!run) return;
  setup.run = null; run.cancelled = true; run.child.kill();
  Object.assign(setup, { state: 'paused', progress: null });
}

async function beginSetup() {
  try { await readSetup(); } catch (error) {
    Object.assign(setup, { state: 'failed', error: error.message });
    return sendSetup();
  }
  startSetup();
}

ipcMain.handle('setup', async (_, action) => {
  if (action === 'pause') { pauseSetup(); sendSetup(); }
  else if (action === 'start') await (setup.parts ? startSetup() : beginSetup());
  const { parts, card, queue, state, error, progress } = setup;
  return { parts, card, queue, state, error, progress };
});
app.on('before-quit', pauseSetup);

// Resolves when the speech model for this mode is on the PC. run.stop makes Cancel work while waiting.
function speechModel(mode, run, report) {
  const part = needs[mode];
  if (setup.parts?.[part]?.ready) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let requested = false;
    const finish = (settle, value) => { waiting.delete(check); settle(value); };
    const check = () => {
      if (setup.parts?.[part]?.ready) return finish(resolve);
      if (setup.parts && !requested) { requested = true; return startSetup(part); }
      if (setup.state === 'failed') return finish(reject, new Error(setup.error));
      if (setup.state === 'paused') return report({ stage: 'step', step: 'prepare', message: 'Waiting: the speech model download is paused' });
      const p = setup.progress?.part === part ? setup.progress : null;
      report({ stage: 'step', step: 'prepare', message: `Waiting for the speech model to download${p ? ` (${Math.floor(p.done / p.total * 100)}%)` : ''}` });
    };
    run.stop = () => finish(reject, Object.assign(new Error('Cancelled.'), { cancelled: true }));
    waiting.add(check); check();
  });
}

function stopRun(run) {
  if (!run || run.cancelled) return;
  run.cancelled = true;
  if (run.stop) return run.stop();
  // The engine starts one helper per model; stop the whole tree so the graphics card is freed.
  if (process.platform === 'win32') spawn('taskkill', ['/PID', String(run.child.pid), '/T', '/F'], { windowsHide: true });
  else run.child.kill('SIGKILL');
}

ipcMain.handle('cancel-job', () => { stopRun(current); });

ipcMain.handle('transcribe', async (event, { jobId, file, mode, people = 'one', language, speakers, speakerCount = -1, names = '' }) => {
  if (current) throw new Error('A recording is already being transcribed.');
  if ((speakerCount !== -1 && (!Number.isInteger(speakerCount) || speakerCount < 2 || speakerCount > 10)) ||
      !Number.isSafeInteger(jobId) || !modes.has(mode) || !['one', 'several'].includes(people) || !/^(auto|[a-z]{2,3})$/.test(language) ||
      typeof names !== 'string' || names.length > 4000 || typeof file !== 'string' || !path.isAbsolute(file)) {
    throw new Error('Invalid transcription request.');
  }
  const stat = await fs.promises.stat(file).catch(() => null);
  if (!stat?.isFile()) throw new Error('This recording is no longer there.');
  if (!mediaExtensions.has(path.extname(file).slice(1).toLowerCase())) throw new Error('Choose a supported audio or video file.');
  const id = randomUUID(), directory = transcriptDirectory(id);
  const args = ['--file', file, '--mode', mode, '--people', people, '--language', language, '--outdir', directory, '--player'];
  if (names.trim()) args.push('--names', names.trim());
  if (speakers) args.push('--speakers', '--speaker-cache', path.join(app.getPath('userData'), 'speaker-models'), '--speaker-count', String(speakerCount));
  activeTranscriptions++;
  try {
    const report = message => { if (!event.sender.isDestroyed()) event.sender.send('job-event', { ...message, jobId }); };
    current = { cancelled: false };
    await speechModel(mode, current, report);
    current = runEngine(args, report);
    const result = await current.finished;
    if (!Array.isArray(result?.chunks) || typeof result.text !== 'string') throw new Error('The engine did not return a valid transcript.');
    Object.assign(result, { id, created: Date.now(), source: file, sourceFolder: path.basename(path.dirname(file)), names });
    const summary = { id, name: path.basename(file), created: result.created, sourceFolder: result.sourceFolder, duration: result.duration,
      language: result.language, mode, people };
    await fs.promises.mkdir(directory, { recursive: true });
    await fs.promises.writeFile(path.join(directory, 'result.json'), JSON.stringify(result), { flag: 'wx' });
    await fs.promises.writeFile(path.join(directory, 'summary.json'), JSON.stringify(summary), { flag: 'wx' });
    return summary;
  } catch (error) {
    // Only this run's own new folder, which holds no finished transcript.
    await fs.promises.rm(directory, { recursive: true, force: true }).catch(() => {});
    if (error.cancelled) return { cancelled: true };
    throw error;
  } finally {
    current = null; activeTranscriptions--;
    restartToInstallUpdateWhenIdle();
  }
});

// ---- Names lists --------------------------------------------------------------------------------
const namesFile = () => path.join(app.getPath('userData'), 'names.json');
ipcMain.handle('get-names', async () => {
  try {
    const lists = JSON.parse(await fs.promises.readFile(namesFile(), 'utf8'));
    return Array.isArray(lists) ? lists : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
});
ipcMain.handle('save-names', async (_, lists) => {
  if (!Array.isArray(lists) || lists.length > 500 || lists.some(list => typeof list?.id !== 'string' || typeof list.name !== 'string' ||
      list.name.length > 80 || !Array.isArray(list.terms) || list.terms.length > 300 || list.terms.some(t => typeof t !== 'string' || t.length > 80))) {
    throw new Error('Invalid names list.');
  }
  await writeAtomically(namesFile(), JSON.stringify(lists.map(({ id, name, terms }) => ({ id, name, terms })), null, 1));
});

// ---- Export -------------------------------------------------------------------------------------
const exportTypes = { txt: 'Transcript', srt: 'Subtitles', json: 'Word timings' };
ipcMain.handle('export-files', async (_, { name, files }) => {
  if (typeof name !== 'string' || !Array.isArray(files) || !files.length ||
      files.some(file => !Object.hasOwn(exportTypes, file?.type) || typeof file.content !== 'string')) throw new Error('Choose an export format.');
  let base = path.parse(path.basename(name)).name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .slice(0, 100).replace(/[. ]+$/, '') || 'Transcript';
  if (/^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(base)) base = '_' + base;
  if (files.length === 1) {
    const { type, content } = files[0];
    const save = await dialog.showSaveDialog(win, { defaultPath: `${base}.${type}`, filters: [{ name: exportTypes[type], extensions: [type] }] });
    if (save.canceled) return null;
    await writeAtomically(save.filePath, content);
    return save.filePath;
  }
  const folder = await dialog.showOpenDialog(win, { title: 'Choose where to save the files', properties: ['openDirectory', 'createDirectory'] });
  if (folder.canceled) return null;
  const free = async n => {                    // never overwrite an earlier export
    const stem = path.join(folder.filePaths[0], n ? `${base} (${n})` : base);
    for (const file of files) if (await fs.promises.stat(`${stem}.${file.type}`).catch(() => null)) return free(n + 1);
    return stem;
  };
  const stem = await free(0);
  for (const file of files) await fs.promises.writeFile(`${stem}.${file.type}`, file.content, { flag: 'wx' });
  return stem;
});

function transcriptDirectory(id) {
  if (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) {
    throw new Error('Invalid transcript ID.');
  }
  return path.join(app.getPath('userData'), 'transcripts', id);
}

const ownRoot = () => path.join(app.getPath('userData'), 'transcripts');

// The folder that holds the original result: ours, or the installed app's (read-only).
async function sourceDirectory(id) {
  const own = transcriptDirectory(id);
  for (const directory of [own, ...olderRoots.map(root => path.join(root, id))]) {
    if (await fs.promises.stat(path.join(directory, 'result.json')).catch(() => null)) return directory;
  }
  return own;
}

ipcMain.handle('list-transcripts', async () => {
  const results = new Map(), legacy = new Map();
  for (const root of [ownRoot(), ...olderRoots]) {
    let entries;
    try {
      entries = await fs.promises.readdir(root, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    for (const entry of entries) {
      const extension = path.extname(entry.name).toLowerCase();
      if (entry.isFile() && ['.txt', '.srt'].includes(extension)) {
        const base = path.parse(entry.name).name;
        if (!legacy.has(base)) legacy.set(base, {});
        legacy.get(base)[extension] ??= path.join(root, entry.name);
        continue;
      }
      if (!entry.isDirectory() || results.has(entry.name)) continue;
      try {
        const summary = JSON.parse(await fs.promises.readFile(path.join(root, entry.name, 'summary.json'), 'utf8'));
        if (summary.id === entry.name && typeof summary.name === 'string') {
          const edited = await fs.promises.stat(path.join(ownRoot(), entry.name, 'edits.json')).catch(() => null);
          results.set(entry.name, { ...summary, edited: Boolean(edited) });
        }
      } catch (error) {
        if (error.code !== 'ENOENT') console.warn('Could not load transcript summary:', error.message);
      }
    }
  }
  for (const [base, sources] of legacy) {
    try {
      const id = createHash('sha256').update('legacy:' + base).digest('hex').slice(0, 32)
        .replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
      if (results.has(id)) continue;
      const imported = await importLegacyTranscript(id, base, sources);
      if (imported) results.set(id, imported);
    } catch (error) {
      console.warn('Could not import an earlier transcript:', error.message);
    }
  }
  return [...results.values()].sort((a, b) => b.created - a.created);
});

async function importLegacyTranscript(id, name, sources) {
  const subtitleFile = sources['.srt'];
  const textFile = sources['.txt'];
  const txt = textFile ? (await fs.promises.readFile(textFile, 'utf8')).trim() : '';
  const srt = subtitleFile ? await fs.promises.readFile(subtitleFile, 'utf8') : '';
  const timing = /^(\d+:\d{2}:\d{2}[,.]\d{3})\s+-->\s+(\d+:\d{2}:\d{2}[,.]\d{3})$/;
  const seconds = stamp => stamp.replace(',', '.').split(':').reduce((total, part) => total * 60 + Number(part), 0);
  const chunks = [];
  for (const block of srt.split(/\r?\n(?:[ \t]*\r?\n)+/)) {
    const lines = block.trim().split(/\r?\n/);
    const timestampIndex = lines.findIndex(line => timing.test(line));
    if (timestampIndex < 0) continue;
    const [, start, end] = timing.exec(lines[timestampIndex]);
    const text = lines.slice(timestampIndex + 1).join('\n').trim();
    if (text) chunks.push({ start: seconds(start), end: seconds(end), text });
  }
  const text = txt || chunks.map(chunk => chunk.text).join('\n');
  if (!text) return null;
  const stat = await fs.promises.stat(textFile || subtitleFile);
  const summary = { id, name, created: stat.mtimeMs };
  const result = { id, text, chunks, duration: chunks.at(-1)?.end };
  const directory = transcriptDirectory(id);
  await fs.promises.mkdir(directory, { recursive: true });
  await fs.promises.writeFile(path.join(directory, 'result.json'), JSON.stringify(result));
  await fs.promises.writeFile(path.join(directory, 'summary.json'), JSON.stringify(summary));
  return summary;
}

const readJson = async file => JSON.parse(await fs.promises.readFile(file, 'utf8'));
const optional = promise => promise.catch(error => { if (error.code === 'ENOENT') return null; throw error; });

ipcMain.handle('read-transcript', async (_, id) => {
  const source = await sourceDirectory(id), own = transcriptDirectory(id);
  const result = await readJson(path.join(source, 'result.json'));
  try {
    const labels = await optional(readJson(path.join(source, 'labels.json')));
    if (Array.isArray(labels?.speakers) && labels.speakers.length === result.chunks.length) {
      const names = new Map(Array.isArray(labels.names) ? labels.names : []);
      result.chunks.forEach((chunk, i) => { chunk.speaker = names.get(labels.speakers[i]) || labels.speakers[i]; });
    }
  } catch { result.warning = [result.warning, 'Saved speaker labels could not be loaded.'].filter(Boolean).join(' '); }
  let edits = null;
  try { edits = await optional(readJson(path.join(own, 'edits.json'))); }
  catch { result.warning = [result.warning, 'Your saved edits could not be read, so this is the original version.'].filter(Boolean).join(' '); }
  return { ...result, id, edits, player: await playerFor(id, source) };
});

async function playerFor(id, source) {
  for (const directory of new Set([transcriptDirectory(id), source])) {
    const audio = path.join(directory, 'audio.webm');
    if (!await fs.promises.stat(audio).catch(() => null)) continue;
    return { url: pathToFileURL(audio).href, waveform: await readJson(path.join(directory, 'waveform.json')).catch(() => null) };
  }
  return null;
}

// Older transcripts have no playback file: make one from the recording the user points to.
ipcMain.handle('link-recording', async (_, id) => {
  const source = await sourceDirectory(id), directory = transcriptDirectory(id);
  const pick = await dialog.showOpenDialog(win, { title: 'Find the recording for this transcript', properties: ['openFile'],
    filters: [{ name: 'Audio and video', extensions: [...mediaExtensions] }] });
  if (pick.canceled) return null;
  await fs.promises.mkdir(directory, { recursive: true });
  await runEngine(['--file', pick.filePaths[0], '--outdir', directory, '--player-only']).finished;
  return playerFor(id, source);
});

ipcMain.handle('save-edits', async (_, { id, lines }) => {
  const time = n => typeof n === 'number' && Number.isFinite(n);
  if (!Array.isArray(lines) || lines.length > 100000 || lines.some(line => !time(line?.start) || !time(line.end) ||
      !(line.speaker === null || (typeof line.speaker === 'string' && line.speaker.length <= 80)) || !Array.isArray(line.words) ||
      line.words.some(w => typeof w?.t !== 'string' || !time(w.s) || !time(w.e)))) throw new Error('Invalid edits.');
  const directory = transcriptDirectory(id);
  await fs.promises.mkdir(directory, { recursive: true });
  await writeAtomically(path.join(directory, 'edits.json'), JSON.stringify({ version: 2, saved: Date.now(), lines }));
});

// Going back to the original keeps the edited version next to it.
ipcMain.handle('restore-original', async (_, id) => {
  const directory = transcriptDirectory(id);
  await fs.promises.rename(path.join(directory, 'edits.json'), path.join(directory, `edits-${Date.now()}.json`))
    .catch(error => { if (error.code !== 'ENOENT') throw error; });
});

async function writeAtomically(destination, contents) {
  const temporary = path.join(path.dirname(destination), randomUUID() + '.tmp');
  try {
    await fs.promises.writeFile(temporary, contents, { encoding: 'utf8', flag: 'wx' });
    await fs.promises.rename(temporary, destination);
  } finally {
    await fs.promises.rm(temporary, { force: true }).catch(() => {});
  }
}
