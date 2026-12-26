'use strict';
// What Foxribe does differently on a Mac: its folders, the menu bar, and telling about a new version. Windows never loads this file.
const { app, Menu, net, shell } = require('electron'), fs = require('fs'), os = require('os'), path = require('path');
const REPO = 'motionsamm-lgtm/foxribe', TAG = /^v(\d+)\.(\d+)\.(\d+)$/;
const library = (...parts) => path.join(app.getPath('home'), 'Library', ...parts);

const folders = {
  data: library('Application Support', 'Foxribe'),                 // transcripts and settings; the engine keeps its models in here too
  cache: library('Caches', 'Foxribe'),
  backups: library('Application Support', 'Foxribe Backups')
};

// ---- A short log for problem reports: what ran, how long it took, and errors. Never words from a transcript or names of recordings. ----
const logFile = () => process.env.WHALE_USERDATA ? path.join(process.env.WHALE_USERDATA, 'foxribe.log') : library('Logs', 'Foxribe', 'foxribe.log');
function log(line) {
  try {
    const file = logFile(); fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file) && fs.statSync(file).size > 1e6) fs.renameSync(file, file + '.old');
    fs.appendFileSync(file, `${new Date().toISOString()} ${String(line).replaceAll(app.getPath('home'), '~')}\n`);
  } catch {}                                   // a log that cannot be written must never stop the app
}
const SHOWN = new Set(['--mode', '--people', '--language', '--speaker-count', '--device']), FLAGS = /^--(setup|setup-status|player|player-only|speakers|trim.*|time-edits)$/;
const describe = args => args.filter((a, i) => SHOWN.has(a) || SHOWN.has(args[i - 1]) || FLAGS.test(a)).join(' ');
function watchEngine(run, args) {
  const began = Date.now(), what = describe(args), passed = () => `${((Date.now() - began) / 1000).toFixed(1)} s`;
  if (args[0] !== '--setup-status') log(`start: ${what}`);
  run.finished.then(r => log(`done in ${passed()}: ${what}${r?.engines ? ` (${[].concat(r.engines).join(' + ')}, ${r.device}, ${Math.round(r.duration)} s of sound${r.warning ? ', ' + r.warning : ''})` : ''}`),
    error => log(`${error.cancelled ? 'cancelled' : 'FAILED'} after ${passed()}: ${what}${error.cancelled ? '' : ': ' + error.message}`));
}
const logStart = () => log(`Foxribe ${app.getVersion()}, macOS ${process.getSystemVersion()}, ${os.cpus()[0]?.model}, ${Math.round(os.totalmem() / 2 ** 30)} GB of memory${app.runningUnderARM64Translation ? ', under Rosetta' : ''}`);

// ---- A newer version? The app is not signed by Apple, so it cannot replace itself: it shows a link. ----
const numbers = tag => TAG.exec(tag)?.slice(1).map(Number);
const forMac = release => !release.draft && !release.prerelease && release.assets?.some(a => /^Foxribe-Mac-.*\.dmg$/.test(a?.name));      // Windows and Mac share one release; some may be for Windows only
const newer = (a, b) => { const i = a.findIndex((n, at) => n !== b[at]); return i >= 0 && a[i] > b[i]; };
function newest(releases, version) {
  let best = null, mine = numbers('v' + version);
  for (const release of Array.isArray(releases) ? releases : []) { const tag = release.tag_name, n = forMac(release) && numbers(tag); if (n && mine && newer(n, best?.n || mine)) best = { tag, n }; }
  return best && { version: best.tag.slice(1), url: `https://github.com/${REPO}/releases/tag/${best.tag}` };
}
async function lookForUpdate() {
  const reply = await net.fetch(`https://api.github.com/repos/${REPO}/releases?per_page=50`, { headers: { accept: 'application/vnd.github+json' } });
  if (!reply.ok) throw new Error(`GitHub answered ${reply.status}.`);
  return newest(await reply.json(), app.getVersion());
}

// ---- Menu bar. `ask` passes the name of an action on to the window. ----
function buildMenu(ask) {
  const item = (label, accelerator, action) => ({ label, accelerator, click: () => ask(action) });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Foxribe', submenu: [{ role: 'about' }, item('Check for Updates…', undefined, 'updates'), { type: 'separator' }, item('Settings…', 'Cmd+,', 'settings'), { type: 'separator' },
      { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] },
    { label: 'File', submenu: [item('Open Recordings…', 'Cmd+O', 'open'), { type: 'separator' }, { role: 'close' }] },
    { label: 'Edit', submenu: [item('Undo', 'Cmd+Z', 'undo'), item('Redo', 'Shift+Cmd+Z', 'redo'), { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' }, item('Find…', 'Cmd+F', 'find')] },
    { label: 'View', submenu: [{ role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
    { role: 'help', submenu: [{ label: 'Foxribe on the Web', click: () => shell.openExternal('https://motionsamm-lgtm.github.io/foxribe/') }, item('Report a Bug…', undefined, 'report'),
      { type: 'separator' }, { label: 'Show Log in Finder', click: () => shell.showItemInFolder(logFile()) }] }
  ]));
}

// macOS runs a downloaded app from a temporary place until it is moved. Claude must not be given that address.
const temporaryPlace = file => /\/AppTranslocation\/|^\/Volumes\//.test(file);

module.exports = { folders, newest, lookForUpdate, buildMenu, temporaryPlace, logStart, watchEngine };
