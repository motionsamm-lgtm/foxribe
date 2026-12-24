// node bench/test_model.js : checks editing, search and exports without opening the app.
const assert = require('node:assert'); const M = require('../ui/model.js');
const word = (text, start, end, more) => ({ text, start, end, ...more });
const result = { chunks: [
  { start: 0, end: 2, speaker: 'Speaker 1', text: 'Hello big world.', words: [word('Hello', 0, .5), word('big', .6, 1, { low: true, alt: 'pig' }), word('world.', 1.2, 2)] },
  { start: 3, end: 5, speaker: 'Speaker 2', text: 'the the cat sat', words: [word('the', 3, 3.2), word('the', 3.4, 3.6), word('cat', 3.7, 4, { low: true, missed: 'has' }), word('sat', 4.4, 5)] }] };
let L = M.fromResult(result);
assert.equal(M.text(L[0]), 'Hello big world.');
const e = M.retext(L[0], 'Hello very big planet earth.');
assert.equal(M.text(e), 'Hello very big planet earth.'); assert.equal(e.words[2].s, .6); assert.equal(e.words[2].low, true);
assert(e.words[3].s >= 1.2 && e.words.at(-1).e <= 2.001); assert(e.words.every((w, i) => !i || w.s >= e.words[i - 1].s));
assert.equal(M.text(M.settle(L[0], L[0].words[1].g, true)), 'Hello pig world.');
const kept = M.settle(L[0], L[0].words[1].g, false); assert.equal(kept.words[1].low, undefined); assert.equal(M.text(kept), 'Hello big world.');
assert.equal(M.text(M.settleMissed(L[1], 2, "has")), 'the the cat has sat');
assert.equal(M.text(M.retext(L[1], 'the cat sat')), 'the cat sat'); assert.equal(M.retext(L[1], '  '), null);
assert.equal(M.find(L, 'THE').length, 2); assert.equal(M.find(L, 'THE', { matchCase: true }).length, 0); assert.equal(M.find(L, 'at').length, 2); assert.equal(M.find(L, 'at', { whole: true }).length, 0);
assert.equal(M.text(M.replaceHits(L, M.find(L, 'the'), 'a')[1]), 'a a cat sat');
{ // possible missing words: before the first word, after a word, speech without text
  const G = M.fromResult({ chunks: [{ start: 1, end: 3, text: 'cats sat down', words: [word('cats', 1, 1.4, { missed_before: 'the', missed_before_at: [.6, .9] }), word('sat', 1.5, 1.8, { low: true, alt: '', missed: '', missed_at: [1.9, 2.5] }), word('down', 2.6, 3)] }] })[0];
  const a = M.settleMissed(G, 0, 'the', 'before'); assert.equal(M.text(a), 'the cats sat down'); assert.equal(a.words[0].s, .6); assert.equal(a.words[1].before, undefined); assert.equal(a.words[2].missed, '');
  assert.equal(M.text(M.settleMissed(G, 1, 'up and', 'missed')), 'cats sat up and down'); assert.equal(M.text(M.settleMissed(G, 1, '', 'missed')), 'cats sat down');
  const r = M.settle(G, G.words[1].g, true); assert.equal(M.text(r), 'cats down'); assert.equal(r.words[0].missed, '');       // the mark survives the removed word
  const typed = M.retext(G, 'the cats sat down'); assert.equal(typed.words[1].before, undefined); assert.equal(typed.words[2].missed, '');
}
const long = M.fromResult({ chunks: [{ start: 0, end: 20, text: Array.from({ length: 40 }, (_, i) => 'word' + i).join(' ') }] });
for (const o of [{ maxChars: 20, maxLines: 1 }, { maxWords: 3 }, { maxChars: 32, maxLines: 2 }]) {
  const cues = M.captions(long, o);
  assert.equal(cues.flatMap(c => c.words).length, 40);
  cues.forEach((c, i) => { assert(c.end > c.start); if (i) assert(c.start >= cues[i - 1].end - 1e-6);
    if (o.maxWords) assert(c.words.length <= o.maxWords); if (o.maxChars) assert(c.rows.every(r => r.length <= o.maxChars)); assert(c.rows.length <= (o.maxLines || 2)); });
}
assert.match(M.toSrt(L, {}, true), /^1\n00:00:00,000 --> 00:00:02,150\nSpeaker 1: Hello big world\.\n\n2\n/);
assert.equal(M.toTxt(L, { times: true }).split('\n')[1], '[0:03] Speaker 2: the the cat sat');
assert.equal(JSON.parse(M.toJson(L)).segments[1].words[1].start, 3.4);
// Word times: typed words are marked as guesses until measured, and an export never has a word without length or out of order.
{
  const w = (text, start, end) => ({ text, start, end }), [line] = M.fromResult({ chunks: [{ start: 0, end: 3, words: [w('a', 0, .5), w('b', .5, .5), w('c', .5, 1), w('d', .95, 1.4)] }] });
  const typed = M.retext(line, 'a b new c d'); assert(M.guessed([typed]) && !M.guessed([line])); assert.equal(typed.words.filter(x => x.est).length, 1);
  const timed = M.retimed([typed], [[9, 9], [9, 9], [.6, .7], [9, 9], [9, 9]]); assert(!M.guessed(timed)); assert.deepEqual(timed[0].words.map(x => x.s), [0, .5, .6, .5, .95]);
  const words = lines => JSON.parse(M.toJson(lines)).segments.flatMap(x => x.words); assert(words([typed]).some(x => x.estimated)); assert(!words(timed).some(x => x.estimated));
  words([line]).forEach((x, i, all) => assert(x.end > x.start && (!i || x.start >= all[i - 1].end)));
  const old = [{ ...typed, words: typed.words.map(({ est, ...x }) => x) }]; assert.deepEqual(M.markGuesses(old, [line])[0].words.map(x => Boolean(x.est)), [false, false, true, false, false]);
}
console.log('model tests passed');
