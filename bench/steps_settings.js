// Settings must still be changeable from the second start on. Run twice with the same WHALE_USERDATA:
//   WHALE_USERDATA=<new folder> WHALE_STEPS=bench/steps_settings.js npx electron bench/app_test.js
const assert = require('assert');
module.exports = async ({ js, wait }) => {
  const before = await js(`return JSON.stringify(transcriber.settings || {})`), old = JSON.parse(before), next = old.language === 'hi' ? 'en' : 'hi', mode = old.mode === 'cheetah' ? 'dolphin' : 'cheetah';
  await js(`$('language').value='${next}'; $('language').dispatchEvent(new Event('change'));
    const m=document.querySelector('#modes input[value="${mode}"]'); m.checked=true; $('modes').dispatchEvent(new Event('change'));`); await wait(700);
  const said = await js(`return JSON.stringify([store.get('language'), store.get('mode')])`); assert.equal(said, JSON.stringify([next, mode]));
  const saved = JSON.parse(require('fs').readFileSync(require('path').join(process.env.WHALE_DATA || process.env.WHALE_USERDATA, 'settings.json'), 'utf8')); assert.equal(saved.language, next); assert.equal(saved.mode, mode);
  console.log((before === '{}' ? 'first start' : 'later start') + ': settings change and are saved');
};
