'use strict';
module.exports = async ({ js, win, wait, until }) => {
  await until('document.querySelectorAll("#library .entry").length > 5', 10000);
  const state = () => js(`const b = $('language').box; return { value: b?.value, active: document.activeElement?.tagName + '.' + document.activeElement?.className + '#' + document.activeElement?.id, focus: document.hasFocus(), open: $('language').isOpen, size: innerWidth + 'x' + innerHeight, log: window.seen }`);
  await js(`window.seen = []; for (const t of ['beforeinput', 'input', 'blur', 'focus', 'keydown']) window.addEventListener(t, e => window.seen.push(t + ':' + (e.target.tagName || 'win') + ':' + (e.data || '')), true); return 1`);
  const p = await js(`const r = $('language').button.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]`);
  for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x: p[0], y: p[1], button: 'left', clickCount: 1 }); await wait(400);
  console.log('A', JSON.stringify(await state()), win.isFocused(), JSON.stringify(win.getBounds()));
  await win.webContents.insertText('urd'); await wait(600); console.log('B insertText', JSON.stringify(await state()));
  win.webContents.focus(); await wait(200); await win.webContents.insertText('urd'); await wait(600); console.log('C after focus', JSON.stringify(await state()));
  await js(`$('language').box.value = ''; $('language').box.select(); return 1`); await win.webContents.insertText('urd'); await wait(1500); console.log('D after select', JSON.stringify(await state()));
  for (const c of 'urd') win.webContents.sendInputEvent({ type: 'char', keyCode: c }); await wait(600); console.log('E char', JSON.stringify(await state()));
};
