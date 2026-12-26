// Connecting to Claude from Settings must keep everything else in the user's config. Uses made-up homes; the real one is never touched.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), connect = require('../claude/connect.js');
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'whale connect ü ')), write = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const tool = { command: 'C:\\Program Files\\Foxribe\\Foxribe.exe', args: ['C:\\Program Files\\Foxribe\\resources\\app.asar\\claude\\bridge.js', 'C:\\Users\\Zoë Test\\claude.json'], env: { ELECTRON_RUN_AS_NODE: '1' } };
const onMac = process.platform === 'darwin', settings = (home, mac) => path.join(home, mac ? 'Library/Application Support/Claude/claude_desktop_config.json' : 'Roaming/Claude/claude_desktop_config.json');
const make = (name, more = {}) => { const home = path.join(top, name); fs.mkdirSync(home, { recursive: true }); return { home, link: connect({ ...tool, home, configHome: home, appData: path.join(home, 'Roaming'), local: path.join(home, 'Local'), search: more.search || '', now: more.now, mac: more.mac ?? onMac }) }; };
(async () => {
  try {
    for (const mac of [false, true]) {          // both kinds of computer, on either one
    const at = mac ? 'mac ' : '', none = make(at + 'nothing', { mac }); assert.deepEqual(await none.link.status(), { code: { found: false, on: false, old: false }, desktop: { found: false, on: false, old: false } });
    await assert.rejects(none.link.set('desktop', true), /not found/); await assert.rejects(none.link.set('code', true), /not found/);
    const { home, link } = make(at + 'desktop', { mac }), normal = settings(home, mac), store = path.join(home, 'Local/Packages/Claude_abc/LocalCache/Roaming/Claude/claude_desktop_config.json');
    const mine = { theme: 'dark', mcpServers: { other: { command: 'x', args: ['1'], env: { TOKEN: 'keep' } } }, deep: { a: [1, 2] } };
    write(normal, '\uFEFF' + JSON.stringify(mine)); fs.mkdirSync(path.dirname(store), { recursive: true });                          // one with a config, one without any
    const { backup } = await link.set('desktop', true); assert.ok(backup === null || fs.existsSync(backup));
    for (const f of mac ? [normal] : [normal, store]) assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')).mcpServers.foxribe, tool);
    const after = JSON.parse(fs.readFileSync(normal, 'utf8')); delete after.mcpServers.foxribe; assert.deepEqual(after, mine);
    const copies = () => fs.readdirSync(path.dirname(normal)).filter(f => f.includes('foxribe-backup')); assert.equal(copies().length, 1);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(path.dirname(normal), copies()[0]), 'utf8').replace(/^\uFEFF/, '')), mine);
    assert.deepEqual((await link.status()).desktop, { found: true, on: true, old: false }); await link.set('desktop', true); assert.equal(copies().length, 1);      // already on: nothing written
    await link.set('desktop', false); assert.deepEqual(JSON.parse(fs.readFileSync(normal, 'utf8')), mine); assert.equal((await link.status()).desktop.on, false);
    for (const bad of ['{ "mcpServers": { ', '[]', '{"mcpServers": []}']) { fs.writeFileSync(normal, bad); await assert.rejects(link.set('desktop', true), /nothing was changed/); assert.equal(fs.readFileSync(normal, 'utf8'), bad); }
    assert.ok(!fs.readdirSync(path.dirname(normal)).some(f => f.endsWith('.tmp')));
    // Connected before the app was renamed: the entry keeps its old name, and there is never a second one.
    { const { home, link } = make(at + 'renamed', { mac }), file = settings(home, mac), old = { command: 'C:\\Program Files\\Whale Local\\Whale Local.exe', args: ['x'] };
      write(file, JSON.stringify({ mcpServers: { 'whale-local': old } })); assert.deepEqual((await link.status()).desktop, { found: true, on: false, old: true });
      await link.set('desktop', true); assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers, { 'whale-local': tool }); assert.equal((await link.status()).desktop.on, true);
      await link.set('desktop', false); assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers, {}); }
    }
    // The real Claude Code program, with a made-up home
    if (process.env.WHALE_TEST_CLAUDE) {
      const { home, link } = make('code', { search: path.dirname(process.env.WHALE_TEST_CLAUDE) }), file = path.join(home, '.claude.json');
      write(file, JSON.stringify({ numStartups: 3, mcpServers: { other: { type: 'stdio', command: 'x', args: [], env: {} } } }));
      await link.set('code', true); let c = JSON.parse(fs.readFileSync(file, 'utf8')); assert.equal(c.mcpServers.foxribe.command, tool.command); assert.deepEqual(c.mcpServers.foxribe.args, tool.args); assert.equal(c.mcpServers.foxribe.env.ELECTRON_RUN_AS_NODE, '1'); assert.ok(c.mcpServers.other);
      assert.equal((await link.status()).code.on, true); await link.set('code', false); c = JSON.parse(fs.readFileSync(file, 'utf8')); assert.ok(!c.mcpServers.foxribe && c.mcpServers.other); console.log('real Claude Code program: ok');
    }
    // Claude only fetches a plugin again when its number is higher
    assert.equal(require('../claude-plugin/.claude-plugin/plugin.json').version, require('../package.json').version, 'the Claude plugin has another version than the app');
    console.log('connection tests passed');
  } finally { fs.rmSync(top, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
