'use strict';
// node bench/make_library.js <folder> [how many]: a made-up library for tests and screenshots. Nothing in it is real.
const fs = require('fs'), path = require('path'), { createHash } = require('crypto');
const names = ['Morning show pilot', 'Harbour walk voiceover', 'Bakery interview', 'Garden podcast 12', 'City bike advert', 'Lighthouse story', 'Coffee tasting', 'Trail running vlog', 'Museum guide', 'Pottery class', 'Night train', 'Beekeeper talk'];
const text = ['So the first thing I noticed was how quiet the harbour is before six.', 'We bake everything here, and the ovens never really cool down.', 'If you only change one habit this month, change the way you start your day.', 'And that is the part nobody tells you about.', 'Let me show you how we set it up.', 'It took us three tries to get the colour right.'];
const uuid = n => createHash('sha256').update('made up ' + n).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*/, '$1-$2-$3-$4-$5');
function make(root, many = 24, now = Date.now()) {
  const ids = [];
  for (let n = 0; n < many; n++) {
    const id = uuid(n), folder = path.join(root, 'transcripts', id), created = now - (n < 3 ? n * 36e5 : n * 9.3 * 36e5), claude = n % 6 === 4; let t = 0; fs.mkdirSync(folder, { recursive: true }); ids.push(id);
    const chunks = Array.from({ length: 14 }, (_, i) => { const start = t, words = text[(n + i) % text.length].split(' ').map((w, k) => { const s = t; t += .28 + w.length * .03; return { text: w, start: +s.toFixed(2), end: +(t - .04).toFixed(2), ...((k + i + n) % 23 === 5 ? { low: true, alt: 'there' } : {}) }; }); t += .5; return { start, end: +(t - .5).toFixed(2), text: words.map(w => w.text).join(' '), speaker: n % 3 ? null : `Speaker ${i % 2 + 1}`, words }; });
    const name = `${names[n % names.length]}${n >= names.length ? ' ' + (Math.floor(n / names.length) + 1) : ''}.mp4`, common = { id, created, sourceFolder: ['Shoot A', 'Shoot B', 'Audio'][n % 3], duration: +t.toFixed(1), language: ['en', 'en', 'de', 'hi'][n % 4], mode: 'whale', people: n % 3 ? 'one' : 'several' };
    fs.writeFileSync(path.join(folder, 'result.json'), JSON.stringify({ ...common, text: chunks.map(c => c.text).join(' '), chunks, source: 'C:\\Recordings\\' + name, names: '' }));
    fs.writeFileSync(path.join(folder, 'summary.json'), JSON.stringify({ ...common, name, ...(claude ? { by: 'claude' } : {}) }));
  }
  // The three newest can be played: a hum that rises and falls (needs ffmpeg), and its waveform.
  const { spawnSync } = require('child_process');
  for (const id of ids.slice(0, 3)) {
    const folder = path.join(root, 'transcripts', id), made = spawnSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.2*sin(2*PI*180*t)*(0.55+0.45*sin(2*PI*1.7*t))*(0.6+0.4*sin(2*PI*0.23*t))':d=70:s=16000", '-c:a', 'libopus', '-b:a', '24k', path.join(folder, 'audio.webm')]); if (made.status !== 0) break;
    fs.writeFileSync(path.join(folder, 'waveform.json'), JSON.stringify({ peaks: Buffer.from(Array.from({ length: 1400 }, (_, i) => { const t = i / 20; return Math.round(30 + 190 * Math.abs(Math.sin(t * 5.3)) * (.35 + .65 * Math.abs(Math.sin(t * .71))) * (Math.sin(t * 1.13) > -.72 ? 1 : .06)); })).toString('base64') }));
  }
  return ids;
}
module.exports = { make };
if (require.main === module) { make(process.argv[2], Number(process.argv[3]) || 24); console.log('made'); }
