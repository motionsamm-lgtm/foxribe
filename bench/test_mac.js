// The parts of the Mac app that need no Mac: node bench/test_mac.js
const assert = require('assert'), Module = require('module'), load = Module._load;
const app = { getPath: () => '/Users/test', getVersion: () => '0.4.0-beta.1' };
Module._load = (name, ...rest) => name === 'electron' ? { app, Menu: {}, net: {}, shell: {} } : load(name, ...rest);
const { newest, temporaryPlace, folders } = require('../mac/app.js'), tag = (tag_name, more) => ({ tag_name, ...more });
assert.equal(newest([tag('v0.3.1'), tag('v9.0.0'), tag('mac-v0.4.0-beta.1')], '0.4.0-beta.1'), null);          // Windows versions never count
assert.deepEqual(newest([tag('v0.5.0'), tag('mac-v0.4.0-beta.2'), tag('mac-v0.4.0-beta.10'), tag('mac-v0.4.0-beta.9')], '0.4.0-beta.1'),
  { version: '0.4.0-beta.10', url: 'https://github.com/motionsamm-lgtm/foxribe/releases/tag/mac-v0.4.0-beta.10' });
assert.equal(newest([tag('mac-v0.4.0')], '0.4.0-beta.10').version, '0.4.0'); assert.equal(newest([tag('mac-v0.4.0-beta.10')], '0.4.0'), null);
assert.equal(newest([tag('mac-v0.5.0', { draft: true }), tag('mac-v1'), tag('evil mac-v9.9.9')], '0.4.0'), null); assert.equal(newest({ message: 'rate limit' }, '0.4.0'), null);
assert.ok(temporaryPlace('/private/var/folders/x/AppTranslocation/1/d/Foxribe.app/Contents/MacOS/Foxribe')); assert.ok(temporaryPlace('/Volumes/Foxribe/Foxribe.app/Contents/MacOS/Foxribe')); assert.ok(!temporaryPlace('/Applications/Foxribe.app/Contents/MacOS/Foxribe'));
assert.match(folders.data.replaceAll('\\', '/'), /^\/Users\/test\/Library\/Application Support\/Foxribe$/);
console.log('Mac parts: ok');
