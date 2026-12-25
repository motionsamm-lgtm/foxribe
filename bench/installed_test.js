// Drives an installed (packaged) copy of the app, kept apart from the real one by its own data folders:
//   node bench/installed_test.js <app.exe> <folder for its data> <steps file>
// WHALE_REAL_FOLDERS=1 uses the app's normal folders. Only on a build machine, never on a computer where Foxribe is in use.
// The steps file exports async ({ js, until, shot, wait, restart }) => {}.
const { spawn } = require('child_process'), fs = require('fs'), path = require('path');
const [exe, folder, steps] = process.argv.slice(2).map(p => path.resolve(p));
const shots = path.join(__dirname, '../logs/shots'), port = 9377, wait = ms => new Promise(r => setTimeout(r, ms));
const real = process.env.WHALE_REAL_FOLDERS === '1' && process.env.GITHUB_ACTIONS === 'true';
fs.mkdirSync(shots, { recursive: true });
let child, socket, next = 1; const replies = new Map();
const send = (method, params = {}) => new Promise((resolve, reject) => { replies.set(next, [resolve, reject]); socket.send(JSON.stringify({ id: next++, method, params })); });
async function start() {
  const env = real ? { ...process.env } : { ...process.env, WHALE_USERDATA: path.join(folder, 'data'), WHALE_HOME: process.env.WHALE_HOME || path.join(folder, 'home'), HF_HOME: process.env.HF_HOME || path.join(folder, 'no-cache'), WHALE_HIDDEN: process.env.WHALE_HIDDEN ?? '1' };
  child = spawn(exe, [`--remote-debugging-port=${port}`], { env, stdio: 'ignore' });
  let page; for (let i = 0; i < 100 && !page; i++) { await wait(300); page = await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json()).then(l => l.find(t => t.type === 'page' && t.url.endsWith('index.html'))).catch(() => null); }
  if (!page) throw new Error('The app did not open.');
  socket = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r, x) => { socket.onopen = r; socket.onerror = x; });
  socket.onmessage = m => { const d = JSON.parse(m.data), reply = replies.get(d.id); if (reply) { replies.delete(d.id); d.error ? reply[1](new Error(d.error.message)) : reply[0](d.result); } else if (d.method === 'Runtime.exceptionThrown') console.log('PAGE ERROR', d.params.exceptionDetails.exception?.description); };
  await send('Runtime.enable'); await wait(800);
}
async function stop() { await Promise.race([send('Browser.close').catch(() => {}), wait(1500)]); for (let i = 0; i < 50 && child.exitCode === null; i++) await wait(100); if (child.exitCode === null) child.kill(); }
const js = async code => { const r = await send('Runtime.evaluate', { expression: `(async()=>{${code}})()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
const until = async (code, ms = 60000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(300)) if (await js(`return Boolean(${code})`)) return true; throw new Error('Timed out: ' + code); };
// A hidden window may never answer, so a picture is optional.
const shot = async name => { await wait(300); const r = await Promise.race([send('Page.captureScreenshot').catch(() => null), wait(4000)]); if (r) fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from(r.data, 'base64')); else console.log('no picture of a hidden window:', name); };
start().then(() => require(steps)({ js, until, shot, wait, folder, restart: async () => { await stop(); await start(); } })).then(() => console.log('STEPS OK'), e => { console.log('STEPS FAILED', e.message); process.exitCode = 1; }).finally(stop).finally(() => process.exit());
