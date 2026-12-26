'use strict';
// Claude access, the app's side. Claude can read and search transcripts, suggest an answer for a doubtful spot, and start
// transcriptions, exports and trims (claude/work.js), which only ever make new files.
// There is no way to change text from here: answers are kept apart, and only the user can accept one in the app.
const net = require('net'), fs = require('fs'), path = require('path');
const { randomBytes, timingSafeEqual } = require('crypto');
const Model = require('../ui/model.js');

const PART = 24000;                  // characters per part, so a long recording fits in Claude's answers
const fail = message => { throw Object.assign(new Error(message), { forClaude: true }); };
const only = (value, keys, what) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${what} must be an object.`);
  for (const key of Object.keys(value)) if (!keys.includes(key)) fail(`"${key}" is not possible here. Allowed: ${keys.join(', ')}.`);
};

// The text with every doubtful spot written as {key "what is there now" or "what else was heard"}.
function render(lines) {
  const at = new Map();
  for (const spot of Model.spots(lines)) at.set(`${spot.line}/${spot.index}/${spot.missed || 'word'}`, spot);
  const quote = text => JSON.stringify(text), mark = spot => {
    if (spot.missed) return spot.other ? `{${spot.key} nothing or ${quote(spot.other)}}` : '{speech without text, only the user can check this}';
    if (spot.other === undefined) return `{${spot.key} ${quote(spot.current)}, unclear}`;
    return `{${spot.key} ${quote(spot.current)} or ${spot.other === '' ? 'nothing' : quote(spot.other)}}`;
  };
  let speaker = null;
  return lines.map((line, l) => {
    const out = [];
    for (let i = 0; i < line.words.length; i++) {
      const word = at.get(`${l}/${i}/word`), first = i, last = i + (word?.count || 1) - 1;
      for (let j = first; j <= last; j++) { const before = at.get(`${l}/${j}/before`); if (before) out.push(mark(before)); }
      if (word) { out.push(mark(word)); i = last; } else out.push(line.words[i].t);
      for (let j = first; j <= i; j++) { const after = at.get(`${l}/${j}/missed`); if (after) out.push(mark(after)); }
    }
    const who = line.speaker && line.speaker !== speaker ? line.speaker + ': ' : ''; speaker = line.speaker;
    return `[${Model.clock(line.start)}] ${who}${out.join(' ')}`;
  });
}

function parts(rows) {
  const out = [''];
  for (const row of rows) { if (out.at(-1) && out.at(-1).length + row.length > PART) out.push(''); out[out.length - 1] += row + '\n'; }
  return out;
}

function trimmed({ xml, before, after, pieces, cuts, skipped, uneven, check, words }, state) {
  const out = [`Premiere file: ${xml}`, `${Model.clock(before, true)} became ${Model.clock(after, true)}: ${cuts} cuts, ${pieces} pieces.`];
  if (skipped.length) out.push(`Not cut, because there is no quiet spot to cut at without touching a word: ${skipped.join(', ')}.`);
  if (uneven) out.push('This recording has no fixed frame rate (typical for phones and screen recordings), so Premiere may be a frame off.');
  if (check) {
    const near = check.filter(d => d.near), show = d => `  ${Model.clock(d.at, true)} ${d.lost ? `should be "${d.lost}"` : 'nothing should be here'}, heard ${d.extra ? `"${d.extra}"` : 'nothing'}`;
    out.push(near.length ? `Check these cuts by ear, the trimmed sound was heard differently next to them:\n${near.map(show).join('\n')}` : `Heard again after trimming: all ${words} words are there, no word at a cut is clipped, missing or repeated.`);
    if (check.length > near.length) out.push(`Heard differently away from the cuts, so not caused by them:\n${check.filter(d => !d.near).slice(0, 30).map(show).join('\n')}`);
  } else if (state !== 'running') out.push('The trimmed sound was not checked.');
  return out.map(x => '  ' + x).join('\n');
}

// Which answers a spot allows. Speech without any text has none: Claude cannot hear it.
const answers = spot => spot.missed && !spot.other ? [] : spot.other === undefined ? ['keep', 'unsure'] : ['keep', 'other', 'unsure'];

// Every word with its number, time and marks, one row per line of the transcript.
function wordRows(lines) {
  let n = 0;
  return lines.map(line => {
    const first = n, words = line.words.map(w => {
      const marks = [w.low ? 'doubtful' + (w.alt ? ', or ' + JSON.stringify(w.alt) : w.alt === '' ? ', or nothing' : '') : '', w.missed !== undefined || w.before !== undefined ? 'a word may be missing here' : '', w.est ? 'time estimated' : ''].filter(Boolean);
      n++; return `${w.t} ${w.s.toFixed(2)}-${w.e.toFixed(2)}${marks.length ? ` [${marks.join('; ')}]` : ''}`;
    });
    return { start: line.start, end: line.end, row: `#${first}${line.speaker ? ' ' + line.speaker : ''}: ${words.join(' | ')}` };
  });
}

const key = text => text.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '');
// Places where these words are said one after the other. The last one may go on ("invoice" also finds "invoices").
function said(lines, query) {
  const wanted = query.split(/\s+/).map(key).filter(Boolean), words = lines.flatMap(l => l.words.map(w => ({ ...w, k: key(w.t), speaker: l.speaker }))).filter(w => w.k), out = [];
  if (!wanted.length) return out;
  for (let i = 0; i + wanted.length <= words.length; i++) {
    if (!wanted.every((k, j) => j === wanted.length - 1 ? words[i + j].k.startsWith(k) : words[i + j].k === k)) continue;
    const text = (a, b) => words.slice(Math.max(0, a), b).map(w => w.t).join(' ');
    out.push(`${Model.clock(words[i].s, true)}${words[i].speaker ? ' ' + words[i].speaker : ''}: ...${text(i - 7, i)} **${text(i, i + wanted.length)}** ${text(i + wanted.length, i + wanted.length + 7)}...`);
  }
  return out;
}

const flag = (value, name) => { if (value !== undefined && typeof value !== 'boolean') fail(`"${name}" is true or false.`); };
const number = (value, name, from, to, whole) => { if (value !== undefined && (typeof value !== 'number' || !(value >= from && value <= to) || (whole && !Number.isInteger(value)))) fail(`"${name}" is a ${whole ? 'whole ' : ''}number from ${from} to ${to}.`); };
const words = (value, name) => { if (value !== undefined && (typeof value !== 'string' || !value.trim() || value.length > 1000)) fail(`"${name}" must be text.`); };

// source: { list(), read(id) -> { name, lines }, picks(id), savePicks(id, picks), changed(id, count) }
function tools(source) {
  let queue = Promise.resolve();
  const suggest = async ({ id, answers: given }) => {
    if (!Array.isArray(given) || !given.length || given.length > 2000) fail('Give between 1 and 2000 answers.');
    const { lines } = await source.read(id), spots = new Map(Model.spots(lines).map(s => [s.key, s])), picks = {}, refused = [];
    for (const answer of given) {
      only(answer, ['spot', 'pick', 'reason'], 'Each answer');
      const spot = typeof answer.spot === 'string' ? spots.get(answer.spot) : null;
      if (answer.reason !== undefined && (typeof answer.reason !== 'string' || answer.reason.length > 200)) fail('A reason is one short sentence, at most 200 characters.');
      if (!spot) refused.push(`${String(answer.spot).slice(0, 20)}: no doubtful spot has this key, or it was settled meanwhile`);
      else if (!answers(spot).includes(answer.pick)) refused.push(`${spot.key}: pick one of ${answers(spot).join(', ') || 'nothing, only the user can check this'}`);
      else picks[spot.key] = { pick: answer.pick, ...(answer.reason?.trim() ? { reason: answer.reason.replace(/\s+/g, ' ').trim() } : {}) };
    }
    const count = Object.keys(picks).length;
    if (count) {
      const kept = Object.entries(await source.picks(id)).filter(([key]) => spots.has(key));      // forget spots that are gone
      await source.savePicks(id, { ...Object.fromEntries(kept), ...picks }); source.changed(id, count);
    }
    return `${count} ${count === 1 ? 'suggestion' : 'suggestions'} saved. The transcript itself did not change: the user accepts or refuses each one in Foxribe.` +
      (refused.length ? `\nNot saved (${refused.length}):\n${refused.slice(0, 50).join('\n')}` : '');
  };
  // A folder by its name or id. Only the user makes, renames and deletes folders.
  const folder = async wanted => {
    if (typeof wanted !== 'string' || !wanted.trim() || wanted.length > 100) fail('"folder" is the name of a folder.');
    const state = await source.folders(), name = wanted.trim().toLowerCase();
    return state.folders.find(f => f.id === wanted) || state.folders.find(f => f.name.toLowerCase() === name) || fail(`There is no folder called "${wanted.trim()}". Folders: ${state.folders.map(f => f.name).join(', ')}. Only the user can make a new one, in Foxribe.`);
  };
  return {
    async list_folders(args) {
      only(args, [], 'The request'); const state = await source.folders(), all = await source.list();
      return state.folders.map(f => { const n = all.filter(x => state.of(x) === f.id).length; return `${f.name}  (${n} ${n === 1 ? 'transcript' : 'transcripts'})`; }).join('\n');
    },
    async move_transcripts(args) {
      only(args, ['ids', 'folder'], 'The request');
      if (!Array.isArray(args.ids) || !args.ids.length || args.ids.length > 500 || args.ids.some(id => typeof id !== 'string')) fail('"ids" is a list of 1 to 500 transcript ids.');
      const to = await folder(args.folder), ids = [...new Set(args.ids)]; await source.move(ids, to.id);
      return `${ids.length} ${ids.length === 1 ? 'transcript is' : 'transcripts are'} now in "${to.name}". Only the place in the list changed.`;
    },
    async list_transcripts(args) {
      only(args, ['search', 'folder'], 'The request');
      if (args.search !== undefined && typeof args.search !== 'string') fail('"search" must be text.');
      const state = await source.folders(), inside = args.folder === undefined ? null : await folder(args.folder), names = new Map(state.folders.map(f => [f.id, f.name]));
      const wanted = (args.search || '').trim().toLowerCase(), all = (await source.list()).filter(x => x.name.toLowerCase().includes(wanted) && (!inside || state.of(x) === inside.id));
      if (!all.length) return wanted ? 'No transcript has that name.' : inside ? 'This folder is empty.' : 'There are no transcripts yet.';
      return all.slice(0, 50).map(x => `${x.id}  ${x.name}  (${new Date(x.created).toISOString().slice(0, 10)}${x.duration ? ', ' + Model.clock(x.duration) : ''}, folder "${names.get(state.of(x))}")`).join('\n') +
        (all.length > 50 ? `\n${all.length - 50} more. Use "search".` : '');
    },
    async read_transcript(args) {
      only(args, ['id', 'part'], 'The request');
      const { name, lines } = await source.read(args.id), all = parts(render(lines)), part = args.part ?? 1;
      if (!Number.isInteger(part) || part < 1 || part > all.length) fail(`This transcript has ${all.length} ${all.length === 1 ? 'part' : 'parts'}.`);
      const open = Model.spots(lines).filter(s => answers(s).length).length;
      return `${name}, part ${part} of ${all.length}. ${open} doubtful ${open === 1 ? 'spot' : 'spots'} in the whole transcript.\n\n${all[part - 1]}`;
    },
    async transcribe(args) {
      only(args, ['paths', 'people', 'language', 'names', 'speakers', 'quality', 'folder'], 'The request');
      const { paths, people = 'one', language = 'auto', names, speakers = people === 'several', quality: asked = 'best' } = args;
      if (!Array.isArray(paths) || !paths.length || paths.length > 200) fail('"paths" is a list of files or folders.');
      if (!['one', 'several'].includes(people)) fail('"people" is "one" or "several".');
      const quality = { best: 'whale', balanced: 'dolphin', fast: 'cheetah', whale: 'whale', dolphin: 'dolphin', cheetah: 'cheetah' }[asked];      // the names up to 0.2 still work
      if (!quality) fail('"quality" is "best", "balanced" or "fast".');
      if (typeof language !== 'string' || !/^(auto|[a-z]{2,3})$/.test(language)) fail('"language" is "auto" or a code such as "en".');
      if (typeof speakers !== 'boolean' && !(Number.isInteger(speakers) && speakers >= 2 && speakers <= 10)) fail('"speakers" is true, false, or how many there are, 2 to 10.');
      if (names !== undefined && !(typeof names === 'string' && names.length <= 80) && !(Array.isArray(names) && names.length <= 300 && names.every(n => typeof n === 'string' && n.length <= 80) && names.join(', ').length <= 4000)) fail('"names" is the name of a saved list, or a list of names.');
      const to = args.folder === undefined ? { id: 'claude', name: 'Claude' } : await folder(args.folder);
      const jobs = await source.transcribe(paths, { folder: to.id, people, language, mode: quality, speakers: speakers !== false, speakerCount: typeof speakers === 'number' ? speakers : -1 }, names);
      return `${jobs.length} ${jobs.length === 1 ? 'recording is' : 'recordings are'} in the queue of Foxribe and will be in the folder "${to.name}". They run in the background, one after the other. Follow them with "jobs".\n` + jobs.map(j => `${j.key}  ${j.name}`).join('\n');
    },
    async jobs(args) {
      only(args, ['job', 'wait'], 'The request'); number(args.wait, 'wait', 0, 50);
      const all = source.jobs().filter(j => args.job === undefined || j.key === args.job); if (!all.length) return args.job === undefined ? 'Nothing was started yet since Foxribe was opened.' : 'There is no job with this key.';
      await source.settled(all, args.wait || 0);
      const line = j => `${j.key}  ${j.name}: ` + ({ waiting: 'waiting', cancelled: 'cancelled', failed: 'failed. ' + j.error,
        running: [j.step, j.message].filter(Boolean).join(', ') + (j.done ? ` ${Math.round(j.done * 100)}%` : ''), done: j.kind === 'trim' ? (all.length > 1 ? 'done, ask for this job to see the result' : 'done') : `done, transcript ${j.id}` })[j.state] + (j.result && all.length === 1 ? '\n' + trimmed(j.result, j.state) : '');
      const shown = all.filter(j => j.state === 'running' || j.state === 'waiting').concat(all.filter(j => !['running', 'waiting'].includes(j.state)).reverse());
      return shown.slice(0, 60).map(line).join('\n') + (shown.length > 60 ? `\n${shown.length - 60} more.` : '');
    },
    cancel_job(args) { only(args, ['job'], 'The request'); return source.cancel(args.job) ? 'It is being stopped. Recordings and finished transcripts are not touched.' : 'It had already finished.'; },
    async read_words(args) {
      only(args, ['id', 'from', 'to', 'part'], 'The request'); number(args.from, 'from', 0, 1e6); number(args.to, 'to', 0, 1e6);
      const { name, lines } = await source.timed(args.id), rows = wordRows(lines).filter(r => r.end >= (args.from ?? 0) && r.start <= (args.to ?? 1e9)).map(r => r.row), all = parts(rows), part = args.part ?? 1;
      if (!Number.isInteger(part) || part < 1 || part > all.length) fail(`There are ${all.length} parts.`);
      return `${name}, part ${part} of ${all.length}. Every word with its start and end in seconds; # is the number of the first word in the row.\n\n${all[part - 1]}`;
    },
    async search_transcripts(args) {
      only(args, ['text', 'id'], 'The request'); words(args.text, 'text'); if (!args.text) fail('"text" is what to look for.');
      const out = []; let hits = 0, where = 0;
      for (const item of (await source.list()).filter(x => args.id === undefined || x.id === args.id)) {
        let lines; try { ({ lines } = await source.read(item.id)); } catch { continue; }
        const found = said(lines, args.text); if (!found.length) continue;
        hits += found.length; where++; if (out.length < 40) out.push(`${item.name}  ${item.id}  (${found.length})\n` + found.slice(0, args.id ? 100 : 8).map(x => '  ' + x).join('\n'));
      }
      return hits ? `${hits} ${hits === 1 ? 'place' : 'places'} in ${where} ${where === 1 ? 'transcript' : 'transcripts'}.\n\n${out.join('\n\n')}`.slice(0, 2 * PART) : 'Nobody says that in these transcripts.';
    },
    async export_transcript(args) {
      only(args, ['id', 'formats', 'folder', 'speakers', 'times', 'max_chars', 'max_words', 'max_lines'], 'The request');
      const { formats } = args; if (!Array.isArray(formats) || !formats.length || new Set(formats).size !== formats.length || formats.some(f => !['txt', 'srt', 'json'].includes(f))) fail('"formats" is a list of txt, srt and json.');
      flag(args.speakers, 'speakers'); flag(args.times, 'times'); number(args.max_chars, 'max_chars', 8, 120, true); number(args.max_words, 'max_words', 0, 40, true); number(args.max_lines, 'max_lines', 1, 3, true);
      const captions = Object.fromEntries([['maxChars', args.max_chars], ['maxWords', args.max_words], ['maxLines', args.max_lines]].filter(([, v]) => v !== undefined));
      const { files, guessed } = await source.export(args.id, formats, { folder: args.folder, speakers: args.speakers, times: args.times, captions });
      return `Saved:\n${files.join('\n')}` + (guessed ? `\n${guessed} words that were typed later have only an estimated time, because the recording could not be read.` : '');
    },
    async cut_list(args) {
      only(args, ['id', 'pause', 'leave', 'add'], 'The request'); number(args.pause, 'pause', .2, 60); number(args.leave, 'leave', .05, 5);
      if ((args.leave ?? .35) >= (args.pause ?? .8)) fail('"leave" must be shorter than "pause".');
      if (args.add !== undefined && (!Array.isArray(args.add) || args.add.length > 500)) fail('"add" is a list of cuts.');
      for (const cut of args.add || []) { only(cut, ['first', 'last', 'why'], 'Each added cut'); if (!Number.isInteger(cut.first) || !Number.isInteger(cut.last)) fail('"first" and "last" are word numbers from read_words.'); if (cut.why !== undefined && (typeof cut.why !== 'string' || cut.why.length > 200)) fail('"why" is one short sentence.'); }
      const { plan, name, cuts, list, guessed } = await source.cutList(args.id, { pause: args.pause, leave: args.leave, add: args.add }), sure = cuts.filter(c => c.sure);
      if (!cuts.length) return `${name}: nothing to cut was found.`;
      return `Cut list ${plan} for ${name}: ${cuts.length} possible cuts, ${sure.length} recommended (about ${sure.reduce((n, c) => n + c.end - c.start - (c.kind === 'pause' ? args.leave ?? .35 : 0), 0).toFixed(1)} s). Nothing is cut yet. Show this list to the user and wait for their answer.\n` +
        (guessed ? `${guessed} words have only an estimated time; check the cuts next to them.\n` : '') + '\n' + list.join('\n');
    },
    async make_trim(args) {
      only(args, ['id', 'plan', 'approved', 'recording', 'folder', 'check'], 'The request'); flag(args.check, 'check');
      if (typeof args.plan !== 'string' || !/^[a-z0-9]{6,20}$/.test(args.plan)) fail('"plan" is the key of the cut list the user has seen.');
      if (!Array.isArray(args.approved) || !args.approved.length || args.approved.length > 2000) fail('"approved" is the list of cut numbers the user approved.');
      const job = await source.trim(args.id, args.plan, args.approved, { recording: args.recording, folder: args.folder, check: args.check });
      return `Started as ${job}. Follow it with "jobs".`;
    },
    suggest_answers(args) {
      only(args, ['id', 'answers'], 'The request');
      return queue = queue.catch(() => {}).then(() => suggest(args));
    }
  };
}

// Mac: a file in the app's own folder. Its address may have at most 103 characters.
const socketFile = file => { const near = path.join(path.dirname(file), 'claude.sock'); return Buffer.byteLength(near) < 100 ? near : path.join(require('os').tmpdir(), `foxribe-${randomBytes(6).toString('hex')}.sock`); };

// Listens on a pipe that only this user can write to. Its random name and key are in `file`, for bridge.js.
function serve(source, file) {
  const run = tools(source), key = randomBytes(24).toString('hex');
  const pipe = process.platform === 'win32' ? `\\\\.\\pipe\\whale-local-${randomBytes(12).toString('hex')}` : socketFile(file);
  const allowed = given => typeof given === 'string' && Buffer.byteLength(given) === key.length && timingSafeEqual(Buffer.from(given), Buffer.from(key));
  const sockets = new Set();
  const server = net.createServer(socket => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {}); socket.setTimeout(600000, () => socket.destroy());
    let text = '', done = false; socket.setEncoding('utf8');
    socket.on('data', async data => {
      if (done) return;
      if ((text += data).length > 2e6) return socket.destroy();
      if (!text.includes('\n')) return;
      done = true; let reply;
      try {
        const request = JSON.parse(text.slice(0, text.indexOf('\n')));
        if (!allowed(request?.key)) return socket.destroy();
        if (!Object.hasOwn(run, request.tool)) fail('Foxribe does not have that action.');
        reply = { text: await run[request.tool](request.args ?? {}) };
      } catch (error) {
        if (!error.forClaude) console.warn('Claude access:', error.message);
        reply = { error: error.forClaude ? error.message : 'Foxribe could not do that.' };
      }
      socket.end(JSON.stringify(reply) + '\n');
    });
  });
  const forget = () => { try { if (JSON.parse(fs.readFileSync(file, 'utf8')).pipe === pipe) fs.rmSync(file); } catch {} };
  if (process.platform !== 'win32') fs.rmSync(pipe, { force: true });          // left behind when the app did not close normally
  return {
    ready: new Promise((resolve, reject) => { server.once('error', reject); server.listen(pipe, () => {
      try { fs.writeFileSync(file, JSON.stringify({ pipe, key }), { mode: 0o600 }); resolve(); } catch (error) { server.close(); reject(error); } }); }),
    stop() { forget(); server.close(); for (const socket of sockets) socket.destroy(); }
  };
}

module.exports = { tools, serve, render };
