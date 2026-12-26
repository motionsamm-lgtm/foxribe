// The parts of the Mac app that need no Mac: node bench/test_mac.js
const assert = require('assert'), Module = require('module'), load = Module._load;
const app = { getPath: () => '/Users/test', getVersion: () => '0.5.0' };
Module._load = (name, ...rest) => name === 'electron' ? { app, Menu: {}, net: {}, shell: {} } : load(name, ...rest);
const { newest, temporaryPlace, folders } = require('../mac/app.js'), tag = (tag_name, more) => ({ tag_name, assets: [{ name: `Foxribe-Mac-${tag_name}-arm64.dmg` }], ...more });
assert.equal(newest([tag('v0.5.0'), tag('v0.3.1'), tag('mac-v9.0.0-beta.1'), tag('mac-v9.0.0')], '0.5.0'), null);          // the same, older, and the old Mac betas
assert.deepEqual(newest([tag('v0.5.2'), tag('v0.5.10'), tag('v0.5.9')], '0.5.0'), { version: '0.5.10', url: 'https://github.com/motionsamm-lgtm/foxribe/releases/tag/v0.5.10' });
assert.equal(newest([tag('v0.6.0', { assets: [{ name: 'Foxribe-Setup-0.6.0-x64.exe' }] }), tag('v0.6.1', { assets: undefined })], '0.5.0'), null);          // a version for Windows only
assert.equal(newest([tag('v0.6.0', { draft: true }), tag('v0.6.0', { prerelease: true }), tag('v1'), tag('evil v9.9.9'), tag('v9.9.9/../x')], '0.5.0'), null); assert.equal(newest({ message: 'rate limit' }, '0.5.0'), null);
assert.ok(temporaryPlace('/private/var/folders/x/AppTranslocation/1/d/Foxribe.app/Contents/MacOS/Foxribe')); assert.ok(temporaryPlace('/Volumes/Foxribe/Foxribe.app/Contents/MacOS/Foxribe')); assert.ok(!temporaryPlace('/Applications/Foxribe.app/Contents/MacOS/Foxribe'));
assert.match(folders.data.replaceAll('\\', '/'), /^\/Users\/test\/Library\/Application Support\/Foxribe$/);
console.log('Mac parts: ok');
