'use strict';
// Folders in the real app, with 500 made-up transcripts. See bench/run_ui.sh.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { createHash } = require('crypto');
module.exports = async ({ js, shot, key, until, win, wait }) => {
  const data = process.env.WHALE_DATA || process.env.WHALE_USERDATA, saved = () => JSON.parse(fs.readFileSync(path.join(data, 'folders.json'), 'utf8'));
  const print = () => { const all = fs.readdirSync(path.join(data, 'transcripts'), { recursive: true }).filter(f => /\.json$/.test(f)).sort(); return createHash('sha256').update(all.map(f => f + fs.readFileSync(path.join(data, 'transcripts', f))).join()).digest('hex'); }, before = print();
  await until('document.querySelectorAll("#library .entry").length === 500', 20000);
  const time = await js('const t = performance.now(); await Library.load(); document.body.offsetHeight; return performance.now() - t'), draw = await js('const t = performance.now(); Library.draw(); document.body.offsetHeight; return performance.now() - t');
  console.log(`500 transcripts: list read and drawn in ${Math.round(time)} ms, drawn again in ${Math.round(draw)} ms`); assert(time < 1500 && draw < 200, 'too slow');
  const heads = () => js('return [...document.querySelectorAll("#library .folder-name")].map(b => b.innerText.replace(/\\s+/g, " ").trim())');
  const rect = (sel, n = 0) => js(`const r = document.querySelectorAll(${JSON.stringify(sel)})[${n}].getBoundingClientRect(); return { x: Math.round(r.left + Math.min(60, r.width / 2)), y: Math.round(r.top + r.height / 2) }`);
  const mouse = async (sel, n = 0, more = {}) => { const p = await rect(sel, n); for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, ...p, button: 'left', clickCount: 1, ...more }); await wait(150); };
  assert.deepEqual(await heads(), ['Claude 83', 'Unsorted 417']);

  // Make, rename, refuse a double name
  const type = async text => { await win.webContents.insertText(text); await key('Enter'); await wait(150); };
  await mouse('#newFolder'); await type('Harbour film'); assert.deepEqual(await heads(), ['Harbour film 0', 'Claude 83', 'Unsorted 417']); assert.equal(await js('return $("saveIn").button.innerText.trim()'), 'Harbour film', 'the open folder is where new ones go');
  await mouse('#newFolder'); await type('harbour FILM'); assert.match(await js('return $("folderError").innerText'), /already/); await shot('folder-dialog'); await key('Escape'); await wait(200);
  await mouse('#newFolder'); await type('Podcast'); await mouse('#library .folder-name', 1, { button: 'right' }); await shot('folder-menu'); await key('Enter'); await wait(150); await type('Garden podcast'); assert.equal((await heads())[0], 'Harbour film 0');

  // Several: click, Ctrl, Shift, then "Move to"
  await js('for (const f of Library.state.folders) if (f.name !== "Unsorted" && f.open) await api.folders({ action: "show", id: f.id, open: false }); await Library.load()');
  const first = '#library [data-folder=unsorted] .entry'; await mouse(first, 1, { modifiers: [process.platform === 'darwin' ? 'meta' : 'control'] }); await mouse(first, 4, { modifiers: ['shift'] }); assert.equal(await js('return $("chosenCount").innerText'), '4 selected'); await shot('folder-chosen');
  await mouse('#chosenMove'); await shot('folder-move'); await key('h'); await key('Enter'); await until('$("chosenBar").hidden', 3000); assert((await heads()).includes('Harbour film 4')); assert((await heads()).includes('Unsorted 413'));
  await js('$("toast").querySelector("button").click()'); await wait(300); assert((await heads()).includes('Unsorted 417'), 'undo'); await js('$("toast").classList.remove("show")');

  // Right-click moves one
  await mouse(first, 0, { button: 'right' }); await key('g'); await key('Enter'); await wait(300); assert((await heads()).includes('Unsorted 416'), String(await heads()));

  // Dragging: a transcript onto a folder, then a folder above another one
  const drag = (from, to, where) => js(`const d = new DataTransfer(), a = document.querySelector(${JSON.stringify(from)}), b = document.querySelector(${JSON.stringify(to)}), r = b.getBoundingClientRect(), at = { bubbles: true, cancelable: true, dataTransfer: d, clientX: r.left + 20, clientY: ${where === 'after' ? 'r.bottom - 2' : 'r.top + 2'} };
    a.dispatchEvent(new DragEvent('dragstart', at)); b.dispatchEvent(new DragEvent('dragenter', at)); const over = new DragEvent('dragover', at); b.dispatchEvent(over); const files = document.body.classList.contains('dragging'); await new Promise(r => setTimeout(r, 100)); b.dispatchEvent(new DragEvent('drop', at)); a.dispatchEvent(new DragEvent('dragend', at)); await new Promise(r => setTimeout(r, 300)); return { allowed: over.defaultPrevented, files }`);
  assert.deepEqual(await drag(first, '#library [data-folder=claude] .folder-head'), { allowed: true, files: false }, 'a transcript is not a file from outside'); assert((await heads()).includes('Claude 84'));
  const order = await js('return Library.state.folders.map(f => f.name)'); await drag('#library [data-folder=unsorted] .folder-name', '#library .folder-head'); const now = await js('return Library.state.folders.map(f => f.name)'); assert.equal(now[0], 'Unsorted', String(order)); assert.equal(now.length, order.length);
  await drag('#library [data-folder=unsorted] .folder-name', '#library .folder:last-child .folder-head', 'after'); assert.equal(await js('return Library.state.folders.at(-1).name'), 'Unsorted');

  // Search looks everywhere and says where
  await js('$("librarySearch").value = "beekeeper"; $("librarySearch").oninput()'); assert.match(await js('return document.querySelector("#library .entry small").innerText'), /^(Claude|Unsorted|Harbour film|Garden podcast) · /); await shot('folder-search'); await js('$("librarySearch").value = ""; $("librarySearch").oninput()');

  // Delete: the transcripts stay, undo brings the folder back
  await js('const f = Library.state.folders.find(f => f.name === "Garden podcast"); const ids = [...document.querySelectorAll("#library [data-folder=unsorted] .entry")].slice(0, 10).map(b => b.dataset.id); await api.folders({ action: "move", ids, folder: f.id }); await Library.load()');
  const names = await js('return Library.state.folders.map(f => f.name)'), at = names.indexOf('Garden podcast'); await mouse('#library .folder-name', at, { button: 'right' }); await key('d'); await key('Enter'); await wait(300);
  assert(!(await heads()).some(h => h.startsWith('Garden'))); assert.equal(await js('return document.querySelectorAll("#library .folder-count").length && [...document.querySelectorAll("#library .folder-count")].reduce((n, x) => n + Number(x.textContent), 0)'), 500, 'none is lost');
  await js('$("toast").querySelector("button").click()'); await wait(300); assert((await heads()).some(h => h.startsWith('Garden podcast 1')), String(await heads()));

  // Open and closed is kept in the file; the transcripts themselves never changed
  assert.equal(saved().folders.find(f => f.name === 'Harbour film').open, false); assert.equal(print(), before, 'a transcript file changed'); await shot('folder-list');
};
