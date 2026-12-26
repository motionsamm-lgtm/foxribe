// Menu bar, Cmd shortcuts, closing and quitting on a Mac. Needs no model:
//   WHALE_HIDDEN=0 WHALE_USERDATA=<new folder> WHALE_STEPS=bench/steps_mac_menu.js npx electron bench/app_test.js
const assert = require('assert'), { Menu, app } = require('electron');
module.exports = async ({ win, js, wait, picks }) => {
  const menu = Menu.getApplicationMenu(), all = m => m.items.flatMap(i => i.submenu ? [i, ...all(i.submenu)] : [i]), items = all(menu), press = async label => { items.find(i => i.label === label).click(); await wait(400); };
  assert.deepEqual(menu.items.map(i => i.label || i.role), ['Foxribe', 'File', 'Edit', 'View', 'Window', 'Help']);
  const keys = Object.fromEntries(items.filter(i => i.accelerator).map(i => [i.label, i.accelerator])); console.log(JSON.stringify(keys));
  assert.equal(keys['Settings…'], 'Cmd+,'); assert.equal(keys['Find…'], 'Cmd+F'); for (const role of ['quit', 'hide', 'cut', 'copy', 'paste', 'selectall', 'minimize', 'close', 'togglefullscreen']) assert.ok(items.some(i => i.role?.toLowerCase() === role), role);
  await press('Settings…'); assert.equal(await js('return $("settingsDialog").open'), true); await js('$("settingsDialog").close()');
  await press('Report a Bug…'); assert.equal(await js('return $("reportDialog").open'), true); await js('$("reportDialog").close()');
  await press('Open Recordings…'); assert.equal(await js('return $("home").hidden'), false);
  // Undo in a text field, as every Mac app does
  await js('const s = $("librarySearch"); s.focus(); document.execCommand("insertText", false, "abc")'); await press('Undo'); assert.equal(await js('return document.activeElement.value'), ''); await press('Redo'); assert.equal(await js('return document.activeElement.value'), 'abc');
  // The red button hides the window; the Dock icon brings it back
  win.close(); await wait(800); assert.equal(win.isDestroyed(), false); assert.equal(win.isVisible(), false); app.emit('activate'); await wait(600); assert.equal(win.isVisible(), true);
  // The new-version message, with its link
  win.webContents.send('app-update-status', { state: 'link', version: '9.9.9', url: 'https://github.com/motionsamm-lgtm/foxribe/releases/tag/v9.9.9' }); await wait(300);
  assert.match(await js('return $("updateStatus").textContent + $("toast").textContent'), /New version available: 9\.9\.9.*Open the download page.*Download/s);
  let gone = false; app.once('will-quit', event => { gone = true; event.preventDefault(); }); app.quit(); await wait(1200); assert.ok(gone, 'Quit did not work'); console.log('ok  menu bar, shortcuts, red button, Dock icon, update message, Quit');
};
