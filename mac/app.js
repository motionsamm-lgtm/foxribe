'use strict';
// What Foxribe does differently on a Mac: its folders, the menu bar, and telling about a new version. Windows never loads this file.
const { app, Menu, net, shell } = require('electron'), path = require('path');
const REPO = 'motionsamm-lgtm/foxribe', TAG = /^mac-v(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/;
const library = (...parts) => path.join(app.getPath('home'), 'Library', ...parts);

const folders = {
  data: library('Application Support', 'Foxribe'),                 // transcripts and settings; the engine keeps its models in here too
  cache: library('Caches', 'Foxribe'),
  backups: library('Application Support', 'Foxribe Backups')
};

// ---- A newer version? The app is not signed by Apple, so it cannot replace itself: it shows a link. ----
const numbers = tag => { const m = TAG.exec(tag); return m && [m[1], m[2], m[3], m[4] ?? Infinity].map(Number); };      // a beta comes before the finished version
const newer = (a, b) => { const i = a.findIndex((n, at) => n !== b[at]); return i >= 0 && a[i] > b[i]; };
function newest(releases, version) {
  let best = null, mine = numbers('mac-v' + version);
  for (const { tag_name: tag, draft } of Array.isArray(releases) ? releases : []) { const n = !draft && numbers(tag); if (n && mine && newer(n, best?.n || mine)) best = { tag, n }; }
  return best && { version: best.tag.slice(5), url: `https://github.com/${REPO}/releases/tag/${best.tag}` };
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
    { role: 'help', submenu: [{ label: 'Foxribe on the Web', click: () => shell.openExternal('https://motionsamm-lgtm.github.io/foxribe/') }, { label: 'Report a Problem', click: () => shell.openExternal(`https://github.com/${REPO}/issues`) }] }
  ]));
}

// macOS runs a downloaded app from a temporary place until it is moved. Claude must not be given that address.
const temporaryPlace = file => /\/AppTranslocation\/|^\/Volumes\//.test(file);

module.exports = { folders, newest, lookForUpdate, buildMenu, temporaryPlace };
