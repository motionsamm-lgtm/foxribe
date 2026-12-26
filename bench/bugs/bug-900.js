// Text export with times: a time over one hour must keep the zero before the minutes.
const assert = require('assert');
const M = require('../../ui/model.js');
const w = (text, start, end) => ({ text, start, end });
const result = { chunks: [
  { start: 3909, end: 3912, speaker: null, text: 'Late line.', words: [w('Late', 3909, 3910), w('line.', 3910.5, 3912)] }
] };
const lines = M.fromResult(result);
assert.equal(lines.length, 1);
assert.equal(typeof M.toTxt, 'function');
const out = M.toTxt(lines, { times: true, speakers: false });
assert(out.includes('Late line.'), 'export should contain the text');
assert(/^\[[0-9:]+\] Late line\./.test(out), 'export should start with a time in brackets');
assert(out.startsWith('[1:'), 'the time should start with the hour 1');
assert(out.startsWith('[1:05:09] ') || out.startsWith('[1:5:09] '), 'time should show 1 hour 5 minutes 9 seconds');
assert(out.startsWith('[1:05:09] '), 'BUG: a time at 1 hour 5 minutes 9 seconds is exported as ' + out.split(']')[0] + '] and the zero before the minutes is missing (expected [1:05:09])');
console.log('OK');
