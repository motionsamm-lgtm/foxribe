// The real update on Windows, on a build machine only: install the published version, fill it with a made-up library, let it find, download
// and install the new version by itself from this computer, and compare every transcript, name and setting.
//   node bench/win_update.js <old installer> <folder with the new installer and latest.yml> [allusers]
if (process.env.GITHUB_ACTIONS !== 'true') { console.error('Only for a build machine: it installs Foxribe.'); process.exit(1); }
const fs = require('fs'), path = require('path'), http = require('http'), { spawn, execFileSync } = require('child_process'), assert = require('assert');
const [old, files] = process.argv.slice(2, 4).map(p => path.resolve(p)), everyone = process.argv[4] === 'allusers', wait = ms => new Promise(r => setTimeout(r, ms)), port = 8099, wanted = require('../package.json').version;
const ps = code => execFileSync('powershell', ['-NoProfile', '-Command', code], { encoding: 'utf8' }).trim();
const find = (root, name, deep) => { let out = []; for (const e of (() => { try { return fs.readdirSync(root, { withFileTypes: true }); } catch { return []; } })()) { const p = path.join(root, e.name); if (e.name === name) out.push(p); else if (e.isDirectory() && deep) out = out.concat(find(p, name, deep - 1)); } return out; };
const steps = (exe, step, data) => new Promise((ok, no) => { let out = ''; const c = spawn(process.execPath, [path.join(__dirname, 'installed_test.js'), exe, process.env.RUNNER_TEMP, path.join(__dirname, step === 'first' ? 'steps_win_first.js' : 'steps_mac_update.js')], { env: { ...process.env, WHALE_REAL_FOLDERS: '1', STEP: step, DATA: data || '' } });
  for (const s of [c.stdout, c.stderr]) s.on('data', d => { out += d; process.stdout.write(d); }); c.on('exit', () => /STEPS OK/.test(out) ? ok() : no(new Error('The step "' + step + '" failed.'))); });
const version = exe => ps(`(Get-Item '${exe}').VersionInfo.ProductVersion`), running = () => ps('@(Get-Process Foxribe -ErrorAction SilentlyContinue).Count') !== '0';
const stop = async () => { ps('Get-Process Foxribe -ErrorAction SilentlyContinue | Stop-Process -Force; exit 0'); await wait(2500); };

(async () => {
  if (path.basename(old).includes(`-${wanted}-`)) { console.log('UPDATE OK (nothing to do: this version is the published one)'); process.exit(0); }
  await new Promise((ok, no) => { const c = spawn(old, everyone ? ['/S', '/allusers'] : ['/S'], { stdio: 'ignore' }); c.on('exit', code => code ? no(new Error('the installer ended with ' + code)) : ok()); c.on('error', no); setTimeout(() => no(new Error('the installer never ended')), 300000).unref(); });
  const exe = [process.env.LOCALAPPDATA, process.env.ProgramFiles].flatMap(r => find(r, 'Foxribe.exe', 4)).filter(p => !/\\Temp\\/i.test(p))[0]; assert(exe, 'the old version was not installed'); assert.equal(exe.startsWith(process.env.ProgramFiles), everyone, 'installed in the wrong place: ' + exe);
  await wait(3000); await stop(); console.log('installed', version(exe).slice(0, 5), 'in', path.dirname(exe).replace(process.env.USERPROFILE, '~'));
  await steps(exe, 'first'); const mark = [process.env.APPDATA, path.join(process.env.LOCALAPPDATA, 'WhaleLocal')].flatMap(r => find(r, 'whale-data.json', 4)); assert.equal(mark.length, 1, 'one data folder expected: ' + mark); const data = path.dirname(mark[0]);
  console.log('data folder', data.replace(process.env.USERPROFILE, '~')); require('./make_library.js').make(data, 60); await steps(exe, 'before', data);

  // The same update as from GitHub, only the address is this computer
  const asked = [], server = http.createServer((q, a) => {
    const name = path.basename(new URL(q.url, 'http://x').pathname), file = path.join(files, name); asked.push(name); if (!fs.existsSync(file)) { a.writeHead(404); return a.end(); }
    const size = fs.statSync(file).size, m = /^bytes=(\d+)-(\d+)$/.exec(q.headers.range || '');
    if (m) { a.writeHead(206, { 'content-range': `bytes ${m[1]}-${m[2]}/${size}`, 'content-length': m[2] - m[1] + 1 }); fs.createReadStream(file, { start: +m[1], end: +m[2] }).pipe(a); } else { a.writeHead(200, { 'content-length': size }); fs.createReadStream(file).pipe(a); }
  }).listen(port, '127.0.0.1');
  const place = path.join(path.dirname(exe), 'resources/app-update.yml'), cache = /updaterCacheDirName:.*/.exec(fs.readFileSync(place, 'utf8'))?.[0] || ''; fs.writeFileSync(place, `provider: generic\nurl: http://127.0.0.1:${port}/\n${cache}\n`);
  const app = spawn(exe, [], { stdio: 'ignore', detached: true }); app.unref(); const began = Date.now(); let done = false;
  while (Date.now() - began < 420000 && !done) { await wait(3000); try { done = version(exe).startsWith(wanted) && running(); } catch {} }
  if (!done) { try { fs.mkdirSync('logs/shots', { recursive: true }); ps("Add-Type -A System.Windows.Forms,System.Drawing; $b=[Windows.Forms.SystemInformation]::VirtualScreen; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save((Join-Path (Get-Location) 'logs/shots/win-update-stuck.png'))"); } catch {} }
  assert(done, 'it did not update itself; it asked for: ' + asked.join(', ')); console.log(`ok  updated itself to ${version(exe).slice(0, 5)} and opened again, after ${Math.round((Date.now() - began) / 1000)} s`);
  await wait(6000); await stop(); server.close(); server.closeAllConnections(); await steps(exe, 'after', data); console.log('UPDATE OK'); process.exit(0);
})().catch(e => { console.log('UPDATE FAILED', e.message); process.exit(1); });
