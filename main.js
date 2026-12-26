const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { createHash, randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { spawn } = require('child_process');
const mac = process.platform === 'darwin' ? require('./mac/app.js') : null;       // everything only a Mac needs
const { autoUpdater } = mac ? {} : require('electron-updater');
const Model = require('./ui/model.js');
const claude = require('./claude/access.js');
const Cuts = require('./claude/cuts.js');
const Storage = require('./storage.js');
const Folders = require('./folders.js');
const connect = require('./claude/connect.js');

// Running from source (Whale v2): keep data apart from the installed app, which stays untouched.
// Its transcripts are still listed, read-only; edits to them are saved on this side.
const development = !app.isPackaged;
const installedData = path.join(app.getPath('appData'), 'whale-local-transcriber');
if (process.env.WHALE_USERDATA) app.setPath('userData', path.resolve(process.env.WHALE_USERDATA));
else if (development) app.setPath('userData', path.join(app.getPath('appData'), 'whale-local-v2'));
else if (mac) app.setPath('userData', mac.folders.data);
const olderRoots = development && process.env.WHALE_OLD !== '0' ? [path.join(installedData, 'transcripts')] : [];

// Give Chromium its own writable session/cache folder, and avoid multiple app
// instances competing for the same persistent cache files on Windows.
const sessionRoot = development || process.env.WHALE_USERDATA ? path.join(app.getPath('userData'), 'SessionData')
  : mac ? mac.folders.cache : path.join(process.env.LOCALAPPDATA || app.getPath('userData'), 'WhaleLocal', 'SessionData');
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

// Transcripts, edits, names lists and settings: a permanent folder, apart from anything a cleanup tool may empty.
const oldData = app.getPath('userData');
const wantedData = process.env.WHALE_DATA ? path.resolve(process.env.WHALE_DATA)
  : development || process.env.WHALE_USERDATA || mac ? oldData : path.join(app.getPath('appData'), 'Whale Local');      // the name until 0.3.0; it stays, so nobody's transcripts move
const backupFolder = process.env.WHALE_DATA || process.env.WHALE_USERDATA ? wantedData + ' backups'
  : mac && !development ? mac.folders.backups
  : path.join(process.env.LOCALAPPDATA || oldData, development ? 'WhaleLocal-dev' : 'WhaleLocal', 'Backups');
const storage = { root: oldData, moved: 0, problem: '' };
const inData = (...parts) => path.join(storage.root, ...parts);
async function openStorage() {
  Object.assign(storage, await Storage.open(oldData, wantedData));
  if (storage.problem) console.warn('The data stays in the old folder:', storage.problem);
}
const backUp = () => Storage.backUp(storage.root, backupFolder).catch(error => console.warn('No backup was made:', error.message));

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

// Mac: only a message with a link, because an app that Apple has not signed cannot replace itself.
async function checkForMacVersion(manual) {
  if (manual) sendUpdateStatus('checking');
  try {
    const found = await mac.lookForUpdate();
    if (found) sendUpdateStatus('link', found); else if (manual) sendUpdateStatus('up-to-date', { version: app.getVersion() });
  } catch (error) {
    console.warn('The update check failed:', error.message);
    if (manual) sendUpdateStatus('error', { manual: true });
  }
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
  if (mac) return checkForMacVersion(manual);
  if (updateCheckInFlight) return updateCheckInFlight;
  updateCheckInFlight = autoUpdater.checkForUpdates()
    .catch(error => {
      console.warn('Automatic update check failed:', error.message); noteError('Updates', error);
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
  if (mac) { setTimeout(() => requestUpdateCheck(false), 12000); setInterval(() => requestUpdateCheck(false), 24 * 60 * 60 * 1000); return; }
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

// ---- Report a bug: see report.js. Errors are kept as safe lines only; nothing is sent by the app itself. ----------------
const Report = require('./report');
let recentErrors;
const errorsKept = () => recentErrors ??= new Report.Recent({ file: path.join(app.getPath('userData'), 'recent-errors.json'), root: __dirname });
const noteError = (where, error, more) => errorsKept().note(where, error, more);
const areas = { transcribe: 'Transcribing', setup: 'Models', 'read-transcript': 'Opening a transcript', 'save-edits': 'Saving edits', 'export-files': 'Export', 'measure-times': 'Word times', 'link-recording': 'Playback file', folders: 'Folders', 'save-names': 'Names lists', 'claude-connect': 'Claude connection', 'claude-access': 'Claude', 'save-settings': 'Settings', storage: 'Data folder' };
const plainHandle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, run) => plainHandle(channel, async (event, value) => {
  try { return await run(event, value); }
  catch (error) { if (!error?.forClaude && !error?.cancelled) noteError(areas[channel] || (channel.startsWith('trim') ? 'Trim' : 'Foxribe'), error, channel === 'transcribe' && modes.has(value?.mode) ? value.mode : ''); throw error; }
});
ipcMain.on('note-error', (_, error) => noteError('Window', String(error).slice(0, 4000)));
app.on('render-process-gone', (_, contents, { reason, exitCode }) => { if (reason !== 'clean-exit') noteError('Window stopped', `0x${(exitCode >>> 0).toString(16).padStart(8, '0')}`); });
const modeNames = { whale: 'Best', dolphin: 'Balanced', cheetah: 'Fast' };
async function reportDetails({ mode, people } = {}) {
  const os = require('os'), gpu = await app.getGPUInfo('complete').catch(() => null), build = os.release().split('.').at(-1), memory = Math.round(os.totalmem() / 2 ** 30);
  const system = mac ? `macOS ${process.getSystemVersion()}, ${process.arch}` : `Windows ${Number(build) >= 22000 ? 11 : 10} (${build}), ${process.arch}`;
  const card = Report.cardName(gpu?.auxAttributes?.glRenderer) + (setup.card && setup.memory ? `, ${Math.round(setup.memory / 2 ** 30)} GB` : setup.card ? '' : ', not used');
  return Report.details({ version: app.getVersion(), system: `${system}, ${memory} GB of memory`, card, mode: `${modeNames[mode] || 'not known'}, ${people === 'several' ? 'several people' : 'one voice'}`, errors: errorsKept().list() });
}
// The window shows the result and asks to open it. The address is made here again, so the window cannot open anything else.
plainHandle('report', async (_, { action, what, steps, part, mode, people } = {}) => {
  if (action === 'security') return shell.openExternal(`${Report.PLACE}/security/advisories/new`);
  if (action === 'web') return shell.openExternal('https://motionsamm-lgtm.github.io/foxribe/');
  const [list, names] = await Promise.all([listTranscripts().catch(() => []), readNames().catch(() => [])]);
  const made = Report.make({ what: String(what || '').slice(0, 20000), steps: String(steps || '').slice(0, 20000), part, details: await reportDetails({ mode, people }), secrets: { recordings: list.map(x => x.name), names: names.flatMap(l => [l.name, ...l.terms]).filter(Boolean) } });
  if (action === 'open') { if (made.problem) throw new Error(made.problem); await shell.openExternal(made.url); }
  return { title: made.title, text: made.text, problem: made.problem };
});

ipcMain.handle('check-for-updates', () => requestUpdateCheck(true));
ipcMain.handle('open-update', (_, url) => { if (mac && /^https:\/\/github\.com\/motionsamm-lgtm\/foxribe\/releases\/tag\/v\d+\.\d+\.\d+$/.test(url)) return shell.openExternal(url); });
let quitting = false;       // Mac: closing the window only hides it, Quit really stops the app
function createWindow() {
  win = new BrowserWindow({
    width: 1240, height: 820, minWidth: 720, minHeight: 520, show: false,
    backgroundColor: '#0f1420', title: 'Foxribe',
    ...(process.platform === 'win32' ? { titleBarStyle: 'hidden', titleBarOverlay: {
      color: '#0f1420', symbolColor: '#e8ecf6', height: 46
    } } : mac ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 16 } } : {}),
    ...(mac ? {} : { icon: path.join(__dirname, 'assets', 'app-icon.ico') }),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  win.once('ready-to-show', () => { if (process.env.WHALE_HIDDEN !== '1') win.show(); });
  if (mac) mac.buildMenu(action => { win.show(); win.webContents.send('menu', action); }); else win.removeMenu();
  win.on('close', event => {
    if (mac && !quitting) { event.preventDefault(); if (win.isFullScreen()) { win.once('leave-full-screen', () => win.hide()); win.setFullScreen(false); } else win.hide(); return; }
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
    if (mac) win.show();
    win.focus();
  });
  app.whenReady().then(async () => {
    if (mac) mac.logStart();
    await openStorage();
    createWindow();
    setTimeout(backUp, 8000); setInterval(backUp, 6 * 3600e3);
    startAutomaticUpdates();
    beginSetup();
    startClaudeAccess().catch(error => console.warn('Claude access did not start:', error.message));
  });
}
app.on('activate', () => { if (win && !win.isDestroyed()) win.show(); });       // Mac: a click on the Dock icon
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

function runEngine(args, onMessage = () => {}) {
  const engine = app.isPackaged
    ? path.join(process.resourcesPath, 'engine', mac ? 'whale-engine' : 'whale-engine.exe')
    : path.join(__dirname, 'engine', '.venv', ...(mac ? ['bin', 'python'] : ['Scripts', 'python.exe']));
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' };
  const localModels = path.join(__dirname, 'models', 'hf');
  if (development && fs.existsSync(localModels)) env.HF_HOME = localModels;
  const root = app.getPath('userData');
  fs.mkdirSync(root, { recursive: true });
  const child = spawn(engine, [...(app.isPackaged ? [] : [path.join(__dirname, 'engine', 'transcribe.py')]), ...args],
    { windowsHide: true, cwd: root, env, detached: Boolean(mac) });       // Mac: a group of its own, so that stopping it stops its helpers too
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
      if (code !== 0) return reject(Object.assign(new Error(stderr.trim().split('\n').at(-1) || 'Transcription failed.'), { trace: stderr, ...(code > 255 ? { code: '0x' + code.toString(16).toUpperCase().padStart(8, '0') } : {}) }));
      resolve(result);
    });
  });
  if (mac) mac.watchEngine(run, args);
  return run;
}

// ---- First-run downloads ------------------------------------------------------------------------
// The installer has everything except the models. They download here while the app is already usable:
// a transcription only waits for the one speech model it needs, and works without the second model.
// Exports go where they always went on this PC; a new PC gets the new name.
const documentsFolder = () => { const old = path.join(app.getPath('documents'), 'Whale Local'); return fs.existsSync(old) ? old : path.join(app.getPath('documents'), 'Foxribe'); };
const needs = { whale: 'large-v3', dolphin: 'large-v3', cheetah: 'large-v3-turbo' };
const setup = { parts: null, card: true, memory: 0, free: 0, drive: '', queue: [], run: null, state: 'checking', error: '', progress: null };
const setupStatus = () => { const { parts, card, memory, free, drive, queue, state, error, progress } = setup; return { parts, card, memory, free, drive, queue, state, error, progress }; };
const waiting = new Set();      // transcriptions that wait for a download

let setupError = '';
function sendSetup() {
  if (setup.state === 'failed' && setup.error !== setupError) noteError('Models', setup.error); setupError = setup.state === 'failed' ? setup.error : '';
  if (win && !win.isDestroyed()) win.webContents.send('setup-status', setupStatus());
  for (const check of [...waiting]) check();
}

async function readSetup() {
  const { parts, card, memory, free, drive } = await runEngine(['--setup-status']).finished;
  Object.assign(setup, { parts, card, memory, free, drive });
}
// Without an NVIDIA card of at least 6 GB the second model cannot run, so its 7 GB are not downloaded.
const usesSecond = () => mac ? setup.memory >= 15e9 : setup.card && !(setup.memory && setup.memory < 5.5e9);
const partsToGet = first => [first, 'large-v3', usesSecond() && 'second'].filter(part => part && !setup.parts?.[part]?.ready);

function startSetup(first) {
  const wanted = partsToGet(first);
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
  setup.run = null; run.cancelled = true; if (mac) killGroup(run.child); else run.child.kill();
  Object.assign(setup, { state: 'paused', progress: null });
}

async function beginSetup() {
  try { await readSetup(); } catch (error) {
    Object.assign(setup, { state: 'failed', error: error.message });
    return sendSetup();
  }
  // A new PC: say how much it is first. A download that was started before goes on by itself.
  const queue = partsToGet();
  if (queue.length === 0 || queue.some(part => setup.parts[part].held > 0) || (await readJson(inData('setup.json')).catch(() => null))?.asked) return startSetup();
  Object.assign(setup, { queue, state: 'ask' }); sendSetup();
}

ipcMain.handle('setup', async (_, action) => {
  if (action === 'pause') { pauseSetup(); sendSetup(); }
  else if (action === 'start') {
    if (setup.state === 'ask') await writeAtomically(inData('setup.json'), JSON.stringify({ asked: Date.now() })).catch(() => {});
    await (setup.parts ? startSetup() : beginSetup());
  }
  return setupStatus();
});
app.on('before-quit', event => {
  if (mac && activeTranscriptions) { event.preventDefault(); win.show(); win.webContents.send('close-blocked'); return; }
  quitting = true; pauseSetup();
});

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

const killGroup = child => { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } };
function stopRun(run) {
  if (!run || run.cancelled) return;
  run.cancelled = true;
  if (run.stop) return run.stop();
  if (run.engine) return stopRun(run.engine);
  if (!run.child) return;
  // The engine starts one helper per model; stop the whole tree so the graphics card is freed.
  if (process.platform === 'win32') spawn('taskkill', ['/PID', String(run.child.pid), '/T', '/F'], { windowsHide: true });
  else killGroup(run.child);
}

// One recording at a time, also when Claude asked for the other one: they share the graphics card.
let turn = Promise.resolve();
async function inTurn(run, report, work) {
  const before = turn; let leave, mine = false;
  turn = before.then(() => new Promise(resolve => { leave = resolve; if (run.left) resolve(); }));
  activeTranscriptions++;
  try {
    before.then(() => { mine = true; }); await null;
    if (!mine) report({ stage: 'step', step: 'prepare', message: 'Waiting for another recording' });
    await Promise.race([before, new Promise((_, reject) => { run.stop = () => reject(Object.assign(new Error('Cancelled.'), { cancelled: true })); })]);
    run.stop = null;
    if (run.cancelled) throw Object.assign(new Error('Cancelled.'), { cancelled: true });
    return await work();
  } finally {
    run.left = true; leave?.(); activeTranscriptions--;
    restartToInstallUpdateWhenIdle();
  }
}

let current = null;     // the recording the window is working on
ipcMain.handle('cancel-job', () => { if (current) stopRun(current); else claudeSource.stopTrims(); });

ipcMain.handle('transcribe', async (event, { jobId, file, mode, people = 'one', language, speakers, speakerCount = -1, names = '', folder = 'unsorted', by }) => {
  if (current) throw new Error('A recording is already being transcribed.');
  if ((speakerCount !== -1 && (!Number.isInteger(speakerCount) || speakerCount < 2 || speakerCount > 10)) ||
      !Number.isSafeInteger(jobId) || !modes.has(mode) || !['one', 'several'].includes(people) || !/^(auto|[a-z]{2,3})$/.test(language) ||
      typeof names !== 'string' || names.length > 4000 || typeof folder !== 'string' || ![undefined, 'claude'].includes(by) || typeof file !== 'string' || !path.isAbsolute(file)) {
    throw new Error('Invalid transcription request.');
  }
  const stat = await fs.promises.stat(file).catch(() => null);
  if (!stat?.isFile()) throw new Error('This recording is no longer there.');
  if (!mediaExtensions.has(path.extname(file).slice(1).toLowerCase())) throw new Error('Choose a supported audio or video file.');
  const id = randomUUID(), directory = transcriptDirectory(id);
  const args = ['--file', file, '--mode', mode, '--people', people, '--language', language, '--outdir', directory, '--player'];
  if (names.trim()) args.push('--names', names.trim());
  if (speakers) args.push('--speakers', '--speaker-cache', inData('speaker-models'), '--speaker-count', String(speakerCount));
  const run = current = { cancelled: false };
  try {
    const report = message => { if (!event.sender.isDestroyed()) event.sender.send('job-event', { ...message, jobId }); };
    const result = await inTurn(run, report, async () => {
      await speechModel(mode, run, report); run.stop = null;
      run.engine = runEngine(args, report);
      return run.engine.finished;
    });
    if (!Array.isArray(result?.chunks) || typeof result.text !== 'string') throw new Error('The engine did not return a valid transcript.');
    Object.assign(result, { id, created: Date.now(), source: file, sourceFolder: path.basename(path.dirname(file)), names });
    const summary = { id, name: path.basename(file), created: result.created, sourceFolder: result.sourceFolder, duration: result.duration,
      language: result.language, mode, people, ...(by ? { by } : {}) };
    await fs.promises.mkdir(directory, { recursive: true });
    await fs.promises.writeFile(path.join(directory, 'result.json'), JSON.stringify(result), { flag: 'wx' });
    await fs.promises.writeFile(path.join(directory, 'summary.json'), JSON.stringify(summary), { flag: 'wx' });
    // Only where it is shown. The transcript is safe already, so a problem here is no reason to fail.
    await folders.move([id], folder).catch(() => folders.move([id], 'unsorted')).catch(error => console.warn('The folder was not saved:', error.message));
    return summary;
  } catch (error) {
    // Only this run's own new folder, which holds no finished transcript.
    await fs.promises.rm(directory, { recursive: true, force: true }).catch(() => {});
    if (error.cancelled) return { cancelled: true };
    throw error;
  } finally {
    current = null;
  }
});

// ---- Folders: where a transcript is shown. See folders.js. ---------------------------------------
const folders = Folders({ file: () => inData('folders.json'), write: writeAtomically, warn: text => console.warn(text) });
const folderActions = {
  create: ({ name }) => folders.create(name), rename: ({ id, name }) => folders.rename(id, name), reorder: ({ id, before }) => folders.reorder(id, before),
  show: ({ id, open }) => folders.show(id, open), move: ({ ids, folder }) => moveTranscripts(ids, folder), putBack: ({ places }) => folders.putBack(places),
  remove: ({ id }) => folders.remove(id), restore: ({ gone }) => folders.restore(gone)
};
ipcMain.handle('folders', async (_, request) => {
  if (request && !Object.hasOwn(folderActions, request.action)) throw new Error('Invalid request.');
  const result = request ? await folderActions[request.action](request) : null;
  return { result, state: await folders.get() };
});
async function moveTranscripts(ids, folder) {
  const items = new Map((await listTranscripts()).map(item => [item.id, item]));
  if (!Array.isArray(ids) || !ids.every(id => items.has(id))) throw Object.assign(new Error('There is no transcript with this id.'), { forClaude: true });
  return folders.move(ids, folder, id => folders.of(items.get(id)));
}

// ---- Names lists --------------------------------------------------------------------------------
const namesFile = () => inData('names.json');
ipcMain.handle('get-names', () => readNames());
async function readNames() {
  try {
    const lists = JSON.parse(await fs.promises.readFile(namesFile(), 'utf8'));
    return Array.isArray(lists) ? lists : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}
ipcMain.handle('save-names', async (_, lists) => {
  if (!Array.isArray(lists) || lists.length > 500 || lists.some(list => typeof list?.id !== 'string' || typeof list.name !== 'string' ||
      list.name.length > 80 || !Array.isArray(list.terms) || list.terms.length > 300 || list.terms.some(t => typeof t !== 'string' || t.length > 80))) {
    throw new Error('Invalid names list.');
  }
  await writeAtomically(namesFile(), JSON.stringify(lists.map(({ id, name, terms }) => ({ id, name, terms })), null, 1));
});

// ---- Settings and folders -----------------------------------------------------------------------
// The window asks for these before it draws anything, so the theme is right from the first frame.
ipcMain.on('settings', event => {
  try { event.returnValue = JSON.parse(fs.readFileSync(inData('settings.json'), 'utf8')); } catch { event.returnValue = null; }
});
let settingsWrite = Promise.resolve();
ipcMain.handle('save-settings', (_, settings) => {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('Invalid settings.');
  const text = JSON.stringify(settings, null, 1);
  if (text.length > 200000) throw new Error('Invalid settings.');
  return settingsWrite = settingsWrite.catch(() => {}).then(() => writeAtomically(inData('settings.json'), text));
});
ipcMain.handle('storage', async (_, action) => {
  if (action === 'data') await shell.openPath(storage.root);
  if (action === 'backups') { await fs.promises.mkdir(backupFolder, { recursive: true }); await shell.openPath(backupFolder); }
  return { ...storage, backups: backupFolder };
});

// ---- Export -------------------------------------------------------------------------------------
const exportTypes = { txt: 'Transcript', srt: 'Subtitles', json: 'Word timings' };
ipcMain.handle('export-files', async (_, { name, files }) => {
  if (typeof name !== 'string' || !Array.isArray(files) || !files.length ||
      files.some(file => !Object.hasOwn(exportTypes, file?.type) || typeof file.content !== 'string')) throw new Error('Choose an export format.');
  const base = fileName(name);
  if (files.length === 1) {
    const { type, content } = files[0];
    const save = await dialog.showSaveDialog(win, { defaultPath: `${base}.${type}`, filters: [{ name: exportTypes[type], extensions: [type] }] });
    if (save.canceled) return null;
    await writeAtomically(save.filePath, content);
    return save.filePath;
  }
  const folder = await dialog.showOpenDialog(win, { title: 'Choose where to save the files', properties: ['openDirectory', 'createDirectory'] });
  if (folder.canceled) return null;
  return writeNew(folder.filePaths[0], base, files);
});

function fileName(name) {
  const base = path.parse(path.basename(name)).name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 100).replace(/[. ]+$/, '') || 'Transcript';
  return /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(base) ? '_' + base : base;
}

// Writes [{ type, content }] next to each other under a name that is still free. Never overwrites an earlier file.
async function writeNew(folder, base, files) {
  const free = async n => {
    const stem = path.join(folder, n ? `${base} (${n})` : base);
    for (const file of files) if (await fs.promises.stat(`${stem}.${file.type}`).catch(() => null)) return free(n + 1);
    return stem;
  };
  const stem = await free(0);
  for (const file of files) await fs.promises.writeFile(`${stem}.${file.type}`, file.content, { flag: 'wx' });
  return stem;
}

function transcriptDirectory(id) {
  if (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) {
    throw new Error('Invalid transcript ID.');
  }
  return inData('transcripts', id);
}

const ownRoot = () => inData('transcripts');

// The folder that holds the original result: ours, or the installed app's (read-only).
async function sourceDirectory(id) {
  const own = transcriptDirectory(id);
  for (const directory of [own, ...olderRoots.map(root => path.join(root, id))]) {
    if (await fs.promises.stat(path.join(directory, 'result.json')).catch(() => null)) return directory;
  }
  return own;
}

ipcMain.handle('list-transcripts', () => listTranscripts());
async function listTranscripts() {
  const results = new Map(), legacy = new Map();
  for (const root of [ownRoot(), ...olderRoots]) {
    let entries;
    try {
      entries = await fs.promises.readdir(root, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    const found = [];
    for (const entry of entries) {
      const extension = path.extname(entry.name).toLowerCase();
      if (entry.isFile() && ['.txt', '.srt'].includes(extension)) {
        const base = path.parse(entry.name).name;
        if (!legacy.has(base)) legacy.set(base, {});
        legacy.get(base)[extension] ??= path.join(root, entry.name);
        continue;
      }
      if (entry.isDirectory() && !results.has(entry.name)) found.push(entry.name);
    }
    const look = async name => {
      try {
        const [text, edited] = await Promise.all([fs.promises.readFile(path.join(root, name, 'summary.json'), 'utf8'), fs.promises.stat(path.join(ownRoot(), name, 'edits.json')).catch(() => null)]);
        const summary = JSON.parse(text);
        if (summary.id === name && typeof summary.name === 'string') results.set(name, { ...summary, edited: Boolean(edited) });
      } catch (error) {
        if (error.code !== 'ENOENT') console.warn('Could not load transcript summary:', error.message);
      }
    };
    for (let i = 0; i < found.length; i += 40) await Promise.all(found.slice(i, i + 40).map(look));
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
}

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

ipcMain.handle('read-transcript', (_, id) => readTranscript(id));
async function readTranscript(id) {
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
  if (edits && !(edits.version >= 3)) edits.lines = Model.markGuesses(edits.lines, Model.fromResult(result));
  return { ...result, id, edits, claude: await claudePicks(id), player: await playerFor(id, source) };
}

// ---- Claude access (off until the user turns it on) ---------------------------------------------
// Claude reads through the running app and can only leave suggestions, in a file of their own. See claude/access.js.
const claudeSettings = () => inData('claude.json');
const claudeConnection = () => inData('claude-connection.json');
const claudePicks = async id => {
  const saved = await readJson(path.join(transcriptDirectory(id), 'claude.json')).catch(() => null);
  return saved?.picks && typeof saved.picks === 'object' ? saved.picks : {};
};
let claudeServer = null;
const claudeSource = {
  list: listTranscripts,
  async folders() { const state = await folders.get(); return { ...state, of: folders.of }; },
  async move(ids, folder) {
    const before = await moveTranscripts(ids, folder); if (win && !win.isDestroyed()) win.webContents.send('folders-changed', { before, folder });
  },
  async read(id) {
    const known = (await listTranscripts()).find(item => item.id === id);
    if (!known) throw Object.assign(new Error('There is no transcript with this id.'), { forClaude: true });
    const result = await readTranscript(id);
    return { name: known.name, lines: result.edits?.lines || Model.fromResult(result) };
  },
  picks: claudePicks,
  async savePicks(id, picks) {
    await fs.promises.mkdir(transcriptDirectory(id), { recursive: true });
    await writeAtomically(path.join(transcriptDirectory(id), 'claude.json'), JSON.stringify({ version: 1, saved: Date.now(), picks }));
  },
  ...require('./claude/work.js')({
    model: Model, cuts: Cuts, media: mediaExtensions, readNames, writeNew, fileName, measureTimes, transcriptDirectory, runEngine, stopRun, inTurn, speechModel, listTranscripts,
    readTranscript, documents: documentsFolder, temporary: () => app.getPath('temp'), send: (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); }, ready: () => windowReady
  }),
  changed(id, count) { claudePicks(id).then(picks => { if (win && !win.isDestroyed()) win.webContents.send('claude-suggestions', { id, picks, count }); }); }
};
async function startClaudeAccess() {
  if (claudeServer || !(await readJson(claudeSettings()).catch(() => null))?.on) return;
  const server = claudeServer = claude.serve(claudeSource, claudeConnection());
  try { await server.ready; } catch (error) { claudeServer = null; throw error; }
}
// The window keeps the one queue, so recordings Claude adds show up there with progress and Cancel.
ipcMain.on('claude-job', (_, state) => claudeSource.jobState(state));
const stopClaudeAccess = () => { claudeServer?.stop(); claudeServer = null; };
app.on('will-quit', stopClaudeAccess);
// Foxribe itself runs the bridge, so nothing else has to be installed.
const claudeLink = () => connect({ command: process.execPath, args: [path.join(app.getAppPath(), 'claude', 'bridge.js'), claudeConnection()], env: { ELECTRON_RUN_AS_NODE: '1' },
  ...(process.env.WHALE_CLAUDE_HOME ? { home: process.env.WHALE_CLAUDE_HOME, configHome: process.env.WHALE_CLAUDE_HOME, appData: path.join(process.env.WHALE_CLAUDE_HOME, 'Roaming'), local: path.join(process.env.WHALE_CLAUDE_HOME, 'Local') } : {}) });
ipcMain.handle('claude-connect', async (_, { which, on }) => {
  if (!['code', 'desktop'].includes(which) || typeof on !== 'boolean') throw new Error('Invalid request.');
  if (mac && on && mac.temporaryPlace(process.execPath)) throw new Error('Move Foxribe to the Applications folder first, open it from there, and connect again.');
  await claudeLink().set(which, on); return claudeLink().status();
});
function claudeSetup() {
  const args = [path.join(app.getAppPath(), 'claude', 'bridge.js'), claudeConnection()], env = { ELECTRON_RUN_AS_NODE: '1' };
  return {
    code: `claude mcp add foxribe --scope user -e ELECTRON_RUN_AS_NODE=1 -- ${[process.execPath, ...args].map(part => `"${part}"`).join(' ')}`,
    desktop: JSON.stringify({ mcpServers: { foxribe: { command: process.execPath, args, env } } }, null, 2)
  };
}
let sayReady; const windowReady = new Promise(resolve => { sayReady = resolve; });
ipcMain.on('window-ready', () => sayReady());
ipcMain.handle('claude-access', async (_, on) => {
  if (typeof on === 'boolean') {
    await writeAtomically(claudeSettings(), JSON.stringify({ on }));
    if (on) await startClaudeAccess(); else stopClaudeAccess();
  }
  return { on: Boolean(claudeServer), setup: claudeSetup(), links: await claudeLink().status().catch(() => null) };
});

// ---- Trimming in the window: the same cut list and the same export Claude uses ------------------
ipcMain.handle('trim-list', (_, { id, pause }) => {
  if (typeof pause !== 'number' || !(pause >= .3 && pause <= 10)) throw new Error('Invalid pause.');
  return claudeSource.cutList(id, { pause }).then(({ list, ...rest }) => rest);
});
ipcMain.handle('trim-skips', (_, { id, plan, cuts }) => claudeSource.skips(id, plan, cuts));
ipcMain.handle('trim-start', async (_, { id, plan, cuts }) => {
  let recording = await claudeSource.recording(id, plan);
  if (!recording) {
    const pick = await dialog.showOpenDialog(win, { title: 'The original recording was moved. Where is it now?', properties: ['openFile'], filters: [{ name: 'Audio and video', extensions: [...mediaExtensions] }] });
    if (pick.canceled) return null;
    recording = pick.filePaths[0];
  }
  const documents = documentsFolder(); if (!process.env.WHALE_USERDATA) await fs.promises.mkdir(documents, { recursive: true });
  const to = await dialog.showOpenDialog(win, { title: 'Choose where to save the Premiere file', defaultPath: documents, properties: ['openDirectory', 'createDirectory'] });
  if (to.canceled) return null;
  return claudeSource.trim(id, plan, cuts, { recording, folder: to.filePaths[0] });
});
ipcMain.handle('trim-state', (_, key) => {
  const job = claudeSource.jobs().find(j => j.key === key && j.kind === 'trim'); if (!job) throw new Error('This trim is no longer there.');
  const { state, message, done, result, error } = job; return { state, message, done, result, error };
});
ipcMain.handle('trim-cancel', (_, key) => claudeSource.cancel(key));
ipcMain.handle('show-file', (_, key) => { const job = claudeSource.jobs().find(j => j.key === key); if (job?.result?.xml) shell.showItemInFolder(job.result.xml); });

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

// Typed words only have a guessed time until the engine has found them in the sound. Returns the lines with real times;
// words it could not find keep their guess, marked "est".
async function measureTimes(id, lines) {
  if (!Model.guessed(lines)) return lines;
  if (mac && activeTranscriptions && !usesSecond()) return lines;             // a Mac with 8 GB has no room for this next to a transcription
  const source = await sourceDirectory(id), result = await readJson(path.join(source, 'result.json'));
  let audio = null;
  for (const file of [path.join(transcriptDirectory(id), 'audio.webm'), path.join(source, 'audio.webm'), result.source]) {
    if (!audio && typeof file === 'string' && await fs.promises.stat(file).catch(() => null)) audio = file;
  }
  if (!audio) return lines;
  const words = lines.flatMap(line => line.words.map(({ t, s, e, est }) => ({ t, s, e, ...(est ? { est } : {}) })));
  const folder = await fs.promises.mkdtemp(path.join(app.getPath('temp'), 'whale-times-')), file = path.join(folder, 'words.json');
  try {
    await fs.promises.writeFile(file, JSON.stringify(words));
    const { times } = await runEngine(['--file', audio, '--outdir', folder, '--language', result.language || 'auto', '--time-edits', file,
      ...(activeTranscriptions ? ['--device', 'cpu'] : [])]).finished;       // never next to a transcription on the same graphics card
    return Model.retimed(lines, times);
  } finally { await fs.promises.rm(folder, { recursive: true, force: true }).catch(() => {}); }
}
ipcMain.handle('measure-times', (_, { id, lines }) => { checkLines(lines); return measureTimes(id, lines); });

// Every time a transcript is opened and changed, the text from before stays as an earlier version. Nothing is overwritten for good.
const versionFile = /^edits-(\d{13})\.json$/, lastSession = new Map();
async function keepVersion(id) {
  const directory = transcriptDirectory(id), file = path.join(directory, 'edits.json');
  let at = Math.round((await fs.promises.stat(file).catch(() => null))?.mtimeMs || 0);
  while (at) {
    try { return await fs.promises.copyFile(file, path.join(directory, `edits-${at}.json`), fs.constants.COPYFILE_EXCL); }
    catch (error) { if (error.code !== 'EEXIST') throw error; at++; }
  }
}
ipcMain.handle('list-versions', async (_, id) => {
  const names = await fs.promises.readdir(transcriptDirectory(id)).catch(() => []);
  return names.map(name => Number(versionFile.exec(name)?.[1])).filter(Boolean).sort((a, b) => b - a);
});
ipcMain.handle('read-version', async (_, { id, at }) => {
  if (!Number.isSafeInteger(at)) throw new Error('Invalid version.');
  const edits = await readJson(path.join(transcriptDirectory(id), `edits-${at}.json`));
  if (edits.version >= 3) return edits.lines;
  return Model.markGuesses(edits.lines, Model.fromResult(await readJson(path.join(await sourceDirectory(id), 'result.json'))));
});

function checkLines(lines) {
  const time = n => typeof n === 'number' && Number.isFinite(n);
  if (!Array.isArray(lines) || lines.length > 100000 || lines.some(line => !time(line?.start) || !time(line.end) ||
      !(line.speaker === null || (typeof line.speaker === 'string' && line.speaker.length <= 80)) || !Array.isArray(line.words) ||
      line.words.some(w => typeof w?.t !== 'string' || !time(w.s) || !time(w.e)))) throw new Error('Invalid edits.');
}
ipcMain.handle('save-edits', async (_, { id, lines, session }) => {
  checkLines(lines);
  const directory = transcriptDirectory(id);
  await fs.promises.mkdir(directory, { recursive: true });
  if (lastSession.get(id) !== session) { await keepVersion(id); lastSession.set(id, session); }
  await writeAtomically(path.join(directory, 'edits.json'), JSON.stringify({ version: 3, saved: Date.now(), lines }));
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
