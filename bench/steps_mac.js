// The finished Mac app from start to trim, through the same connection Claude uses. Steps for bench/installed_test.js, on a build Mac:
//   WHALE_CLIPS=<folder from made_up.py clips> node bench/installed_test.js Foxribe.app/Contents/MacOS/Foxribe <folder> bench/steps_mac.js
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn, execSync } = require('child_process');
module.exports = async ({ js, until, shot, wait, restart }) => {
  const clips = process.env.WHALE_CLIPS, home = process.env.WHALE_CLAUDE_HOME, engines = () => { try { return execSync('pgrep -fl whale-engine').toString().trim(); } catch { return ''; } };
  assert.equal(await js('return document.documentElement.classList.contains("mac")'), true);
  assert.ok(!/this PC|Ctrl\+/.test(await js('return document.body.textContent + [...document.querySelectorAll("[title]")].map(n => n.title).join()')), 'Windows words left');
  await until("$('setup').hidden || $('setup').dataset.state === 'card'", 60000); await shot('mac-1-home'); console.log('ok  the window opens, the models are found');

  // Claude: desktop app settings in a made-up home, then the exact command from those settings
  fs.mkdirSync(path.join(home, 'Library/Application Support/Claude'), { recursive: true });
  await js('return api.claudeAccess(true).then(() => 1)'); await js('return api.claudeConnect({ which: "desktop", on: true }).then(() => 1)');
  const { command, args, env } = JSON.parse(fs.readFileSync(path.join(home, 'Library/Application Support/Claude/claude_desktop_config.json'), 'utf8')).mcpServers.foxribe;
  const bridge = spawn(command, args, { env: { PATH: '/usr/bin:/bin', HOME: os.homedir(), ...env }, stdio: ['pipe', 'pipe', 'inherit'] }), open = new Map(); let n = 0;
  require('readline').createInterface({ input: bridge.stdout }).on('line', l => { const m = JSON.parse(l); open.get(m.id)?.(m); });
  const rpc = (method, params) => new Promise(r => { open.set(++n, r); bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n'); });
  const call = async (name, a = {}) => { const m = await rpc('tools/call', { name, arguments: a }); assert.ok(!m.error && !m.result.isError, JSON.stringify(m)); return m.result.content[0].text; };
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.match(await call('list_transcripts'), /./); console.log('ok  Claude reaches the app with the saved settings');

  const finished = async () => { for (let i = 0; i < 40; i++) { const t = await call('jobs', { wait: 50 }); if (t.split('\n').filter(l => /^\w+  /.test(l)).every(l => /: (done|failed|cancelled)/.test(l))) return t; } throw new Error('Not finished: ' + await call('jobs')); };
  await call('transcribe', { paths: [path.join(clips, 'retakes.wav')], quality: 'best', language: 'en' }); await until("jobs.some(j => j.state === 'running')", 30000); await wait(1500); await shot('mac-2-working');
  const said = await finished(); assert.ok(!/: failed/.test(said), said);
  const id = await js('return api.listTranscripts().then(l => l.find(t => t.name === "retakes.wav").id)');
  const text = await call('read_transcript', { id }); assert.match(text, /mistake/i); assert.match(text, /weeks/i); console.log('ok  transcribed from Claude:', text.split('\n').slice(-2).join(' / ').slice(0, 300));
  await js(`return openTranscript('${id}').then(() => 1)`); await wait(1500); await shot('mac-3-transcript');
  // Wait until the file is loaded: a busy build Mac can be slow. Without any output device the player still has to read and play it.
  const sound = await js(`const a = $('audio'); for (let i = 0; i < 50 && a.readyState < 3; i++) await new Promise(r => setTimeout(r, 100));
    const speakers = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audiooutput').length; if (!speakers) await a.setSinkId({ type: 'none' });
    $('play').click(); await new Promise(r => setTimeout(r, 2500)); const now = a.currentTime; $('play').click(); player.seek(5); await new Promise(r => setTimeout(r, 500));
    return { speakers, ready: a.readyState, error: a.error?.message, length: a.duration, now, after: player.time, wave: Boolean(player.peaks) }`);
  console.log('playback', JSON.stringify(sound)); assert.ok(!sound.error && sound.length > 10 && sound.now > .3 && Math.abs(sound.after - 5) < .2 && sound.wave, 'no playback'); console.log('ok  the recording plays');

  const out = path.join(os.tmpdir(), 'foxribe export ü'); fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out);
  await call('export_transcript', { id, formats: ['txt', 'srt', 'json'], folder: out }); const files = fs.readdirSync(out).sort(); assert.deepEqual(files.map(f => path.extname(f)), ['.json', '.srt', '.txt']);
  assert.match(fs.readFileSync(path.join(out, files[1]), 'utf8'), /00:00:\d\d,\d{3} --> /); console.log('ok  exported', files.length, 'files');

  const list = await call('cut_list', { id, pause: .8 }), plan = /^Cut list (\w+) for/.exec(list)?.[1]; assert.ok(plan, list);
  await call('make_trim', { id, plan, approved: ['recommended'], folder: out }); const trimmed = await finished(); assert.ok(!/: failed/.test(trimmed), trimmed);
  const xml = fs.readdirSync(out).find(f => f.endsWith('.xml')), body = fs.readFileSync(path.join(out, xml), 'utf8'); const url = /<pathurl>([^<]+)<\/pathurl>/.exec(body)[1];
  const back = decodeURIComponent(url.replaceAll('&amp;', '&').replace(/^file:\/\/(localhost)?/, '')); assert.ok(fs.existsSync(back), url); execSync(`xmllint --noout "${path.join(out, xml)}"`); console.log(execSync(`python3 "${path.join(__dirname, 'check_premiere.py')}" "${path.join(out, xml)}" --media`).toString().trim()); console.log('ok  trimmed; the Premiere file points to the recording');

  // Stopping must leave nothing running
  await call('transcribe', { paths: [path.join(clips, 'pauses.wav')], quality: 'best', language: 'en' }); await until("jobs.some(j => j.state === 'running')", 30000); await wait(6000); assert.ok(engines(), 'the engine should run now');
  await js("cancel(jobs.find(j => j.state === 'running'))"); await until("!jobs.some(j => j.state === 'running')", 30000); await wait(1500); assert.equal(engines(), ''); console.log('ok  cancelled, nothing left running');
  bridge.kill(); await restart(); assert.equal(await js('return api.listTranscripts().then(l => l.length)'), 1); console.log('ok  the transcript is still there after a restart');
  const log = fs.readFileSync(path.join(process.env.WHALE_LOG_FOLDER, 'foxribe.log'), 'utf8'); assert.match(log, /macOS/); assert.match(log, /done in/); assert.ok(!/retakes|mistake/i.test(log), 'private words in the log'); console.log(log.trim().split('\n').slice(0, 8).join('\n'));
};
