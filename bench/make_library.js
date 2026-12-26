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
  // The three newest can be played: a hum that rises and falls, and its waveform.
  const rate = 8000, seconds = 70, wav = Buffer.alloc(44 + rate * seconds * 2); wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(rate * seconds * 2, 40);
  for (let i = 0; i < rate * seconds; i++) { const t = i / rate; wav.writeInt16LE(Math.round(6000 * Math.sin(1131 * t) * (.55 + .45 * Math.sin(10.7 * t))), 44 + i * 2); }
  for (const id of ids.slice(0, 3)) {
    const folder = path.join(root, 'transcripts', id); fs.writeFileSync(path.join(folder, 'audio.webm'), wav);
    fs.writeFileSync(path.join(folder, 'waveform.json'), JSON.stringify({ peaks: Buffer.from(Array.from({ length: 1400 }, (_, i) => { const t = i / 20; return Math.round(30 + 190 * Math.abs(Math.sin(t * 5.3)) * (.35 + .65 * Math.abs(Math.sin(t * .71))) * (Math.sin(t * 1.13) > -.72 ? 1 : .06)); })).toString('base64') }));
  }
  return ids;
}
module.exports = { make };
if (require.main === module) { make(process.argv[2], Number(process.argv[3]) || 24); console.log('made'); }
