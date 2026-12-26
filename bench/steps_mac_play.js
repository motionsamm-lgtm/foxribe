// Playback in the finished app, ten starts in a row; it failed once on a build Mac. Data: node bench/make_library.js <folder>/data
const assert = require('assert');
module.exports = async ({ js, wait, restart, until }) => {
  const rounds = Number(process.env.ROUNDS) || 10; let failed = 0;
  for (let round = 1; round <= rounds; round++) {
    if (round > 1) await restart(); await until('document.querySelectorAll("#library [data-folder=unsorted] .entry").length > 2', 20000);
    const r = await js(`const id = document.querySelectorAll('#library [data-folder=unsorted] .entry')[${round % 3}].dataset.id; await openTranscript(id); const a = $('audio'), began = performance.now(); while (a.readyState < 3 && performance.now() - began < 10000) await new Promise(r => setTimeout(r, 50));
      const ready = Math.round(performance.now() - began), speakers = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audiooutput').length; if (!speakers) await a.setSinkId({ type: 'none' });
      const errors = []; a.addEventListener('error', () => errors.push(a.error?.message)); $('play').click(); await new Promise(r => setTimeout(r, 2000)); const at = a.currentTime, playing = !a.paused; $('speed').value = '1.5'; $('speed').dispatchEvent(new Event('change', { bubbles: true })); const from = a.currentTime; await new Promise(r => setTimeout(r, 1500)); const quick = (a.currentTime - from) / 1.5;
      $('play').click(); player.seek(33); await new Promise(r => setTimeout(r, 300)); const after = a.currentTime, still = a.paused; setSpeed(1); return { round: ${round}, ready, speakers, at, quick, playing, after, still, errors }`);
    const good = !r.errors.length && r.playing && r.still && r.at > 1 && r.quick > 1.2 && Math.abs(r.after - 33) < .2; if (!good) failed++; console.log(good ? 'ok ' : 'BAD', JSON.stringify(r));
  }
  assert.equal(failed, 0, `${failed} of ${rounds} failed`);
};
