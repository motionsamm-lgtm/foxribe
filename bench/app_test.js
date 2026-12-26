// Drives the real app: electron bench/app_test.js <steps file> . Opens off-screen without taking focus, saves screenshots to logs/shots.
const { app, dialog, BrowserWindow } = require('electron'), fs = require('fs'), path = require('path');
process.env.WHALE_HIDDEN ??= '1';
const root = path.join(__dirname, '..'), shots = path.join(root, 'logs/shots'); fs.mkdirSync(shots, { recursive: true });
const picks = []; dialog.showOpenDialog = async () => { const p = picks.shift(); return p ? { canceled: false, filePaths: [].concat(p) } : { canceled: true, filePaths: [] }; };
const opened = []; require('electron').shell.openExternal = async url => { opened.push(url); };      // nothing opens in a real browser
const saves = []; dialog.showSaveDialog = async () => { const p = saves.shift(); return p ? { canceled: false, filePath: p } : { canceled: true }; };
if (process.env.WHALE_STILL) app.commandLine.appendSwitch('force-prefers-reduced-motion');
app.setAppPath(root); app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
require('../main.js');
const wait = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  try {
    let win; while (!(win = BrowserWindow.getAllWindows()[0])) await wait(50);
    const size = (process.env.WHALE_SIZE || '1240x820').split('x').map(Number); win.setBounds({ x: -4000, y: 0, width: size[0], height: size[1] }); win.setSkipTaskbar(true); win.showInactive();
    win.webContents.on('console-message', e => { if (['warning', 'error'].includes(e.level)) console.log('PAGE', e.level, e.message, e.sourceId.split('/').pop() + ':' + e.lineNumber); });
    win.webContents.on('render-process-gone', (_, d) => console.log('RENDERER GONE', d.reason));
    await new Promise(r => win.webContents.isLoading() ? win.webContents.once('did-finish-load', r) : r());
    const tools = {
      win, wait, picks, saves, opened, root,
      js: code => win.webContents.executeJavaScript(`(async()=>{${code}})()`, true),
      shot: async name => { await wait(350); fs.writeFileSync(path.join(shots, name + '.png'), (await win.webContents.capturePage()).toPNG()); },
      key: async (keyCode, modifiers = []) => { for (const type of keyCode === 'Enter' ? ['keyDown', 'char', 'keyUp'] : ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode, modifiers }); await wait(120); },
      until: async (code, ms = 6e5) => { const end = Date.now() + ms; while (Date.now() < end) { if (await win.webContents.executeJavaScript(`Boolean(${code})`)) return true; await wait(200); } throw new Error('Timed out: ' + code); },
    };
    await wait(400); await require(path.resolve(process.env.WHALE_STEPS))(tools); console.log('STEPS OK');
  } catch (error) { console.log('STEPS FAILED', error.stack); process.exitCode = 1; }
  app.exit(process.exitCode || 0);
});
