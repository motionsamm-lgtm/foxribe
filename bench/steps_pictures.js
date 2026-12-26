'use strict';
// The pictures for README and the website: sh bench/run_ui.sh bench/steps_pictures.js demo . Everything in them is made up. They land in logs/shots.
const assert = require('assert');
module.exports = async ({ js, shot, key, until, wait, win }) => {
  await until('document.querySelectorAll("#library .entry").length > 5', 10000);
  const move = async (x, y) => { win.webContents.sendInputEvent({ type: 'mouseMove', x, y }); await wait(60); }; await move(700, 20);
  await shot('page-new'); await js('$("language").open()'); await wait(300); await shot('page-language'); await key('Escape');
  await js('await openTranscript([...document.querySelectorAll("#library .entry")].find(e => /Garden video/.test(e.innerText)).dataset.id)'); await wait(700);
  for (let i = 0; i < 2; i++) await key('n'); await wait(400); await move(700, 20); await shot('page-transcript');
  await key('Escape'); await js('document.activeElement?.blur()'); await shot('page-folders');
  await js('[...document.querySelectorAll("button")].find(b => b.innerText.trim() === "Trim").click()'); await until('$("trimDialog").open && document.querySelectorAll("#trimList li").length > 4', 8000); await wait(400); await shot('page-trim');
  await js('$("trimDialog").close(); return 1'); win.setBounds({ x: -6000, y: 0, width: 2480, height: 1640 }); win.webContents.setZoomFactor(2); await wait(600);
  // the menu of one transcript, to show how it moves to a folder
  const p = await js('const r = [...document.querySelectorAll("#library .entry")].find(e => /Pottery/.test(e.innerText)).getBoundingClientRect(); return [Math.round(r.left + 90) * 2, Math.round(r.top + 22) * 2]');
  for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x: p[0], y: p[1], button: 'right', clickCount: 1 }); await wait(500); await shot('page-move'); console.log(JSON.stringify(win.getBounds()));
};
