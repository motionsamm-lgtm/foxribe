'use strict';
// Connects Foxribe to Claude Code and the Claude desktop app from Settings, and takes the connection out again.
// The user's config is backed up first, only our own entry is touched, and a file we cannot read is left alone.
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const NAME = 'foxribe', OLD = 'whale-local', exists = file => fs.promises.stat(file).then(() => true, () => false);

module.exports = ({ command, args, env, home = os.homedir(), appData = process.env.APPDATA || '', local = process.env.LOCALAPPDATA || '', configHome = process.env.CLAUDE_CONFIG_DIR, search = process.env.PATH || '', now = Date.now, mac = process.platform === 'darwin' }) => {
  const here = mac ? 'this Mac' : 'this PC';
  const entry = { command, args, env };
  // A connection made before the app was renamed keeps its name, so what people wrote around it still works.
  const nameIn = config => config.mcpServers?.[OLD] ? OLD : NAME, ours = config => config.mcpServers?.[nameIn(config)];
  const same = found => Boolean(found) && found.command === command && JSON.stringify(found.args) === JSON.stringify(args);
  const codeFile = configHome ? path.join(configHome, '.claude.json') : path.join(home, '.claude.json');

  // ---- Where they are ----
  async function codeProgram() {
    if (mac) {            // an app that was opened from the Dock does not know the terminal's folders
      const node = path.join(home, '.nvm', 'versions', 'node'), versions = (await fs.promises.readdir(node).catch(() => [])).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
      for (const place of [path.join(home, '.local', 'bin'), path.join(home, '.claude', 'local'), ...search.split(':').filter(Boolean), '/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.npm-global', 'bin'), ...versions.map(v => path.join(node, v, 'bin'))]) if (await exists(path.join(place, 'claude'))) return path.join(place, 'claude');
      return null;
    }
    const places = [path.join(home, '.local', 'bin'), ...search.split(path.delimiter).filter(Boolean), path.join(appData, 'npm')];
    for (const name of ['claude.exe', 'claude.cmd']) for (const place of places) if (await exists(path.join(place, name))) return path.join(place, name);
    return null;
  }
  // The version from the Microsoft Store keeps its settings in a folder of its own.
  async function desktopFiles() {
    if (mac) { const folder = path.join(home, 'Library', 'Application Support', 'Claude'); return await exists(folder) ? [path.join(folder, 'claude_desktop_config.json')] : []; }
    const out = []; if (appData && await exists(path.join(appData, 'Claude'))) out.push(path.join(appData, 'Claude'));
    const packages = path.join(local, 'Packages');
    for (const name of await fs.promises.readdir(packages).catch(() => [])) if (/^Claude_/i.test(name)) { const folder = path.join(packages, name, 'LocalCache', 'Roaming', 'Claude'); if (await exists(folder)) out.push(folder); }
    return out.map(folder => path.join(folder, 'claude_desktop_config.json'));
  }
  async function readConfig(file) {
    let text; try { text = await fs.promises.readFile(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
    if (!text.trim()) return {};
    let data; try { data = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { data = null; }
    if (!data || typeof data !== 'object' || Array.isArray(data) || (data.mcpServers !== undefined && (typeof data.mcpServers !== 'object' || !data.mcpServers || Array.isArray(data.mcpServers)))) throw new Error(`Claude's settings file could not be read, so nothing was changed: ${file}. Open it in Claude (Settings, Developer, Edit config) and correct it, then try again.`);
    return data;
  }
  async function backUp(file) {
    if (!await exists(file)) return null;
    const copy = `${file}.foxribe-backup-${now()}`; await fs.promises.copyFile(file, copy, fs.constants.COPYFILE_EXCL); return copy;
  }

  async function status() {
    const program = await codeProgram(), files = await desktopFiles(), entries = [];
    for (const file of files) entries.push(await readConfig(file).then(ours, () => null));
    const code = await readConfig(codeFile).then(ours, () => null);
    return { code: { found: Boolean(program), on: same(code), old: Boolean(code) && !same(code) }, desktop: { found: files.length > 0, on: files.length > 0 && entries.every(same), old: entries.some(e => e && !same(e)) } };
  }

  // ---- Claude Code: through its own command, because it changes this file itself while it runs ----
  function run(program, list) {
    return new Promise((resolve, reject) => {
      const shell = /\.cmd$/i.test(program), quote = s => `"${s}"`;
      if (shell && [program, ...list].some(s => /["%!^&|<>]/.test(s))) return reject(new Error('The path of Foxribe has a character that cannot be passed on. Copy the command and run it yourself.'));
      const settings = { windowsHide: true, cwd: home, env: { ...process.env, ...(configHome ? { CLAUDE_CONFIG_DIR: configHome } : {}) } };
      if (mac) settings.env.PATH = [path.dirname(program), search, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].filter(Boolean).join(':');      // a copy from npm needs node
      const child = shell ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${[program, ...list].map(quote).join(' ')}"`], { ...settings, windowsVerbatimArguments: true }) : spawn(program, list, settings);
      let said = ''; for (const stream of [child.stdout, child.stderr]) stream.on('data', d => { said = (said + d).slice(-2000); });
      const timer = setTimeout(() => child.kill(), 60000);
      child.once('error', reject); child.once('close', code => { clearTimeout(timer); code === 0 ? resolve(said) : reject(new Error(said.trim().split('\n').at(-1) || 'Claude Code did not answer.')); });
    });
  }
  async function code(on) {
    const program = await codeProgram(); if (!program) throw new Error(`Claude Code was not found on ${here}. Install it first, or copy the command and run it where Claude Code is.`);
    const config = await readConfig(codeFile), name = nameIn(config), had = ours(config), backup = await backUp(codeFile);
    if (had) await run(program, ['mcp', 'remove', name, '--scope', 'user']);
    if (on) await run(program, ['mcp', 'add', name, '--scope', 'user', ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), '--', command, ...args]);
    const after = (await readConfig(codeFile)).mcpServers?.[name];
    if (on ? !same(after) : after) throw new Error('Claude Code did not keep the change. Copy the command and run it in a terminal instead.');
    return { backup };
  }

  // ---- Claude desktop app: only our entry in its settings file ----
  async function desktop(on) {
    const files = await desktopFiles(); if (!files.length) throw new Error(`The Claude desktop app was not found on ${here}. Install it and open it once, then try again.`);
    const configs = []; for (const file of files) configs.push(await readConfig(file));         // read all first: nothing changes when one is unreadable
    let backup = null;
    for (const [i, file] of files.entries()) {
      const config = configs[i], name = nameIn(config), servers = { ...config.mcpServers }; if (on ? same(servers[name]) : !servers[name]) continue;
      if (on) servers[name] = entry; else delete servers[name];
      backup = await backUp(file); const temporary = `${file}.${now()}.tmp`;
      try { await fs.promises.writeFile(temporary, JSON.stringify({ ...config, mcpServers: servers }, null, 2), { flag: 'wx' }); await fs.promises.rename(temporary, file); }
      finally { await fs.promises.rm(temporary, { force: true }).catch(() => {}); }
      if (on !== same((await readConfig(file)).mcpServers?.[name])) throw new Error('Claude did not keep the change. Close the Claude app completely, then try again.');
    }
    return { backup };
  }
  return { status, set: (which, on) => which === 'code' ? code(on) : desktop(on) };
};
