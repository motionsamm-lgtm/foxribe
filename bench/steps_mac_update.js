// From the last version to this one, in the normal folders of a build machine (Mac beta, or bench/win_update.js with DATA). STEP=before runs in the beta, STEP=after in the new app.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { createHash } = require('crypto');
const data = process.env.DATA || path.join(os.homedir(), 'Library/Application Support/Foxribe'), note = path.join(process.env.RUNNER_TEMP, 'before.json');
const print = () => Object.fromEntries(fs.readdirSync(path.join(data, 'transcripts'), { recursive: true }).map(String).filter(f => /\.(json|webm)$/.test(f)).sort().map(f => [f, createHash('sha256').update(fs.readFileSync(path.join(data, 'transcripts', f))).digest('hex')]));
module.exports = async ({ js, until, wait, shot }) => {
  await until("$('setup').dataset.state !== 'checking'", 60000); const about = async () => ({ transcripts: (await js('return api.listTranscripts()')).length, names: await js('return api.getNames()'), theme: await js('return settings.theme'), language: await js('return settings.language'), size: await js('return settings.textSize') });
  if (process.env.STEP === 'before') {
    await js(`store.set('theme', 'ember'); store.set('language', 'de'); store.set('textSize', 21); await api.saveNames([{ id: 'n1', name: 'Harbour', terms: ['Ilse', 'Tomas'] }])`); const id = (await js('return api.listTranscripts()'))[0].id;
    await js(`await openTranscript('${id}'); const lines = reader.lines.map(({ id, ...l }) => l); await api.saveEdits({ id: '${id}', lines, session: 'beta' })`); await wait(900);
    fs.writeFileSync(note, JSON.stringify({ files: print(), about: await about() })); console.log('ok  the old version has', Object.keys(print()).length, 'files');
  } else {
    const was = JSON.parse(fs.readFileSync(note)); assert.deepEqual(print(), was.files, 'a transcript file changed'); assert.deepEqual(await about(), was.about); assert.equal(await js('return document.querySelectorAll("#library .entry").length'), was.about.transcripts);
    assert.deepEqual(await js('return Library.state.folders.map(f => f.name)'), ['Claude', 'Unsorted']); await shot(process.platform === 'darwin' ? 'mac-updated' : 'win-updated'); console.log('ok  updated: all', Object.keys(was.files).length, 'files, the names list and the settings are the same');
  }
};
