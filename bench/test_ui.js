'use strict';
// node bench/test_ui.js: the language list says what the engine can really do, and no system dropdown is left.
const assert = require('assert'), fs = require('fs'), path = require('path'), root = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8');
const { LANGUAGES, BOTH } = require('../ui/languages.js');
const second = [.../QWEN = \{([\s\S]*?)\}/.exec(read('engine/transcribe.py'))[1].matchAll(/'([a-z]+)':/g)].map(m => m[1]);
assert.equal(LANGUAGES.length, 100); assert.equal(new Set(LANGUAGES.map(l => l[0])).size, 100); assert.deepEqual([...BOTH].sort(), second.sort(), '"Double-checked" is exactly what the second model knows');
for (const [code, name, own] of LANGUAGES) { assert(/^[a-z]{2,3}$/.test(code)); assert(name && own, code); assert(BOTH.has(code) || !second.includes(code)); }
assert.deepEqual(LANGUAGES.map(l => l[1]), LANGUAGES.map(l => l[1]).sort((a, b) => a.localeCompare(b, 'en')), 'A to Z'); assert(second.every(code => LANGUAGES.some(l => l[0] === code)));
for (const file of ['index.html', 'renderer.js', 'ui/reader.js', 'ui/library.js']) assert(!/<select|'select'|<datalist/.test(read(file)), file + ' has a system dropdown');
console.log('Languages and dropdowns: OK');
