// node bench/test_cuts.js : the cut list, the joints and the Premiere file, without sound.
const assert = require('node:assert'), C = require('../claude/cuts.js'), M = require('../ui/model.js');
// "word" .3 s each, "|" a clear pause, "||" a long one
const make = text => { let t = 0; const words = []; for (const x of text.split(' ')) { if (x === '|') t += .5; else if (x === '||') t += 2; else { words.push({ text: x, start: t, end: t + .25 }); t += .3; } } return M.fromResult({ chunks: [{ start: 0, end: t, words }] }); };
const left = (text, wanted = ['recommended'], more = {}) => { const p = C.find(make(text), { language: 'en', ...more }), chosen = C.choose(p.cuts, wanted), gone = new Set(); for (const c of p.cuts) if (chosen.has(c.n) && c.kind !== 'pause') for (let i = c.first; i <= c.last; i++) gone.add(i); return p.words.filter((_, i) => !gone.has(i)).map(w => w.t).join(' '); };
const same = (text, want) => assert.equal(left(text), want);
same('Start with the customer. | Start with the customer. | Then sell.', 'Start with the customer. Then sell.');
same('The secret is to start | the secret is to listen first. Okay.', 'the secret is to listen first. Okay.');
same('Your first month is completely | sorry let me do that again | Your first month is completely free.', 'Your first month is completely free.');
same('We we need the the plan.', 'we need the plan.'); same('So um we uh start now.', 'So we start now.');
for (const kept of ['We want speed. We want quality. We want both.', 'It was very very good.', 'No, no, that is wrong.', 'It gets better and better every day.', 'Call one one two now.', 'I know that he had had enough.']) same(kept, kept);
same('This plan covers everything you need. | This plan covers', 'This plan covers everything you need.');
// Long pauses are shortened, a pause with a voice in it is only a maybe
const pausing = make('One two. || Three four.'), p = C.find(pausing, { language: 'en' }); assert.deepEqual(p.cuts.map(c => [c.kind, c.sure]), [['pause', true]]);
pausing[0].words[1].missed = ''; assert.equal(C.find(pausing, { language: 'en' }).cuts[0].sure, false);
// Choosing
assert.deepEqual([...C.choose([{ n: 1, sure: true }, { n: 2 }, { n: 3 }], [1, '2-3'])], [1, 2, 3]); for (const bad of [['4'], ['3-1'], ['all'], [0], [{}]]) assert.equal(C.choose([{ n: 1 }, { n: 2 }, { n: 3 }], bad), null);
// Joints never reach into a kept word
const q = C.find(make('We we start um now. || Go go home.'), { language: 'en' }), joints = C.joints(q, C.choose(q.cuts, ['recommended']), 12);
for (const j of joints) { if (j.out) assert(j.out[0] >= q.words[j.before].e - .031 && j.out[2] >= j.out[0] && j.out[2] <= j.out[1] + .021, 'out'); if (j.in) assert(j.in[1] <= q.words[j.after].s + .021 && j.in[0] >= (j.before < 0 ? 0 : q.words[j.before].e - .031), 'in'); }
assert.deepEqual(C.pieces([{ ok: true, out: 0, in: 10 }, { ok: false, out: 20, in: 30 }, { ok: true, out: 50, in: 60 }], 100), [[10, 50], [60, 100]]);
// Premiere file
const xml = C.premiere({ file: 'F:\\Raw & cut\\Müller 1.mp4', name: 'a & b', media: { fps: [24000, 1001], frames: 100, width: 1920, height: 1080, audio: [2], rate: 48000 }, kept: [[10, 50], [60, 100]] });
assert.match(xml, /<pathurl>file:\/\/localhost\/F:\/Raw%20%26%20cut\/M%C3%BCller%201\.mp4<\/pathurl>/); assert.match(xml, /<timebase>24<\/timebase><ntsc>TRUE/); assert.match(xml, /<start>40<\/start><end>80<\/end><in>60<\/in><out>100<\/out>/); assert.equal(xml.split('<clipitem ').length, 5);
// Check
const row = text => text.split(' ').map((t, i) => ({ t, k: C.key(t), at: i, joint: i === 2 }));
assert.deepEqual(C.compare(row('we start every day now'), row('We start everyday now.')), []); assert.equal(C.compare(row('we start now again'), row('we start again'))[0].near, true); assert.equal(C.compare(row('a b c d e f'), row('a b c d e e f'))[0].extra, 'e');
console.log('cut list tests passed');
