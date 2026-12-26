'use strict';
// The dropdown in the real app: every one of them, with mouse, keyboard and search, in every theme.
const assert = require('assert');
module.exports = async ({ js, shot, key, win, wait, until }) => {
  await until('document.querySelectorAll("#library .entry").length > 5', 10000);
  const click = async (x, y) => { for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 }); await wait(180); };
  const press = async id => { const p = await js(`const r = $('${id}').button.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]`); await click(...p); };
  const at = id => js(`const s = $('${id}'), a = s.list.querySelector('.active'), r = s.panel.getBoundingClientRect(); return { open: s.isOpen, value: s.value, active: a && a.querySelector('.fox-label').textContent, side: s.panel.dataset.side, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, focus: s.contains(document.activeElement), said: (s.box || s.button).getAttribute('aria-activedescendant'), expanded: s.button.getAttribute('aria-expanded') }`);
  const type = async text => {          // a slow computer needs longer; wait for the text itself
    await win.webContents.insertText(text); const there = () => js(`const e = document.activeElement; return typeof e?.value === 'string' && e.tagName === 'INPUT' ? e.value.endsWith(${JSON.stringify(text)}) : true`);
    for (let i = 0; i < 50 && !await there(); i++) await wait(60); await wait(120);
  };

  // Language: mouse, order, search in English, in the language itself, and by another name
  await press('language'); let s = await at('language'); assert(s.open && s.inside && s.focus && s.said && s.expanded === 'true', JSON.stringify(s)); assert.equal(s.active, 'Detect automatically');
  assert.deepEqual(await js('return [...$("language").list.querySelectorAll(".fox-head")].map(x => x.textContent)'), ['All languages']);
  for (const [text, first] of [['urd', 'Urdu'], ['اردو', 'Urdu'], ['mandarin', 'Chinese'], ['türk', 'Turkish'], ['FRANCAIS', 'French'], ['de', 'German']]) { await js('$("language").box.value = ""; $("language").box.select()'); await type(text); s = await at('language'); assert.equal(s.active, first, `${text}: ${JSON.stringify(s)}`); }
  // A pointer that rests on the list must not choose while the list changes under it; a pointer that moves does.
  const rest = await js('const r = $("language").list.getBoundingClientRect(); return [Math.round(r.left + 40), Math.round(r.top + 30)]'), move = async (x, y) => { win.webContents.sendInputEvent({ type: 'mouseMove', x, y }); await wait(120); };
  await js('$("language").box.value = ""; $("language").box.select()'); await move(rest[0], rest[1] + 60); await move(...rest); await type('an'); const typed = (await at('language')).active; await move(...rest); await wait(200); assert.equal((await at('language')).active, typed, 'a resting pointer changed the choice');
  await move(rest[0] + 3, rest[1] + 90); await move(rest[0], rest[1] + 90); assert.notEqual((await at('language')).active, typed, 'a moving pointer chooses');
  await js('$("language").box.value = ""'); await type('zzz'); assert.equal(await js('return $("language").none.innerText'), 'Nothing matches that.'); await key('Enter'); assert((await at('language')).open, 'Enter on nothing does nothing'); await shot('select-none');
  await js('$("language").box.value = ""'); await type('urdu'); await key('Enter'); s = await at('language'); assert(!s.open && s.value === 'ur' && s.focus); assert.equal(await js('return settings.language'), 'ur');
  await press('language'); s = await at('language'); assert.equal(s.active, 'Urdu'); assert.equal(await js('return [...$("language").list.querySelectorAll(".fox-head")].map(x => x.textContent).join()'), 'Recently used,All languages'); assert.equal(await js('return $("language").list.querySelectorAll("[aria-selected=true]").length'), 1, 'one tick');
  assert.equal(await js('const o = [...$("language").list.querySelectorAll(".fox-option")].filter(x => /^Urdu/.test(x.textContent)); return o.every(x => !x.querySelector(".fox-tag"))'), true, 'Urdu is not double-checked');
  await click(1200, 300); assert(!(await at('language')).open, 'a click outside closes it');

  // Keys on a field without search
  await js('$("speakerCount").focus()'); await key('Down'); s = await at('speakerCount'); assert(s.open && s.active === "Don't label", JSON.stringify(s)); await key('Down'); await key('Down'); assert.equal((await at('speakerCount')).active, '2 people'); await key('End'); assert.equal((await at('speakerCount')).active, '8 people'); await key('Home'); await key('4'); assert.equal((await at('speakerCount')).active, '4 people', 'type to find'); await key('Escape'); s = await at('speakerCount'); assert(!s.open && s.value === '0' && s.focus, 'Escape changes nothing');
  await key('Enter'); await key('4'); await key('Enter'); assert.equal((await at('speakerCount')).value, '4'); await key('Space'); await key('Home'); await key('Space'); assert.equal((await at('speakerCount')).value, '0');
  await key('Down'); await key('Tab'); s = await at('speakerCount'); assert(!s.open && !s.focus, 'Tab goes on');

  // Names lists: the two actions at the bottom, and the choice stays
  await press('namesList'); assert.deepEqual(await js('return [...$("namesList").foot.querySelectorAll(".fox-label")].map(x => x.textContent)'), ['New list…', 'Edit lists…']); await key('End'); await key('Up'); await key('Enter'); await wait(250); assert(await js('return $("namesDialog").open'));
  await js('$("listName").value = "Harbour"; $("listName").oninput({ target: $("listName") }); $("namesForm").requestSubmit()'); await wait(300); assert.equal(await js('return $("namesList").button.innerText.trim()'), 'Harbour'); await press('namesList'); await key('End'); await key('Enter'); await wait(250); assert(await js('return $("namesDialog").open')); assert.equal(await js('return $("namesList").button.innerText.trim()'), 'Harbour'); await key('Escape'); await wait(200);

  // Speed, in the reader: [ and ] still work, typing in the menu does not reach the player, Space plays after a click
  await js('await openTranscript(document.querySelector("#library [data-folder=unsorted] .entry").dataset.id)'); await wait(300); await key(']'); assert.equal((await at('speed')).value, '1.25'); await press('speed'); s = await at('speed'); assert(s.open && s.side === 'up' && s.inside, 'opens upward at the bottom ' + JSON.stringify(s) + await js('const r = $("speed").button.getBoundingClientRect(); return JSON.stringify([r, document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.outerHTML.slice(0, 200)])')); await shot('select-speed');
  await key(']'); await key('n'); assert.equal(await js('return speed'), 1.25, 'keys stay in the menu'); await key('Home'); await key('Enter'); assert.equal(await js('return speed'), .75); await js('setSpeed(1)');

  // Inside dialogs: not cut off, Escape closes only the menu
  await js('$("openExport").click(); $("asSrt").click()'); await wait(300); await press('maxLines'); s = await at('maxLines'); assert(s.open && s.inside); await shot('select-export'); await key('Escape'); assert(!(await at('maxLines')).open); assert(await js('return $("exportDialog").open'), 'the dialog stays'); await key('Down'); await key('3'); await key('Enter'); assert.equal(await js('return settings.captions.maxLines'), 3); assert(await js('return $("exportDialog").open')); await key('Escape'); await wait(150);
  await js('$("openTrim").click()'); await wait(500); await press('trimPause'); await key('2'); await key('Enter'); await wait(300); assert.equal(await js('return settings.trimPause'), 2); await press('trimPause'); await shot('select-trim'); await key('Escape'); await key('Escape'); await wait(200); assert(!await js('return $("trimDialog").open'));

  // The chosen row stays in view when the window behind the menu scrolls
  const seen = await js('openReport(); const f = $("reportPart"); f.scrollIntoView({ block: "center" }); f.open(); await new Promise(r => setTimeout(r, 250)); document.dispatchEvent(new Event("scroll")); const l = f.panel.querySelector(".fox-list"), a = l.getBoundingClientRect(), o = f.panel.querySelector("[aria-selected=true]").getBoundingClientRect(), long = l.scrollHeight > l.clientHeight; f.close(); $("reportDialog").close(); return [long, o.top >= a.top && o.bottom <= a.bottom]');
  assert.deepEqual(seen, [true, true], 'the chosen row went out of view');

  // Quick, and still with reduced motion
  await js('show("home")'); const ms = await js('const t = performance.now(); $("language").open(); document.body.offsetHeight; const d = performance.now() - t; $("language").close(); return d'), css = await js('$("language").open(); const c = getComputedStyle($("language").panel); const r = [c.animationName, c.animationDuration]; $("language").close(); return r'); console.log(`the language menu opens in ${Math.round(ms)} ms + fade ${css}`); assert(ms < 60); assert(parseFloat(css[1]) <= .15);
  // A small window: it opens where there is room and stays inside
  win.setBounds({ x: -4000, y: 0, width: 720, height: 520 }); await wait(400); for (const id of ['language', 'namesList', 'speakerCount', 'saveIn']) { await js(`$('${id}').scrollIntoView({ block: 'center' })`); await wait(80); await js(`$('${id}').open()`); s = await at(id); assert(s.open && s.inside, id + JSON.stringify(s)); if (id === 'language') await shot('select-small'); await js(`$('${id}').close()`); }
  assert(await js('return document.documentElement.scrollWidth <= innerWidth')); win.setBounds({ x: -4000, y: 0, width: 1240, height: 900 }); await wait(300);
  for (const theme of ['midnight', 'paper', 'deepsea', 'ember', 'mono', 'violet']) { await js(`document.querySelector('.theme[data-value=${theme}]').click(); $('language').open()`); await shot('theme-' + theme); await js('$("language").close()'); }
};
