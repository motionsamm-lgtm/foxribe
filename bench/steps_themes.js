'use strict';
// Every screen and every dropdown in every theme, as pictures in logs/shots/look: sh bench/run_ui.sh bench/steps_themes.js demo
// WHALE_THEMES=midnight,paper takes only some of them, so several can run at the same time.
const assert = require('assert');
module.exports = async ({ js, shot, key, until, wait, win }) => {
  await until('document.querySelectorAll("#library .entry").length > 5', 10000); win.webContents.sendInputEvent({ type: 'mouseMove', x: 700, y: 8 });
  const close = () => js('document.querySelectorAll("dialog[open]").forEach(d => d.close()); return 1'), text = t => `[...document.querySelectorAll("button")].find(b => b.innerText.trim() === ${JSON.stringify(t)} && b.offsetParent)`;
  const menu = async (theme, id, name) => { await js(`$("${id}").scrollIntoView({ block: "center" }); $("${id}").open(); return 1`); await wait(260); const box = await js('const p = [...document.querySelectorAll("fox-select [role=listbox]")].map(x => x.getBoundingClientRect()).find(r => r.width > 0 && r.height > 0); return p && [p.left, p.top, p.right, p.bottom, innerWidth, innerHeight]'); assert(box && box[0] >= 0 && box[1] >= 0 && box[2] <= box[4] && box[3] <= box[5], `${name} is cut off in ${theme}: ${box}`); await shot(`look-${theme}-${name}`); await js(`$("${id}").close?.(); return 1`); await wait(160); };
  const garden = 'await openTranscript([...document.querySelectorAll("#library .entry")].find(e => /Garden video/.test(e.innerText)).dataset.id); return 1';
  for (const theme of (process.env.WHALE_THEMES || 'midnight').split(',')) {
    await js(`document.documentElement.dataset.theme = "${theme}"; ${text('New transcription')}.click(); return 1`); await wait(350);
    await shot(`look-${theme}-new`); for (const [id, name] of [['language', 'language'], ['namesList', 'names-menu'], ['speakerCount', 'speakers'], ['saveIn', 'save-in']]) await menu(theme, id, name);
    await js(garden); await wait(500); await shot(`look-${theme}-transcript`); await menu(theme, 'speed', 'speed'); await js('$("more").click(); return 1'); await wait(250); await shot(`look-${theme}-more`); await key('Escape'); await wait(120);
    await js(`${text('Trim')}.click(); return 1`); await until('$("trimDialog").open && document.querySelectorAll("#trimList li").length > 4', 8000); await wait(250); await shot(`look-${theme}-trim`); await menu(theme, 'trimPause', 'trim-pause'); await close();
    await js('$("openExport").click(); return 1'); await wait(350); await shot(`look-${theme}-export`); await js('if (!$("asSrt").checked) $("asSrt").click(); return 1'); await wait(150); await menu(theme, 'maxLines', 'export-lines'); await close();
    await js(`${text('Settings')}.click(); return 1`); await wait(300); await js(`document.documentElement.dataset.theme = "${theme}"; return 1`); await shot(`look-${theme}-settings`); await js('const b = $("settingsDialog").querySelector(".dialog-body"); b.scrollTop = 9999; return 1'); await wait(150); await shot(`look-${theme}-settings-end`); await close();
    await js(`${text('Names lists')}.click(); return 1`); await wait(300); await shot(`look-${theme}-names`); await close();
    await js('openReport(); return 1'); await wait(300); await shot(`look-${theme}-report`); await menu(theme, 'reportPart', 'report-part'); await close();
  }
};
