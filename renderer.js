'use strict';
const api = window.transcriber;
const $ = id => document.getElementById(id);
const element = (tag, text, className) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (className) n.className = className; return n; };
const icon = name => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#i-' + name); s.append(u); return s; };
const store = { get: (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } }, set: (key, value) => localStorage.setItem(key, JSON.stringify(value)) };
const plain = error => String(error?.message || error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
const stem = name => name.replace(/\.[^.]+$/, '');

let toastTimer;
function toast(message, action) {
  const box = $('toast'); box.textContent = message;
  if (action) { const b = element('button', action.label); b.onclick = () => { box.classList.remove('show'); action.run(); }; box.append(b); }
  box.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => box.classList.remove('show'), action ? 7000 : 3200);
}

// ---- Themes ---------------------------------------------------------------------------------------
const THEMES = window.WHALE_THEMES = [['system', 'Follow Windows'], ['midnight', 'Midnight'], ['paper', 'Paper'], ['deepsea', 'Deep Sea'], ['ember', 'Ember'], ['mono', 'Mono'], ['violet', 'Violet Night']];
const lightWindows = matchMedia('(prefers-color-scheme: light)');
let theme = store.get('theme2', { light: 'paper', system: 'system' }[localStorage.getItem('whale-theme')] || 'midnight');      // 0.1 kept its choice under another name
function applyTheme() {
  document.documentElement.dataset.theme = theme === 'system' ? (lightWindows.matches ? 'paper' : 'midnight') : theme;
  const css = getComputedStyle(document.documentElement);
  api.setWindowTheme({ background: css.getPropertyValue('--side').trim(), text: css.getPropertyValue('--text').trim() });
  for (const b of $('themes').children) { b.setAttribute('aria-checked', b.dataset.value === theme); b.tabIndex = b.dataset.value === theme ? 0 : -1; }
  player.draw(); drawDrop();
}
for (const [value, label] of THEMES) {
  const b = element('button', undefined, 'theme'); b.type = 'button'; b.dataset.value = value; b.setAttribute('role', 'radio');
  const swatch = element('span', undefined, 'swatch'); swatch.dataset.theme = value === 'system' ? 'midnight' : value;
  swatch.append(element('i'), element('i'), element('i')); if (value === 'system') { const half = element('span', undefined, 'swatch half'); half.dataset.theme = 'paper'; half.append(element('i'), element('i'), element('i')); swatch.append(half); }
  b.append(swatch, element('span', label));
  b.onclick = () => { theme = value; store.set('theme2', theme); applyTheme(); };
  $('themes').append(b);
}
$('themes').addEventListener('keydown', e => {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!step) return;
  e.preventDefault(); const all = [...$('themes').children], next = all[(all.findIndex(b => b.dataset.value === theme) + step + all.length) % all.length]; next.click(); next.focus();
});
lightWindows.addEventListener('change', applyTheme);

// ---- Player and reader -----------------------------------------------------------------------------
const player = new Player({ audio: $('audio'), canvas: $('waveCanvas'), wave: $('wave'),
  onTime: (t, total) => { $('now').textContent = Model.clock(t); $('total').textContent = Model.clock(total); reader?.setTime(t); },
  onState: playing => { $('play').querySelector('use').setAttribute('href', playing ? '#i-pause' : '#i-play'); $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play'); } });
var reader = new Reader({ list: $('transcript'), scroller: $('scroller'), popover: $('popover'), player, onChange: changed, onMessage: toast });
let opening = 0, current = null, saveTimer = null, saving = Promise.resolve();

const SPEEDS = [.75, 1, 1.25, 1.5, 1.75, 2];
let speed = store.get('speed', 1);
function setSpeed(value) { speed = value; player.setSpeed(speed); $('speed').textContent = speed + '×'; store.set('speed', speed); }
const stepSpeed = by => setSpeed(SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, SPEEDS.indexOf(speed) + by))]);
$('speed').onclick = () => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]);
$('play').onclick = () => player.toggle();

function goHome() { opening++; reader.finishEdit(true); flushSave(); show('home'); }
function show(view) {
  if (view === 'home') { player.audio.pause(); reader.closePopover(); current = null; }
  $('home').hidden = view !== 'home'; $('readerView').hidden = view === 'home';
  $('newJob').toggleAttribute('aria-current', view === 'home'); if (view === 'home') { $('newJob').setAttribute('aria-current', 'page'); requestAnimationFrame(drawDrop); }
  markLibrary();
}

const PEOPLE = { one: 'One voice', several: 'Several people' };
const LANGUAGE = new Intl.DisplayNames('en', { type: 'language' });
function describe() {
  const r = current.result, bits = [r.duration ? Model.clock(r.duration) : '', r.language ? LANGUAGE.of(r.language) : '', r.mode ? r.mode[0].toUpperCase() + r.mode.slice(1) : '', PEOPLE[r.people] || '', current.edited ? 'Edited' : ''];
  $('readerMeta').textContent = bits.filter(Boolean).join('  ·  ');
}
function refreshTools() {
  const left = reader.doubts().length;
  $('checkNav').hidden = !left; $('nextDoubt').textContent = left === 1 ? '1 to check' : `${left} to check`;
  $('undo').disabled = !reader.past.length; $('redo').disabled = !reader.future.length;
}

async function openTranscript(id) {
  if (current?.id === id) return;
  const ticket = ++opening;
  reader.finishEdit(true); await flushSave();
  let result;
  try { result = await api.readTranscript(id); } catch (error) { return toast('This transcript could not be opened. ' + plain(error)); }
  if (ticket !== opening) return;      // something else was opened meanwhile
  const item = library.find(x => x.id === id);
  current = { id, name: item?.name || 'Transcript', result, edited: Boolean(result.edits) };
  const lines = result.edits ? result.edits.lines.map(line => ({ ...line, id: Model.newId() })) : Model.fromResult(result);
  $('readerTitle').textContent = stem(current.name); $('readerTitle').title = current.name;
  $('readerWarning').textContent = result.warning || ''; $('readerWarning').hidden = !result.warning;
  closeFind(); show('reader'); reader.open(lines); setPlayer(result.player); describe(); refreshTools(); $('readerTitle').focus({ preventScroll: true });
}
function setPlayer(source) {
  player.load(source, current.result.duration); player.setSpeed(speed);
  $('player').classList.toggle('empty', !source); $('noPlayer').hidden = Boolean(source); $('linkRecording').disabled = false;
  $('noPlayerText').textContent = 'This transcript has no playback audio yet.';
}
$('linkRecording').onclick = async () => {
  const id = current.id; $('linkRecording').disabled = true; $('noPlayerText').textContent = 'Preparing playback…';
  try { const source = await api.linkRecording(id); if (current?.id === id) setPlayer(source); }
  catch (error) { if (current?.id === id) { setPlayer(null); toast('That file could not be used. ' + plain(error)); } }
};

// ---- Autosave ----
function changed() {
  refreshTools(); if (!current) return;
  current.dirty = true; current.edited = true; describe(); clearTimeout(saveTimer); saveTimer = setTimeout(flushSave, 500);
}
function flushSave() {
  clearTimeout(saveTimer); const doc = current;
  if (!doc?.dirty) return saving;
  doc.dirty = false; const lines = reader.lines.map(({ id, ...line }) => line);
  return saving = saving.then(() => api.saveEdits({ id: doc.id, lines })).then(() => { const item = library.find(x => x.id === doc.id); if (item && !item.edited) { item.edited = true; drawLibrary(); } })
    .catch(error => { doc.dirty = true; toast('Your edits could not be saved. ' + plain(error), { label: 'Try again', run: flushSave }); });
}
addEventListener('beforeunload', flushSave); addEventListener('blur', flushSave);

// ---- Library ---------------------------------------------------------------------------------------
let library = [];
async function loadLibrary() { try { library = await api.listTranscripts(); } catch (error) { toast('Saved transcripts could not be listed. ' + plain(error)); } drawLibrary(); }
function drawLibrary() {
  const query = $('librarySearch').value.trim().toLowerCase(), box = $('library'); box.textContent = '';
  const today = new Date().setHours(0, 0, 0, 0), day = 864e5; let title = null, list;
  const shown = library.filter(x => (x.name + ' ' + (x.sourceFolder || '')).toLowerCase().includes(query));
  for (const item of shown) {
    const group = item.created >= today ? 'Today' : item.created >= today - day ? 'Yesterday' : item.created >= today - 6 * day ? 'This week' : 'Earlier';
    if (group !== title) { title = group; box.append(element('h2', group)); list = element('ul'); box.append(list); }
    const b = element('button', undefined, 'entry'); b.dataset.id = item.id; b.title = item.name;
    b.append(element('span', stem(item.name), 'entry-name'), element('small', [item.duration ? Model.clock(item.duration) : '', item.sourceFolder || '', item.edited ? 'edited' : ''].filter(Boolean).join(' · ')));
    b.onclick = () => openTranscript(item.id); const li = element('li'); li.append(b); list.append(li);
  }
  if (!shown.length) box.append(element('p', library.length ? 'No transcript has that name.' : 'Finished transcripts appear here.', 'hint'));
  markLibrary();
}
function markLibrary() { for (const b of $('library').querySelectorAll('.entry')) b.toggleAttribute('aria-current', b.dataset.id === current?.id); }
$('librarySearch').oninput = drawLibrary;
$('newJob').onclick = goHome;

// ---- Names lists -----------------------------------------------------------------------------------
let lists = [], draft = [], draftId = null;
function fillNames(selected = store.get('namesList', '')) {
  const box = $('namesList'); box.textContent = ''; box.append(new Option('None', ''));
  for (const list of lists) box.append(new Option(list.name || 'Untitled', list.id));
  box.append(new Option('Edit lists…', '+')); box.value = lists.some(l => l.id === selected) ? selected : ''; box.dataset.last = box.value;
}
$('namesList').onchange = e => { if (e.target.value === '+') { e.target.value = e.target.dataset.last; openNames(e.target.value); } else { e.target.dataset.last = e.target.value; store.set('namesList', e.target.value); } };
function openNames(id) { draft = structuredClone(lists); if (!draft.length) draft.push({ id: crypto.randomUUID(), name: '', terms: [] }); draftId = draft.some(l => l.id === id) ? id : draft[0].id; drawNames(); $('namesDialog').showModal(); $('listName').focus(); }
function drawNames() {
  const box = $('nameLists'); box.textContent = '';
  for (const list of draft) { const b = element('button', list.name || 'Untitled'); b.type = 'button'; b.toggleAttribute('aria-current', list.id === draftId); b.onclick = () => { draftId = list.id; drawNames(); }; const li = element('li'); li.append(b); box.append(li); }
  const list = draft.find(l => l.id === draftId); $('namesEdit').hidden = !list; $('removeList').hidden = !list;
  if (list) { $('listName').value = list.name; $('listTerms').value = list.terms.join('\n'); }
}
$('listName').oninput = e => { draft.find(l => l.id === draftId).name = e.target.value; $('nameLists').querySelector('[aria-current]').textContent = e.target.value || 'Untitled'; };
$('listTerms').oninput = e => { draft.find(l => l.id === draftId).terms = e.target.value.split(/[\n,]/).map(t => t.trim().slice(0, 80)).filter(Boolean); };
$('addList').onclick = () => { draftId = crypto.randomUUID(); draft.push({ id: draftId, name: '', terms: [] }); drawNames(); $('listName').focus(); };
$('removeList').onclick = () => { draft = draft.filter(l => l.id !== draftId); draftId = draft[0]?.id; drawNames(); };
$('openNames').onclick = () => openNames($('namesList').value);
$('namesForm').onsubmit = async e => {
  e.preventDefault(); const next = draft.filter(l => l.name.trim() || l.terms.length).map(l => ({ ...l, name: l.name.trim() || 'Untitled', terms: [...new Set(l.terms)] }));
  try { await api.saveNames(next); lists = next; fillNames(next.some(l => l.id === draftId) && !$('namesList').value ? draftId : $('namesList').value); store.set('namesList', $('namesList').value); $('namesDialog').close(); toast('Names lists saved.'); }
  catch (error) { toast('The lists could not be saved. ' + plain(error)); }
};

// ---- First-run downloads ---------------------------------------------------------------------------
const gb = bytes => (bytes / 1e9).toFixed(1);
let pace = null;         // where this download was when it started, to tell how long it still takes
function drawSetup({ parts, state, error, progress }) {
  const missing = parts && Object.keys(parts).some(p => p !== 'large-v3-turbo' && !parts[p].ready);
  $('setup').hidden = state === 'ready' || state === 'checking' || (!missing && state !== 'failed' && !progress);
  if ($('setup').hidden) return;
  $('setup').dataset.state = state;
  $('setupTitle').textContent = { failed: 'The download stopped', paused: 'Download paused' }[state] || (parts?.['large-v3']?.ready ? 'Downloading the second model' : 'Getting Whale Local ready');
  $('setupAction').textContent = { failed: 'Try again', paused: 'Resume' }[state] || 'Pause'; $('setupAction').onclick = () => api.setup(state === 'downloading' ? 'pause' : 'start');
  const usable = parts?.['large-v3']?.ready ? ' You can already transcribe. Until this is done, Whale works with one model and does not double-check.' : ' You can add files now; they start as soon as the speech model is here.';
  if (state === 'downloading' && progress) {
    if (pace?.part !== progress.part || pace.total !== progress.total || progress.done < pace.done) pace = { ...progress, at: Date.now() };
    const seconds = (Date.now() - pace.at) / 1000, speed = (progress.done - pace.done) / seconds, left = Math.ceil((progress.total - progress.done) / speed / 60);
    $('setupBar').value = progress.done / progress.total;
    $('setupText').textContent = (progress.note ? progress.note + '. ' : '') + `${progress.label}: ${gb(progress.done)} of ${gb(progress.total)} GB` + (seconds > 8 && speed > 1e4 && !progress.note ? `, about ${left} min left.` : '.') + usable;
  } else { pace = null; $('setupText').textContent = state === 'failed' ? error : state === 'paused' ? 'It goes on from where it stopped.' + usable : 'Starting the download.' + usable; }
}
api.onSetup(drawSetup); api.setup('status').then(drawSetup, () => {});

// ---- Queue -----------------------------------------------------------------------------------------
const STEPS = { whale: [['prepare', 'Read'], ['listen', 'First listen'], ['second', 'Second listen'], ['compare', 'Compare'], ['timing', 'Time words']], several: [['prepare', 'Read'], ['listen', 'First listen'], ['second', 'Second listen']], other: [['prepare', 'Read'], ['listen', 'Listen']] };
const MODE_NOTES = { whale: 'Whisper and Qwen both listen. Doubtful words are underlined, and a + shows where a word may be missing.', dolphin: 'One model, no second check. Only its own doubts are underlined.', cheetah: 'For a rough read. Expect more mistakes.' };
const jobs = []; let nextJob = 1, working = false;
const mode = () => document.querySelector('[name=mode]:checked').value;
const people = () => document.querySelector('[name=people]:checked').value;
const SEVERAL_NOTES = { whale: 'One model writes, a second one checks. Only the biggest doubts are underlined, about 10 per minute.', dolphin: 'One model, no second check. Only its biggest doubts are underlined.', cheetah: MODE_NOTES.cheetah };
function setModeNote() { store.set('mode', mode()); store.set('people', people()); $('modeNote').textContent = (people() === 'several' ? SEVERAL_NOTES : MODE_NOTES)[mode()]; }
$('modes').onchange = $('people').onchange = setModeNote;
$('language').onchange = e => store.set('language', e.target.value); $('speakerCount').onchange = e => store.set('speakerCount', e.target.value);

function addFiles(files) {
  const list = lists.find(l => l.id === $('namesList').value), count = Number($('speakerCount').value);
  for (const f of files) {
    if (!f.path) continue;
    jobs.push({ id: nextJob++, name: f.name, state: 'waiting', step: null, done: 0, options: { file: f.path, mode: mode(), people: people(), language: $('language').value, speakers: count !== 0, speakerCount: count || -1, names: list ? list.terms.join(', ') : '' } });
  }
  drawQueue(); work();
}
const stepsOf = job => [...(STEPS[job.options.mode === 'whale' && job.options.people === 'several' ? 'several' : job.options.mode] || STEPS.other), ...(job.options.speakers ? [['speakers', 'Speakers']] : [])];
function drawQueue() {
  const waiting = jobs.filter(j => j.state === 'waiting' || j.state === 'running').length;
  $('queueBlock').hidden = !jobs.length; $('queueBadge').hidden = !waiting; $('queueBadge').textContent = waiting; $('clearDone').hidden = !jobs.some(j => !['waiting', 'running'].includes(j.state));
  const box = $('queue'); box.textContent = ''; for (const job of jobs) { job.node = element('li', undefined, 'job'); box.append(job.node); drawJob(job); }
}
function drawJob(job) {
  const li = job.node; if (!li) return;
  if (job.state === 'running' && li.dataset.state === 'running') return updateJob(job);
  li.dataset.state = job.state; li.textContent = '';
  const head = element('div', undefined, 'job-head'), name = element('span', stem(job.name), 'job-name'); name.title = job.name; head.append(name, peopleChoice(job));
  const action = (label, run, className) => { const b = element('button', label, className || 'text-button'); b.onclick = run; head.append(b); };
  const note = { waiting: 'Waiting', cancelled: 'Cancelled', failed: job.error, done: 'Ready' }[job.state];
  if (note) head.append(element('span', note, 'job-note'));
  if (job.state === 'running') { head.append(job.label = element('span', '', 'job-note')); action('Cancel', () => cancel(job)); }
  if (job.state === 'waiting') action('Remove', () => { jobs.splice(jobs.indexOf(job), 1); drawQueue(); });
  if (job.state === 'done') action('Open', () => openTranscript(job.result.id), 'small');
  if (job.state === 'failed' || job.state === 'cancelled') action('Try again', () => { Object.assign(job, { state: 'waiting', step: null, done: 0, error: null }); drawQueue(); work(); });
  li.append(head);
  if (job.state === 'running') {
    const track = element('ol', undefined, 'steps'); job.bars = new Map();
    for (const [key, label] of stepsOf(job)) { const step = element('li'), bar = element('span', undefined, 'bar'), fill = element('i'); bar.append(fill); step.append(bar, element('span', label)); track.append(step); job.bars.set(key, { step, fill }); }
    li.append(track); updateJob(job);
  }
}
// Every file has its own choice; it can be changed until the file starts.
function peopleChoice(job) {
  if (job.state === 'running' || job.state === 'done') return element('span', PEOPLE[job.options.people], 'job-people');
  const box = element('span', undefined, 'job-switch'); box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Who is talking in ' + stem(job.name));
  for (const [value, label] of Object.entries(PEOPLE)) {
    const b = element('button', label); b.setAttribute('aria-pressed', job.options.people === value);
    b.onclick = () => { job.options.people = value; drawJob(job); job.node.querySelector('.job-switch [aria-pressed=true]').focus(); }; box.append(b);
  }
  return box;
}
function updateJob(job) {
  const order = stepsOf(job).map(s => s[0]), at = order.indexOf(job.step);
  order.forEach((key, i) => { const { step, fill } = job.bars.get(key), part = i < at ? 1 : i === at ? job.done : 0; fill.style.transform = `scaleX(${part})`; step.className = i < at ? 'past' : i === at ? (part ? 'active' : 'active unknown') : ''; });
  job.label.textContent = job.cancelling ? 'Stopping…' : (job.message || 'Starting') + (job.done ? `  ${Math.round(job.done * 100)}%` : '');
}
api.onJobEvent(e => {
  const job = jobs.find(j => j.id === e.jobId); if (!job || job.state !== 'running') return;
  const step = stepsOf(job).some(s => s[0] === e.step) ? e.step : job.step || 'prepare';
  if (step !== job.step) { job.step = step; job.done = 0; }
  if (e.message) job.message = e.message;
  if (e.stage === 'progress' && e.duration) job.done = Math.min(1, e.seconds / e.duration);
  drawJob(job);
});
function cancel(job) { job.cancelling = true; drawJob(job); api.cancelJob(); }
async function work() {
  if (working) return; working = true;
  for (let job; (job = jobs.find(j => j.state === 'waiting'));) {
    Object.assign(job, { state: 'running', step: 'prepare', done: 0, message: 'Opening', cancelling: false }); drawQueue();
    try {
      const result = await api.transcribe({ jobId: job.id, ...job.options });
      if (result.cancelled) job.state = 'cancelled';
      else {
        job.state = 'done'; job.result = result; await loadLibrary();
        if (!$('home').hidden && !jobs.some(j => j.state === 'waiting')) await openTranscript(result.id);
        else toast(`${stem(job.name)} is ready.`, { label: 'Open', run: () => openTranscript(result.id) });
      }
    } catch (error) { job.state = 'failed'; job.error = plain(error); }
    drawQueue();
  }
  working = false;
}
$('clearDone').onclick = () => { for (let i = jobs.length; i--;) if (!['waiting', 'running'].includes(jobs[i].state)) jobs.splice(i, 1); drawQueue(); };
$('dropzone').onclick = async () => addFiles(await api.pickAudio());
let dragDepth = 0;
addEventListener('dragenter', e => { e.preventDefault(); if (!dragDepth++) document.body.classList.add('dragging'); });
addEventListener('dragleave', () => { if (!--dragDepth) document.body.classList.remove('dragging'); });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging'); const files = [...e.dataTransfer.files].map(f => ({ name: f.name, path: api.pathForFile(f) })); if (files.length) { if ($('home').hidden) goHome(); addFiles(files); } });
api.onCloseBlocked(() => toast('A recording is still being transcribed.', { label: 'Cancel it', run: () => { const job = jobs.find(j => j.state === 'running'); if (job) cancel(job); } }));

// The drop area is a resting waveform, the same shape the player uses.
function drawDrop() {
  const canvas = $('dropWave'), w = canvas.clientWidth, h = canvas.clientHeight; if (!w) return;
  const scale = devicePixelRatio || 1; canvas.width = w * scale; canvas.height = h * scale;
  const c = canvas.getContext('2d'), colour = getComputedStyle(document.documentElement).getPropertyValue('--wave').trim(); c.scale(scale, scale); c.fillStyle = colour;
  for (let x = 0, i = 0; x < w; x += 7, i++) { const n = Math.abs(Math.sin(i * .31) * Math.sin(i * .113 + 1) * Math.sin(i * 1.7)), size = 4 + n * h * .8 * Math.sin(Math.PI * x / w); c.beginPath(); c.roundRect(x, (h - size) / 2, 3, size, 1.5); c.fill(); }
}
addEventListener('resize', drawDrop);

// ---- Search bar ----
const findOptions = () => ({ matchCase: $('findCase').checked, whole: $('findWhole').checked });
function countHits() { $('findCount').textContent = $('findText').value ? (reader.hits.length ? `${reader.hit + 1} of ${reader.hits.length}` : 'No matches') : ''; for (const id of ['replaceOne', 'replaceAll', 'findPrev', 'findNext']) $(id).disabled = !reader.hits.length; }
const runFind = () => { reader.search($('findText').value, findOptions()); countHits(); };
function openFind() { const chosen = getSelection().toString().trim(); $('findBar').hidden = false; if (chosen && chosen.length < 80) $('findText').value = chosen; $('findText').focus(); $('findText').select(); runFind(); }
function closeFind() { $('findBar').hidden = true; reader.clearSearch(); }
$('openFind').onclick = () => $('findBar').hidden ? openFind() : closeFind(); $('closeFind').onclick = closeFind;
$('findText').oninput = $('findCase').onchange = $('findWhole').onchange = runFind;
$('findBar').onsubmit = e => { e.preventDefault(); reader.stepHit(1); countHits(); };
$('findPrev').onclick = () => { reader.stepHit(-1); countHits(); };
$('replaceOne').onclick = () => { reader.replace($('replaceText').value, false); countHits(); };
$('replaceAll').onclick = () => { const n = reader.replace($('replaceText').value, true); countHits(); toast(`Replaced ${n} ${n === 1 ? 'match' : 'matches'}.`, { label: 'Undo', run: () => reader.undo() }); };
$('replaceText').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('replaceOne').click(); } };

$('undo').onclick = () => reader.undo(); $('redo').onclick = () => reader.redo();
$('nextDoubt').onclick = () => reader.stepDoubt(1); $('prevDoubt').onclick = () => reader.stepDoubt(-1);
$('more').onclick = () => {
  const box = $('popover'); if (box.matches(':popover-open')) return reader.closePopover();
  box.textContent = ''; const menu = element('div', undefined, 'menu');
  const add = (label, run, off) => { const b = element('button', label); b.disabled = Boolean(off); b.onclick = () => { reader.closePopover(); run(); }; menu.append(b); };
  add('Copy all text', async () => { await navigator.clipboard.writeText(Model.toTxt(reader.lines)); toast('Copied.'); });
  add('Go back to the original', restoreOriginal, !current.edited); box.append(menu); reader.place($('more'));
};
async function restoreOriginal() {
  await flushSave(); const doc = current;
  try { await api.restoreOriginal(doc.id); } catch (error) { return toast('Could not go back to the original. ' + plain(error)); }
  reader.apply(Model.fromResult(doc.result)); clearTimeout(saveTimer); doc.dirty = false; doc.edited = false; const item = library.find(x => x.id === doc.id); if (item) item.edited = false; drawLibrary(); describe(); refreshTools();
  toast('Back to the original.', { label: 'Undo', run: () => reader.undo() });
}

// ---- Export ----
const captionOptions = () => ({ maxChars: Math.min(120, Math.max(8, Number($('maxChars').value) || Model.DEFAULTS.maxChars)), maxWords: Math.max(0, Number($('maxWords').value) || 0), maxLines: Number($('maxLines').value) });
function exportFiles() {
  const lines = reader.lines, speakers = $('withSpeakers').checked, files = [];
  if ($('asTxt').checked) files.push({ type: 'txt', content: Model.toTxt(lines, { times: $('withTimes').checked, speakers }) });
  if ($('asSrt').checked) files.push({ type: 'srt', content: Model.toSrt(lines, captionOptions(), speakers) });
  if ($('asJson').checked) files.push({ type: 'json', content: Model.toJson(speakers ? lines : lines.map(l => ({ ...l, speaker: null })), { name: current.name, language: current.result.language, duration: current.result.duration }) });
  return files;
}
function drawExport() {
  const files = exportFiles(); $('captionSettings').hidden = !$('asSrt').checked; $('saveExport').disabled = !files.length; $('saveExport').textContent = files.length > 1 ? `Save ${files.length} files` : 'Save file';
  const shown = files.find(f => f.type === 'srt') || files[0]; $('previewTitle').textContent = shown ? 'Preview, .' + shown.type : 'Preview';
  $('exportPreview').textContent = shown ? shown.content.slice(0, 1400) : 'Choose at least one format.';
}
$('openExport').onclick = () => { reader.finishEdit(true); const o = store.get('captions', Model.DEFAULTS); $('maxChars').value = o.maxChars; $('maxWords').value = o.maxWords || ''; $('maxLines').value = o.maxLines; $('exportError').hidden = true; drawExport(); $('exportDialog').showModal(); };
$('exportForm').oninput = () => { store.set('captions', captionOptions()); drawExport(); };
$('exportForm').onsubmit = async e => { e.preventDefault(); try { const saved = await api.exportFiles({ name: current.name, files: exportFiles() }); if (saved) { $('exportDialog').close(); toast('Saved.'); } } catch (error) { $('exportError').textContent = 'The files could not be saved. ' + plain(error); $('exportError').hidden = false; } };

// ---- Settings and updates ----
$('openSettings').onclick = () => $('settingsDialog').showModal();
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();
const setSize = px => document.documentElement.style.setProperty('--reading', px + 'px');
$('textSize').value = store.get('textSize', 17); setSize($('textSize').value); $('textSize').oninput = e => { setSize(e.target.value); store.set('textSize', Number(e.target.value)); };
$('followVoice').checked = reader.follow = store.get('follow', true); $('followVoice').onchange = e => { reader.follow = e.target.checked; store.set('follow', reader.follow); };
$('checkUpdates').onclick = () => api.checkForUpdates();
api.onAppUpdate(({ state, version, percent, manual }) => {
  const text = { checking: 'Checking…', available: `Version ${version} is downloading.`, 'up-to-date': 'You have the latest version.', downloading: `Downloading, ${percent}%`, downloaded: 'Ready. It installs when no recording is running.', installing: 'Restarting to install the update.', error: manual ? 'Updates work only in the installed app, or you are offline.' : '' }[state];
  if (text) { $('updateStatus').textContent = text; if (state === 'installing') toast(text); }
});

// ---- Keyboard ----
addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]')) return;
  const typing = e.target.closest('input, textarea, select, [contenteditable]'), open = !$('readerView').hidden, command = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
  if (!open) return;
  if (command && key === 'f') { e.preventDefault(); return openFind(); }
  if (e.key === 'Escape') { if (reader.doubt || $('popover').matches(':popover-open')) reader.closePopover(); else if (!$('findBar').hidden) closeFind(); return; }
  if (typing) return;
  if (command && key === 'z') { e.preventDefault(); return e.shiftKey ? reader.redo() : reader.undo(); }
  if (command && key === 'y') { e.preventDefault(); return reader.redo(); }
  if (command || e.altKey) return;
  if (key === ' ') { e.preventDefault(); return player.toggle(); }
  const act = { n: () => reader.stepDoubt(e.shiftKey ? -1 : 1), a: () => reader.settleDoubt(true), k: () => reader.settleDoubt(false), r: () => reader.doubt && reader.replay(),
    '[': () => stepSpeed(-1), ']': () => stepSpeed(1), arrowleft: () => player.seek(player.time - 3), arrowright: () => player.seek(player.time + 3) }[key];
  if (act) { e.preventDefault(); act(); }
  if (key === 'e' && reader.activeLine) { e.preventDefault(); reader.edit(reader.activeLine); }
});

// ---- Start ----
for (const [name, first] of [['mode', 'whale'], ['people', 'one']]) { const m = document.querySelector(`[name=${name}][value="${store.get(name, first)}"]`); if (m) m.checked = true; }
$('language').value = store.get('language', 'auto'); $('speakerCount').value = store.get('speakerCount', '0'); setModeNote(); setSpeed(speed);
api.getNames().then(found => { lists = found; fillNames(); }, () => fillNames());
applyTheme(); show('home'); loadLibrary(); document.fonts.ready.then(drawDrop);
