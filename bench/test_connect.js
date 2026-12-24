// Connecting to Claude from Settings must keep everything else in the user's config. Uses made-up homes; the real one is never touched.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), connect = require('../claude/connect.js');
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'whale connect ü ')), write = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const tool = { command: 'C:\\Program Files\\Whale Local\\Whale Local.exe', args: ['C:\\Program Files\\Whale Local\\resources\\app.asar\\claude\\bridge.js', 'C:\\Users\\Zoë Test\\claude.json'], env: { ELECTRON_RUN_AS_NODE: '1' } };
const make = (name, more = {}) => { const home = path.join(top, name); fs.mkdirSync(home, { recursive: true }); return { home, link: connect({ ...tool, home, configHome: home, appData: path.join(home, 'Roaming'), local: path.join(home, 'Local'), search: more.search || '', now: more.now }) }; };
(async () => {
  try {
    const none = make('nothing'); assert.deepEqual(await none.link.status(), { code: { found: false, on: false, old: false }, desktop: { found: false, on: false, old: false } });
    await assert.rejects(none.link.set('desktop', true), /not found/); await assert.rejects(none.link.set('code', true), /not found/);
    const { home, link } = make('desktop'), normal = path.join(home, 'Roaming/Claude/claude_desktop_config.json'), store = path.join(home, 'Local/Packages/Claude_abc/LocalCache/Roaming/Claude/claude_desktop_config.json');
    const mine = { theme: 'dark', mcpServers: { other: { command: 'x', args: ['1'], env: { TOKEN: 'keep' } } }, deep: { a: [1, 2] } };
    write(normal, '\uFEFF' + JSON.stringify(mine)); fs.mkdirSync(path.dirname(store), { recursive: true });                          // one with a config, one without any
    const { backup } = await link.set('desktop', true); assert.ok(backup === null || fs.existsSync(backup));
    for (const f of [normal, store]) assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')).mcpServers['whale-local'], tool);
    const after = JSON.parse(fs.readFileSync(normal, 'utf8')); delete after.mcpServers['whale-local']; assert.deepEqual(after, mine);
    const copies = () => fs.readdirSync(path.dirname(normal)).filter(f => f.includes('whale-backup')); assert.equal(copies().length, 1);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(path.dirname(normal), copies()[0]), 'utf8').replace(/^\uFEFF/, '')), mine);
    assert.deepEqual((await link.status()).desktop, { found: true, on: true, old: false }); await link.set('desktop', true); assert.equal(copies().length, 1);      // already on: nothing written
    await link.set('desktop', false); assert.deepEqual(JSON.parse(fs.readFileSync(normal, 'utf8')), mine); assert.equal((await link.status()).desktop.on, false);
    for (const bad of ['{ "mcpServers": { ', '[]', '{"mcpServers": []}']) { fs.writeFileSync(normal, bad); await assert.rejects(link.set('desktop', true), /nothing was changed/); assert.equal(fs.readFileSync(normal, 'utf8'), bad); }
    assert.ok(!fs.readdirSync(path.dirname(normal)).some(f => f.endsWith('.tmp')));
    // The real Claude Code program, with a made-up home
    if (process.env.WHALE_TEST_CLAUDE) {
      const { home, link } = make('code', { search: path.dirname(process.env.WHALE_TEST_CLAUDE) }), file = path.join(home, '.claude.json');
      write(file, JSON.stringify({ numStartups: 3, mcpServers: { other: { type: 'stdio', command: 'x', args: [], env: {} } } }));
      await link.set('code', true); let c = JSON.parse(fs.readFileSync(file, 'utf8')); assert.equal(c.mcpServers['whale-local'].command, tool.command); assert.deepEqual(c.mcpServers['whale-local'].args, tool.args); assert.equal(c.mcpServers['whale-local'].env.ELECTRON_RUN_AS_NODE, '1'); assert.ok(c.mcpServers.other);
      assert.equal((await link.status()).code.on, true); await link.set('code', false); c = JSON.parse(fs.readFileSync(file, 'utf8')); assert.ok(!c.mcpServers['whale-local'] && c.mcpServers.other); console.log('real Claude Code program: ok');
    }
    console.log('connection tests passed');
  } finally { fs.rmSync(top, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
