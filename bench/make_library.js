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
// For the pictures in README and on the website: the newest one is a garden video with doubtful words and retakes, and there are folders.
function demo(root) {
  const ids = make(root, 12), folder = path.join(root, 'transcripts', ids[0]), result = JSON.parse(fs.readFileSync(path.join(folder, 'result.json'))), name = 'Garden video - take 1.mp4';
  // word?other = the models disagree, word?- = only one heard it, ~2.5 = silence in seconds
  const lines = ['~1 Welcome back to the balcony garden.', '~2.2 today we are planting tomatoes in small pots and', '~.6 today we are planting tomatoes in small pots and I?- will show you the soil I use', '~.9 Um. First, make a few holes in the bottom of the pot.', '~1.4 Water has to get out, or the roots will rot.', '~3.6 Next, mix one part compost with two parts potting soil.', '~1.1 Leave it in the sun for a?- about six?sick hours a day.', '~1.2 leave it in the sun for about six hours a day', '~1.6 water it every?very morning', '~1.2 see you next week']; let t = 0;
  result.chunks = lines.map(line => { const words = []; for (const w of line.split(' ')) { if (w[0] === '~') { t += Number(w.slice(1)); continue; } const [text, other] = w.split(/\?(?=[a-z-]+$)/), start = t; t += .16 + text.length * .032; words.push({ text, start: +start.toFixed(2), end: +(t - .03).toFixed(2), ...(other ? { low: true, alt: other === '-' ? '' : other } : {}) }); } return { start: words[0].start, end: words.at(-1).end, text: words.map(w => w.text).join(' '), speaker: null, words }; });
  const info = { duration: +(t + 2).toFixed(1), language: 'en', people: 'one', sourceFolder: 'Garden' }, put = (f, value) => fs.writeFileSync(path.join(folder, f), JSON.stringify(value));
  put('result.json', { ...result, ...info, text: result.chunks.map(c => c.text).join(' '), source: 'C:\\Recordings\\' + name }); put('summary.json', { ...JSON.parse(fs.readFileSync(path.join(folder, 'summary.json'))), ...info, name });
  const wav = fs.readFileSync(path.join(folder, 'audio.webm')).subarray(0, 44 + Math.round(info.duration * 8000) * 2); wav.writeUInt32LE(wav.length - 8, 4); wav.writeUInt32LE(wav.length - 44, 40); fs.writeFileSync(path.join(folder, 'audio.webm'), wav);
  const said = result.chunks.flatMap(c => c.words), rate = 20; put('waveform.json', { peaks: Buffer.from(Array.from({ length: Math.ceil(info.duration * rate) }, (_, i) => { const at = i / rate, w = said.find(x => x.start - .03 <= at && x.end + .03 >= at); return w ? Math.round(90 + 140 * Math.abs(Math.sin(at * 9.7) * Math.sin(at * 2.3 + 1))) : 5; })).toString('base64') });
  const list = [['Garden channel', [0, 3, 9]], ['Podcast', [2, 7, 11]], ['Travel films', [1, 5]]].map(([n, of], i) => ({ id: uuid('folder ' + i), name: n, open: i < 2, of }));
  fs.writeFileSync(path.join(root, 'folders.json'), JSON.stringify({ version: 1, current: list[0].id, folders: [...list.map(({ of, ...f }) => f), { id: 'claude', name: 'Claude', open: true }, { id: 'unsorted', name: 'Unsorted', open: false }], places: Object.fromEntries(list.flatMap(f => f.of.map(n => [ids[n], f.id]))) }));
}
module.exports = { make, demo };
if (require.main === module && process.argv[3] === 'demo') demo(process.argv[2]);
else if (require.main === module) { make(process.argv[2], Number(process.argv[3]) || 24); console.log('made'); }
