'use strict';
// What Claude can start in the running app: transcriptions, exports and trims. Everything makes new files; recordings and transcripts stay as they are.
const fs = require('fs'), path = require('path');
const fail = message => { throw Object.assign(new Error(message), { forClaude: true }); };

module.exports = app => {
  const { model: Model, cuts: Cuts } = app, jobs = new Map(); let next = 1;
  const isFile = async file => Boolean((await fs.promises.stat(file).catch(() => null))?.isFile());
  const full = value => typeof value === 'string' && path.isAbsolute(value) && !value.includes('\0') && !/^[\\/]{2}[.?]/.test(value);

  // Every media file for a list of files and folders. A folder means the files directly in it.
  async function recordings(paths) {
    const out = [], known = file => app.media.has(path.extname(file).slice(1).toLowerCase());
    for (const item of paths) {
      if (!full(item)) fail(`Give the full path, for example C:\\Clips\\interview.mp4. This is not one: ${String(item).slice(0, 200)}`);
      const stat = await fs.promises.stat(item).catch(() => null);
      if (!stat) fail(`There is no file or folder here: ${item}`);
      if (stat.isDirectory()) {
        const names = (await fs.promises.readdir(item, { withFileTypes: true })).filter(e => e.isFile() && known(e.name)).map(e => path.join(item, e.name));
        if (!names.length) fail(`There are no audio or video files directly in ${item}`);
        out.push(...names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
      } else if (known(item)) out.push(item); else fail(`Whale Local cannot open this kind of file: ${item}`);
    }
    return [...new Set(out)];
  }

  async function transcribe(paths, options, names) {
    const files = await recordings(paths);
    if (files.length > 200) fail(`These are ${files.length} recordings. At most 200 at a time.`);
    if (typeof names === 'string') {
      const lists = await app.readNames(), list = lists.find(l => l.name.toLowerCase() === names.trim().toLowerCase());
      if (!list) fail(`There is no names list called "${names}". ${lists.length ? 'Lists: ' + lists.map(l => l.name).join(', ') : 'There are no names lists yet; give the names themselves.'}`);
      names = list.terms;
    }
    await app.ready();
    const added = files.map(file => { const job = { key: 't' + next++, kind: 'transcribe', name: path.basename(file), path: file, state: 'waiting', at: Date.now() }; jobs.set(job.key, job); return job; });
    app.send('claude-files', { files: added.map(({ key, name, path }) => ({ key, name, path })), options: { ...options, names: (names || []).join(', ') } });
    return added.map(({ key, name }) => ({ key, name }));
  }

  function jobState({ key, ...state }) { const job = jobs.get(key); if (job?.kind === 'transcribe') { Object.assign(job, state); changed(); } }
  const watchers = new Set(), changed = () => { for (const f of [...watchers]) f(); };
  const busy = job => job.state === 'waiting' || job.state === 'running';
  // Waits until one of the jobs finishes, at most this many seconds.
  function settled(list, seconds) {
    const before = list.filter(busy).length;
    if (!before || !seconds) return Promise.resolve();
    return new Promise(resolve => {
      const done = () => { clearTimeout(timer); watchers.delete(check); resolve(); }, check = () => { if (list.filter(busy).length < before) done(); }, timer = setTimeout(done, seconds * 1000);
      watchers.add(check);
    });
  }
  function cancel(key) {
    const job = jobs.get(key); if (!job) fail('There is no job with this key.');
    if (!busy(job)) return false;
    if (job.kind === 'transcribe') app.send('claude-cancel', key); else app.stopRun(job.run);
    return true;
  }

  const stopTrims = () => { for (const job of jobs.values()) if (job.kind === 'trim' && busy(job)) app.stopRun(job.run); };

  // One transcript with a real time for every word, also for words that were typed later.
  const measured = new Map();
  async function timed(id) {
    const known = (await app.listTranscripts()).find(item => item.id === id); if (!known) fail('There is no transcript with this id.');
    const result = await app.readTranscript(id); let lines = result.edits?.lines || Model.fromResult(result);
    if (Model.guessed(lines)) {
      const mark = id + (result.edits?.saved || 0);
      if (!measured.has(mark)) { if (measured.size > 20) measured.clear(); measured.set(mark, app.measureTimes(id, lines).catch(error => { measured.delete(mark); console.warn('Word times:', error.message); return lines; })); }
      lines = await measured.get(mark);
    }
    return { name: known.name, lines: Model.steady(lines), language: result.language, duration: result.duration, source: result.source, mode: result.mode, people: result.people };
  }

  async function place(folder) {
    if (folder === undefined) { folder = app.documents(); await fs.promises.mkdir(folder, { recursive: true }); return folder; }
    if (!full(folder)) fail('Give the full path of the folder.');
    if (!(await fs.promises.stat(folder).catch(() => null))?.isDirectory()) fail(`There is no folder here: ${folder}`);
    return folder;
  }
  async function exportFiles(id, formats, { folder, speakers = true, times = false, captions } = {}) {
    const to = await place(folder), { name, lines, language, duration } = await timed(id);
    const shown = speakers ? lines : lines.map(l => ({ ...l, speaker: null }));
    const content = { txt: () => Model.toTxt(shown, { times, speakers }), srt: () => Model.toSrt(shown, captions, speakers), json: () => Model.toJson(shown, { name, language, duration }) };
    const stem = await app.writeNew(to, app.fileName(name), formats.map(type => ({ type, content: content[type]() })));
    return { files: formats.map(type => `${stem}.${type}`), guessed: lines.flatMap(l => l.words).filter(w => w.est).length };
  }

  // ---- Trimming ----
  const planFile = (id, plan) => path.join(app.transcriptDirectory(id), `trim-${plan}.json`);
  async function cutList(id, options) {
    const { name, lines, language, duration, source, mode, people } = await timed(id), count = lines.reduce((n, l) => n + l.words.length, 0);
    for (const cut of options.add || []) if (cut.first < 0 || cut.last < cut.first || cut.last >= count) fail(`Word numbers go from 0 to ${count - 1}.`);
    if ((options.add || []).some((a, i, all) => all.some((b, j) => i < j && a.first <= b.last && b.first <= a.last))) fail('Two of the added cuts overlap.');
    const found = Cuts.find(lines, { language, duration, ...options }), plan = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    await fs.promises.mkdir(app.transcriptDirectory(id), { recursive: true });
    await fs.promises.writeFile(planFile(id, plan), JSON.stringify({ version: 1, made: Date.now(), name, language, duration, source, mode, people, ...found }), { flag: 'wx' });
    return { plan, name, duration, guessed: found.words.filter(w => w.est).length, cuts: found.cuts, list: Cuts.describe(found), rows: Cuts.rows(found) };
  }
  async function plans(id, plan) {
    if (!(await app.listTranscripts()).some(item => item.id === id)) fail('There is no transcript with this id.');
    if (typeof plan !== 'string' || !/^[a-z0-9]{6,24}$/.test(plan)) fail('There is no cut list with this key. Make one with cut_list first.');
    try { return JSON.parse(await fs.promises.readFile(planFile(id, plan), 'utf8')); } catch { fail('There is no cut list with this key. Make one with cut_list first.'); }
  }
  // For listening before anything is made: which seconds are left out, [[from, to]].
  async function skips(id, plan, wanted) {
    const saved = await plans(id, plan), chosen = Cuts.choose(saved.cuts, wanted), total = saved.duration || saved.words.at(-1)?.e || 0; if (!chosen) fail('These cuts are not in the list.');
    const found = chosen.size ? Cuts.joints(saved, chosen, total) : []; return found ? found.map(j => [j.out ? j.out[2] : 0, j.in ? j.in[2] : total]) : [[0, total]];
  }
  const recording = async (id, plan) => { const { source } = await plans(id, plan); return full(source) && await isFile(source) ? source : null; };

  async function trim(id, plan, wanted, { recording, folder, check = true } = {}) {
    const saved = await plans(id, plan);
    const chosen = Cuts.choose(saved.cuts, wanted); if (!chosen?.size) fail(`Give the numbers of the approved cuts, from 1 to ${saved.cuts.length}, for example [1, 2, "5-9"], or ["recommended"].`);
    const file = recording ?? saved.source; if (!full(file) || !await isFile(file)) fail(`The original recording is not at ${file || 'a known place'}. Ask the user where it is and give it as "recording".`);
    const to = await place(folder), job = { key: 'c' + next++, kind: 'trim', name: saved.name, state: 'running', message: 'Finding the quiet spots', done: 0, at: Date.now(), run: { cancelled: false } };
    jobs.set(job.key, job);
    work(job, saved, chosen, file, to, check).then(result => Object.assign(job, { state: 'done', result }), error => Object.assign(job, error.cancelled ? { state: 'cancelled' } : { state: 'failed', error: error.message })).finally(() => { delete job.run; changed(); });
    return job.key;
  }

  async function work(job, saved, chosen, file, to, check) {
    const temporary = await fs.promises.mkdtemp(path.join(app.temporary(), 'whale-trim-')), run = job.run;
    const engine = async (args, report) => { if (run.cancelled) throw Object.assign(new Error('Cancelled.'), { cancelled: true }); run.engine = app.runEngine(args, report); return run.engine.finished; };
    try {
      const { words } = saved, joints = Cuts.joints(saved, chosen, saved.duration || words.at(-1).e + .5);
      if (!joints?.length) throw new Error('These cuts would leave nothing.');
      const request = path.join(temporary, 'plan.json'); await fs.promises.writeFile(request, JSON.stringify({ joints }));
      const { media, joints: found } = await engine(['--file', file, '--outdir', temporary, '--trim', request]);
      const fps = media.fps[0] / media.fps[1], length = media.frames / fps;
      if (saved.duration && Math.abs(length - saved.duration) > 1.5) throw new Error(`This recording lasts ${Model.clock(length)}, but the transcript is of one that lasts ${Model.clock(saved.duration)}. It is not the same file.`);
      const kept = Cuts.pieces(found, media.frames), frames = kept.reduce((n, [a, b]) => n + b - a, 0), name = app.fileName(saved.name) + ' trim';
      const stem = await app.writeNew(to, name, [{ type: 'xml', content: Cuts.premiere({ file, name, media, kept }) }]);
      const skipped = found.filter(j => !j.ok).flatMap(j => j.numbers), result = { xml: stem + '.xml', before: length, after: frames / fps, pieces: kept.length, cuts: chosen.size - skipped.length, skipped, uneven: media.uneven };
      if (!check) return result;
      // Hear the trimmed sound again and compare it with the words that should be left.
      job.message = 'Checking the trimmed sound'; job.result = result; const seconds = kept.map(([a, b]) => [a / fps - media.late, b / fps - media.late]);
      const wanted = [], gone = new Set(found.filter(j => j.ok).flatMap(j => { const out = []; for (let i = j.before + 1; i < j.after; i++) out.push(i); return out; })), edges = new Set(found.filter(j => j.ok).flatMap(j => [j.before, j.after]));
      const moved = t => { let at = 0; for (const [a, b] of seconds) { if (t < b) return at + Math.max(0, t - a); at += b - a; } return at; };
      words.forEach((w, i) => { if (!gone.has(i)) wanted.push({ k: w.k, t: w.t, at: moved((w.s + w.e) / 2), joint: edges.has(i) }); });
      const list = path.join(temporary, 'kept.json'); await fs.promises.writeFile(list, JSON.stringify(seconds));
      const { file: sound } = await engine(['--file', file, '--outdir', temporary, '--render', list]), report = m => { if (m.message) job.message = 'Checking the trimmed sound: ' + m.message; if (m.stage === 'progress' && m.duration) job.done = Math.min(1, m.seconds / m.duration); };
      const heard = await app.inTurn(run, report, async () => { await app.speechModel(saved.mode || 'whale', run, report); run.stop = null;
        return engine(['--file', sound, '--outdir', path.join(temporary, 'again'), '--mode', saved.mode || 'whale', '--people', saved.people || 'one', '--language', saved.language || 'auto'], report); });
      const fillers = new Set((Cuts.FILLERS[saved.language] || Cuts.FILLERS.other).split(' ')), speech = list => list.filter(w => !fillers.has(w.k));
      const again = Model.fromResult(heard).flatMap(l => l.words).map(w => ({ t: w.t, k: Cuts.key(w.t) }));
      return { ...result, check: Cuts.compare(speech(wanted), speech(again)), words: wanted.length };
    } finally { await fs.promises.rm(temporary, { recursive: true, force: true }).catch(() => {}); }
  }

  return { transcribe, jobState, jobs: () => [...jobs.values()], settled, cancel, stopTrims, timed, export: exportFiles, cutList, trim, skips, recording };
};
