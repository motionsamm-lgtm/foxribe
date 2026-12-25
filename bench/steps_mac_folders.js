// The first real start on a build Mac, with the normal Mac folders. Steps for bench/installed_test.js with WHALE_REAL_FOLDERS=1.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn, execSync } = require('child_process');
module.exports = async ({ js, until, wait, shot }) => {
  const lib = path.join(os.homedir(), 'Library'), data = path.join(lib, 'Application Support/Foxribe'), there = f => assert.ok(fs.existsSync(f), 'missing: ' + f);
  await until("$('setup').dataset.state !== 'checking'", 60000); await shot('mac-0-first-start'); console.log('state', await js("return $('setup').dataset.state + ': ' + $('setupTitle').textContent + ' / ' + $('setupText').textContent"));
  await js("store.set('speed', 1.25)"); await wait(800); there(path.join(data, 'settings.json')); there(path.join(lib, 'Caches/Foxribe')); there(path.join(lib, 'Logs/Foxribe/foxribe.log'));
  assert.ok(!fs.readdirSync(path.join(lib, 'Application Support')).some(f => /whale/i.test(f)), 'a folder with the old name'); console.log('ok  settings, cache and log are in the Mac folders');
  // Claude opens the app when it is closed
  const setup = JSON.parse((await js('return api.claudeAccess(true).then(r => r.setup.desktop)'))).mcpServers.foxribe;
  execSync('osascript -e \'tell application id "com.whalelocal.transcriber" to quit\' || pkill -x Foxribe || true', { shell: '/bin/bash' }); for (let i = 0; i < 40; i++) { try { execSync('pgrep -x Foxribe'); await wait(500); } catch { break; } }
  assert.throws(() => execSync('pgrep -x Foxribe'), 'Quit did not stop the app');
  const bridge = spawn(setup.command, setup.args, { env: { PATH: '/usr/bin:/bin', HOME: os.homedir(), ...setup.env }, stdio: ['pipe', 'pipe', 'inherit'] });
  const answer = new Promise((r, x) => { require('readline').createInterface({ input: bridge.stdout }).on('line', l => { const m = JSON.parse(l); if (m.id === 2) r(m); }); setTimeout(() => x(new Error('no answer')), 60000).unref(); });
  bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) + '\n' + JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_transcripts', arguments: {} } }) + '\n');
  const m = await answer; assert.ok(!m.result.isError, JSON.stringify(m)); bridge.kill(); console.log('ok  Quit works, and Claude opens the app again by itself'); execSync('pkill -x Foxribe || true', { shell: '/bin/bash' });
};
