'use strict';
const api = window.transcriber;
const $ = id => document.getElementById(id);
const element = (tag, text, className) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (className) n.className = className; return n; };
const icon = name => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#i-' + name); s.append(u); return s; };
// Settings live in settings.json next to the transcripts. Up to 0.2 they were in the browser storage, which is read once and left alone.
// What the preload hands over is read-only, so the page works on its own copy.
const settings = api.settings ? structuredClone(api.settings) : Object.fromEntries(Object.keys(localStorage).flatMap(key => { try { return [[key, JSON.parse(localStorage.getItem(key))]]; } catch { return []; } }));
const saveSettings = () => api.saveSettings(settings).catch(() => {});
const store = { get: (key, fallback) => settings[key] ?? fallback, set: (key, value) => { if (JSON.stringify(settings[key]) === JSON.stringify(value)) return; settings[key] = value; saveSettings(); } };
if (!api.settings) saveSettings();
// On a Mac the same window says Mac things. Runs once, before anything is drawn.
if (api.mac) {
  document.documentElement.classList.add('mac');
  const say = text => text.replace(/\bthis PC\b/g, 'this Mac').replace('Ctrl+Y', '⇧⌘Z').replace(/Ctrl\+/g, '⌘');
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (walk.nextNode()) if (say(walk.currentNode.data) !== walk.currentNode.data) walk.currentNode.data = say(walk.currentNode.data);
  for (const n of document.querySelectorAll('[title]')) n.title = say(n.title);
}
const PC = api.mac ? 'Mac' : 'PC';
const plain = error => String(error?.message || error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
const stem = name => name.replace(/\.[^.]+$/, '');

let toastTimer;
function toast(message, action) {
  const box = $('toast'); box.textContent = message;
  if (action) { const b = element('button', action.label); b.onclick = () => { box.classList.remove('show'); action.run(); }; box.append(b); }
  box.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => box.classList.remove('show'), action ? 7000 : 3200);
}

// An error that is not the user's own mistake can be reported right there.
const problem = (message, part) => toast(message, { label: 'Report', run: () => openReport(part) });
addEventListener('error', e => api.noteError(e.error?.stack || e.message)); addEventListener('unhandledrejection', e => api.noteError(e.reason?.stack || String(e.reason)));

// ---- Themes ---------------------------------------------------------------------------------------
const THEMES = window.WHALE_THEMES = [['system', api.mac ? 'Follow macOS' : 'Follow Windows'], ['midnight', 'Midnight'], ['paper', 'Paper'], ['deepsea', 'Deep Sea'], ['ember', 'Ember'], ['mono', 'Mono'], ['violet', 'Violet Night']];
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
function setSpeed(value) { speed = value; player.setSpeed(speed); $('speed').value = speed; store.set('speed', speed); }
const stepSpeed = by => setSpeed(SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, SPEEDS.indexOf(speed) + by))]);
$('speed').options = SPEEDS.map(value => ({ value: String(value), label: value + '×' }));
// After a click the next Space plays again, instead of opening the menu once more.
$('speed').onchange = e => { setSpeed(Number(e.target.value)); if (!e.target.button.matches(':focus-visible')) $('play').focus({ preventScroll: true }); };
$('play').onclick = () => player.toggle();

function goHome() { opening++; reader.finishEdit(true); flushSave(); show('home'); }
function show(view) {
  if (view === 'home') { player.audio.pause(); reader.closePopover(); current = null; }
  $('home').hidden = view !== 'home'; $('readerView').hidden = view === 'home';
  $('newJob').toggleAttribute('aria-current', view === 'home'); if (view === 'home') { $('newJob').setAttribute('aria-current', 'page'); requestAnimationFrame(drawDrop); }
  Library.mark(current?.id);
}

const MODES = { whale: 'Best', dolphin: 'Balanced', cheetah: 'Fast' };
const PEOPLE = { one: 'One voice', several: 'Several people' };
const LANGUAGE = new Intl.DisplayNames('en', { type: 'language' });
function describe() {
  const r = current.result, bits = [r.duration ? Model.clock(r.duration) : '', r.language ? LANGUAGE.of(r.language) : '', MODES[r.mode] || '', PEOPLE[r.people] || '', current.edited ? 'Edited' : ''];
  $('readerMeta').textContent = bits.filter(Boolean).join('  ·  ');
}
function refreshTools() {
  const left = reader.doubts().length;
  $('checkNav').hidden = !left; $('nextDoubt').textContent = left === 1 ? '1 to check' : `${left} to check`;
  $('undo').disabled = !reader.past.length; $('redo').disabled = !reader.future.length;
}

async function openTranscript(id) {
  const ticket = ++opening;            // first, so that going back to the open one also stops another that is still loading
  if (current?.id === id) return;
  reader.finishEdit(true); await flushSave();
  let result;
  try { result = await api.readTranscript(id); } catch (error) { return problem('This transcript could not be opened. ' + plain(error), 'Reading and editing'); }
  if (ticket !== opening) return;      // something else was opened meanwhile
  const item = Library.item(id);
  current = { id, session: ticket, name: item?.name || 'Transcript', result, edited: Boolean(result.edits) };
  const lines = result.edits ? result.edits.lines.map(line => ({ ...line, id: Model.newId() })) : Model.fromResult(result);
  $('readerTitle').textContent = stem(current.name); $('readerTitle').title = current.name;
  $('readerWarning').textContent = result.warning || ''; $('readerWarning').hidden = !result.warning;
  closeFind(); show('reader'); reader.open(lines, result.claude); setPlayer(result.player); describe(); refreshTools(); $('readerTitle').focus({ preventScroll: true });
}
function setPlayer(source) {
  player.load(source, current.result.duration); player.setSpeed(speed);
  $('player').classList.toggle('empty', !source); $('noPlayer').hidden = Boolean(source); $('linkRecording').disabled = false;
  $('noPlayerText').textContent = 'This transcript has no playback audio yet.';
}
$('linkRecording').onclick = async () => {
  const id = current.id; $('linkRecording').disabled = true; $('noPlayerText').textContent = 'Preparing playback…';
  try { const source = await api.linkRecording(id); if (current?.id === id) setPlayer(source); }
  catch (error) { if (current?.id === id) { setPlayer(null); problem('That file could not be used. ' + plain(error), 'Playback'); } }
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
  return saving = saving.then(() => api.saveEdits({ id: doc.id, lines, session: doc.session })).then(() => { const item = Library.item(doc.id); if (item && !item.edited) { item.edited = true; Library.draw(); } })
    .catch(error => { doc.dirty = true; toast('Your edits could not be saved. ' + plain(error), { label: 'Try again', run: flushSave }); });
}
addEventListener('beforeunload', flushSave); addEventListener('blur', flushSave);

// ---- Library ---------------------------------------------------------------------------------------
const loadLibrary = () => Library.load();
Library.start({ open: id => openTranscript(id), changed: drawFolderChoice });
// Which folder new transcriptions go to: the one that is open in the list. It can also be chosen here.
function drawFolderChoice({ folders, current }) {
  const box = $('saveIn'); box.options = [...folders.map(f => ({ value: f.id, label: f.name })), { action: true, value: 'new', label: 'New folder…' }]; box.value = current;
}
$('saveIn').onchange = e => Library.show(e.target.value);
$('saveIn').addEventListener('action', () => Library.nameFolder(null));
$('newJob').onclick = goHome;

// ---- Where the data is -----------------------------------------------------------------------------
async function showStorage(action) {
  const { root, moved, problem, backups } = await api.storage(action);
  $('dataFolder').textContent = root; $('backupFolder').textContent = backups;
  $('storageNotice').hidden = !problem;
  if (problem) $('storageNotice').textContent = `Your transcripts could not be moved to their permanent folder yet: ${problem} They are safe and still in the old folder. Foxribe tries again at the next start.`;
  else if (moved && !action) toast('Your transcripts now live in a permanent folder. The old copy is still there.');
}
$('openData').onclick = () => showStorage('data'); $('openBackups').onclick = () => showStorage('backups');

// ---- Names lists -----------------------------------------------------------------------------------
let lists = [], draft = [], draftId = null;
function fillNames(selected = store.get('namesList', '')) {
  const box = $('namesList'); box.options = [{ value: '', label: 'None' }, ...lists.map(l => ({ value: l.id, label: l.name || 'Untitled' })), { action: true, value: 'new', label: 'New list…' }, { action: true, value: 'edit', label: 'Edit lists…' }]; box.value = selected;
}
$('namesList').onchange = e => store.set('namesList', e.target.value);
$('namesList').addEventListener('action', e => { openNames($('namesList').value); if (e.detail === 'new' && lists.length) $('addList').click(); });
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
  catch (error) { problem('The lists could not be saved. ' + plain(error), 'Something else'); }
};

// ---- First-run downloads ---------------------------------------------------------------------------
const gb = bytes => (bytes / 1e9).toFixed(1);
function drawSetup(status) {
  const { parts, queue, state, error, progress, free, drive } = status, box = $('setup'), ready = parts?.['large-v3']?.ready;
  box.hidden = state === 'ready' || state === 'checking'; box.dataset.state = state; drawCard(status);
  for (const id of ['setupBar', 'setupText', 'setupAction']) $(id).hidden = box.dataset.state === 'card' || (id === 'setupBar' && state === 'ask');
  if (box.dataset.state === 'card' || box.hidden) return;
  const left = (queue || []).filter(p => parts?.[p] && !parts[p].ready), size = left.reduce((n, p) => n + parts[p].size - (parts[p].held || 0), 0), room = left.reduce((n, p) => n + (parts[p].room || 0), 0);
  $('setupTitle').textContent = { ask: `Foxribe needs ${gb(size)} GB of speech models`, failed: 'The download stopped', paused: 'Download paused' }[state] || (ready ? 'Downloading the second model' : 'Getting Foxribe ready');
  $('setupAction').textContent = { ask: 'Download', failed: 'Try again', paused: 'Resume' }[state] || 'Pause'; $('setupAction').classList.toggle('primary', state === 'ask');
  $('setupReport').hidden = state !== 'failed'; $('setupAction').onclick = () => api.setup(state === 'downloading' ? 'pause' : 'start').then(drawSetup);
  const usable = ready ? ' You can already transcribe. Until this is done, Best works with one model and does not double-check.' : ' You can add files now; they start as soon as the speech model is here.';
  if (state === 'downloading' && progress) {
    const { label, note, done, total, speed, left: seconds } = progress;
    $('setupBar').value = done / total;
    $('setupText').textContent = (note ? note + '. ' : '') + `${label}: ${gb(done)} of ${gb(total)} GB` + (speed && !note ? `, ${(speed / 1e6).toFixed(1)} MB/s` : '') + (seconds && !note ? `, about ${wait(seconds)} left.` : '.') + usable;
  } else if (state === 'ask') $('setupText').textContent = `One download, once. After that everything works without internet. ${left.length > 1 ? `The first ${gb(parts['large-v3'].size)} GB are enough to start; the rest comes while you work. ` : ''}` +
    (api.mac ? (free && room > free ? `This Mac has only ${gb(free)} GB free and ${gb(room)} GB is needed: free up some space first.` : `Needs ${gb(room)} GB of space, ${gb(free)} GB is free.`) : free && room > free ? `Drive ${drive} has only ${gb(free)} GB free and ${gb(room)} GB is needed: free up some space first.` : `Needs ${gb(room)} GB on drive ${drive}, ${gb(free)} GB is free.`);
  else $('setupText').textContent = state === 'failed' ? error : state === 'paused' ? 'It goes on from where it stopped.' + usable : 'Starting the download.' + usable;
}
const wait = seconds => seconds < 90 ? 'a minute' : seconds < 5400 ? `${Math.round(seconds / 60)} min` : `${(seconds / 3600).toFixed(1)} hours`;
// Without a card that can run the models, say what to expect and what to pick.
function drawCard({ card, memory, parts, state }) {
  const small = card && memory && memory < (api.mac ? 15e9 : 5.5e9), show = parts && (!card || small); $('cardText').hidden = !show; if (!show) return;
  $('cardText').textContent = api.mac ? `This Mac has ${Math.round(memory / 2 ** 30)} GB of memory. That is enough for one model at a time, so Best works like Balanced here: no second check. Two models need 16 GB.` : card ? `Your graphics card has ${Math.round(memory / 1.07e9)} GB of memory. That is enough for one model, so Best works like Balanced here: no second check.`
    : 'No NVIDIA graphics card was found, so the processor does the work. That is much slower: count on several minutes for one minute of audio with Best or Balanced. Fast is the better choice here. If this PC has an NVIDIA card, install its newest driver and restart.';
  if (state === 'ready' || state === 'checking') { $('setup').hidden = false; $('setup').dataset.state = 'card'; $('setupTitle').textContent = card ? `One model on this ${PC}` : 'Runs on the processor'; }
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

// "Detect automatically" first, then the last three that were used, then all of them. "Double-checked": both models know the language.
const languageRow = ([code, name, own, also], group) => ({ value: code, label: name, note: own === name ? '' : own, lang: code, find: also, tag: BOTH.has(code) ? 'Double-checked' : '', group });
function fillLanguages() {
  const box = $('language'), now = box.value || store.get('language', 'auto'), recent = store.get('recentLanguages', []).map(code => LANGUAGES.find(l => l[0] === code)).filter(Boolean);
  box.options = [{ value: 'auto', label: 'Detect automatically' }, ...recent.map(l => languageRow(l, 'Recently used')), ...LANGUAGES.map(l => languageRow(l, 'All languages'))]; box.value = now;
}
$('language').addEventListener('opening', fillLanguages);
$('language').onchange = e => { const code = e.target.value; store.set('language', code); if (code !== 'auto') store.set('recentLanguages', [code, ...store.get('recentLanguages', []).filter(x => x !== code)].slice(0, 3)); };
 $('speakerCount').onchange = e => store.set('speakerCount', e.target.value);

function addFiles(files) {
  const list = lists.find(l => l.id === $('namesList').value), count = Number($('speakerCount').value);
  for (const f of files) {
    if (!f.path) continue;
    jobs.push({ id: nextJob++, name: f.name, state: 'waiting', step: null, done: 0, options: { file: f.path, mode: mode(), people: people(), language: $('language').value, speakers: count !== 0, speakerCount: count || -1, names: list ? list.terms.join(', ') : '', folder: Library.state.current } });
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
  if (job.state === 'waiting') action('Remove', () => { job.state = 'cancelled'; tellClaude(job); jobs.splice(jobs.indexOf(job), 1); drawQueue(); });
  if (job.state === 'done') action('Open', () => openTranscript(job.result.id), 'small');
  if (job.state === 'failed' || job.state === 'cancelled') action('Try again', () => { Object.assign(job, { state: 'waiting', step: null, done: 0, error: null }); drawQueue(); work(); });
  if (job.state === 'failed') action('Report', () => openReport('Transcribing', job.options));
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
  drawJob(job); tellClaude(job);
});
// Recordings Claude added wait in the same queue. Claude hears how they are doing and can only cancel its own.
function tellClaude(job) { if (job.claude) api.claudeJob({ key: job.claude, state: job.state, step: stepsOf(job).find(s => s[0] === job.step)?.[1] || '', message: job.message || '', done: job.done, id: job.result?.id, error: job.error || '' }); }
api.onClaudeFiles(({ files, options }) => {
  for (const f of files) jobs.push({ id: nextJob++, claude: f.key, name: f.name, state: 'waiting', step: null, done: 0, options: { ...options, file: f.path, by: 'claude' } });
  drawQueue(); work(); toast(`Claude added ${files.length === 1 ? stem(files[0].name) : files.length + ' recordings'}.`);
});
api.onClaudeCancel(key => {
  const job = jobs.find(j => j.claude === key);
  if (job?.state === 'running') cancel(job); else if (job?.state === 'waiting') { job.state = 'cancelled'; tellClaude(job); drawQueue(); }
});
function cancel(job) { job.cancelling = true; drawJob(job); api.cancelJob(); }
async function work() {
  if (working) return; working = true;
  for (let job; (job = jobs.find(j => j.state === 'waiting'));) {
    Object.assign(job, { state: 'running', step: 'prepare', done: 0, message: 'Opening', cancelling: false }); drawQueue(); tellClaude(job);
    try {
      const result = await api.transcribe({ jobId: job.id, ...job.options });
      if (result.cancelled) job.state = 'cancelled';
      else {
        job.state = 'done'; job.result = result; await loadLibrary();
        if (!job.claude && !$('home').hidden && !jobs.some(j => j.state === 'waiting')) await openTranscript(result.id);
        else toast(`${stem(job.name)} is ready.`, { label: 'Open', run: () => openTranscript(result.id) });
      }
    } catch (error) { job.state = 'failed'; job.error = plain(error); }
    drawQueue(); tellClaude(job);
  }
  working = false;
}
$('clearDone').onclick = () => { for (let i = jobs.length; i--;) if (!['waiting', 'running'].includes(jobs[i].state)) jobs.splice(i, 1); drawQueue(); };
$('dropzone').onclick = async () => addFiles(await api.pickAudio());
let dragDepth = 0;
const fromOutside = e => e.dataTransfer.types.includes('Files');
addEventListener('dragenter', e => { if (!fromOutside(e)) return; e.preventDefault(); if (!dragDepth++) document.body.classList.add('dragging'); });
addEventListener('dragleave', e => { if (fromOutside(e) && !--dragDepth) document.body.classList.remove('dragging'); });
addEventListener('dragover', e => { if (fromOutside(e)) e.preventDefault(); });
addEventListener('drop', e => { if (!fromOutside(e)) return; e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging'); const files = [...e.dataTransfer.files].map(f => ({ name: f.name, path: api.pathForFile(f) })); if (files.length) { if ($('home').hidden) goHome(); addFiles(files); } });
api.onCloseBlocked(() => toast('A recording is still being transcribed.', { label: 'Cancel it', run: () => { const job = jobs.find(j => j.state === 'running'); if (job) cancel(job); else api.cancelJob(); } }));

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
  add('Move to a folder…', () => Library.moveMenu(current.id, $('more')));
  add('Go back to the original', restoreOriginal, !current.edited); box.append(menu); reader.place($('more'));
  const doc = current;
  api.listVersions(doc.id).then(all => {
    if (!all.length || !menu.isConnected || current !== doc) return;
    menu.append(element('h3', 'Earlier versions')); for (const at of all.slice(0, 8)) add(new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }), () => openVersion(at));
    reader.place($('more'));
  }, () => {});
};
async function openVersion(at) {
  const doc = current; await flushSave(); let lines;
  try { lines = await api.readVersion({ id: doc.id, at }); } catch (error) { return problem('That version could not be read. ' + plain(error), 'Reading and editing'); }
  if (current !== doc) return;
  doc.session = ++opening;             // what is on screen now becomes an earlier version too
  reader.apply(lines.map(line => ({ ...line, id: Model.newId() }))); toast('Earlier version opened.', { label: 'Undo', run: () => reader.undo() });
}
async function restoreOriginal() {
  await flushSave(); const doc = current;
  try { await api.restoreOriginal(doc.id); } catch (error) { return problem('Could not go back to the original. ' + plain(error), 'Reading and editing'); }
  reader.apply(Model.fromResult(doc.result)); clearTimeout(saveTimer); doc.dirty = false; doc.edited = false; const item = Library.item(doc.id); if (item) item.edited = false; Library.draw(); describe(); refreshTools();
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
$('openExport').onclick = () => { reader.finishEdit(true); triedTimes = false; const o = store.get('captions', Model.DEFAULTS); $('maxChars').value = o.maxChars; $('maxWords').value = o.maxWords || ''; $('maxLines').value = o.maxLines; $('exportError').hidden = true; drawExport(); $('exportDialog').showModal(); };
$('exportForm').oninput = () => { store.set('captions', captionOptions()); drawExport(); };
// Files with times need real ones: words that were typed later are found in the recording first.
let triedTimes = false;
async function realTimes() {
  if (triedTimes || !Model.guessed(reader.lines) || !($('asJson').checked || $('asSrt').checked)) return true;
  const doc = current, button = $('saveExport'); button.disabled = true; button.textContent = 'Timing the changed words…'; triedTimes = true;
  let why = 'There is no recording to find them in.';
  try { const lines = await api.measureTimes({ id: doc.id, lines: reader.lines }); if (current === doc && lines !== reader.lines) reader.setTimes(lines); } catch (error) { why = plain(error); }
  drawExport(); if (current !== doc) return false;
  const left = reader.lines.flatMap(line => line.words).filter(w => w.est).length;
  if (!left) return true;
  $('exportError').textContent = `${left} ${left === 1 ? 'word has' : 'words have'} only an estimated time. ${why} Save again to export anyway; the JSON marks them "estimated".`; $('exportError').hidden = false; return false;
}
$('exportForm').onsubmit = async e => { e.preventDefault(); $('exportError').hidden = true; try { if (!await realTimes()) return; const saved = await api.exportFiles({ name: current.name, files: exportFiles() }); if (saved) { $('exportDialog').close(); toast('Saved.'); } } catch (error) { $('exportError').textContent = 'The files could not be saved. ' + plain(error); $('exportError').hidden = false; } };

// ---- Trim ----
// The same cut list Claude uses. Nothing happens to the recording: the result is a new file for Premiere.
let trimming = null;
const span = seconds => seconds < 60 ? seconds.toFixed(1) + ' s' : Model.clock(seconds);
$('openTrim').onclick = async () => {
  reader.finishEdit(true); await flushSave(); player.audio.pause();
  trimming = { id: current.id, rows: [], off: new Set(), on: new Set(), skips: null, job: null, playing: null };
  $('trimPause').value = String(store.get('trimPause', .8)); $('trimResult').hidden = true; $('trimPlay').disabled = !player.loaded; $('trimPlay').title = player.loaded ? '' : 'This transcript has no playback audio yet.';
  $('trimDialog').showModal(); loadTrim();
};
async function loadTrim() {
  const t = trimming, before = new Map(t.rows.map(r => [r.kind + r.start.toFixed(2) + r.end.toFixed(2), t.on.has(r.n)])); $('trimList').textContent = ''; $('trimSummary').textContent = 'Looking for retakes, false starts, fillers and pauses…'; $('trimSave').disabled = true; stopTrimPlay();
  try {
    const found = await api.trimList({ id: t.id, pause: Number($('trimPause').value) }); if (trimming !== t) return;
    Object.assign(t, { plan: found.plan, rows: found.rows, duration: found.duration, guessed: found.guessed, on: new Set(found.rows.filter(r => before.get(r.kind + r.start.toFixed(2) + r.end.toFixed(2)) ?? r.sure).map(r => r.n)) });
  } catch (error) { if (trimming === t) $('trimSummary').textContent = plain(error); return; }
  const list = $('trimList');
  for (const row of t.rows) {
    const li = element('li'), box = element('input'), said = element('label', undefined, 'said'), hear = element('button', 'Hear it', 'small'); box.type = 'checkbox'; box.checked = t.on.has(row.n); box.id = 'cut' + row.n; said.htmlFor = box.id; li.dataset.n = row.n;
    box.onchange = () => { t.on[box.checked ? 'add' : 'delete'](row.n); trimChanged(); };
    said.append(element('b', row.kind === 'pause' ? `${(row.end - row.start).toFixed(1)} s of silence${row.near ? ` after “${row.near}”` : ' at the start'}` : row.text));
    if (row.instead) said.append(element('small', `Kept instead, at ${Model.clock(row.instead.at)}: ${row.instead.text}`));
    if (!row.sure) said.append(element('small', row.voice ? 'A voice may be in this pause. Listen first.' : 'Not sure. Listen first.'));
    hear.type = 'button'; hear.disabled = !player.loaded; hear.onclick = () => playTrim({ from: Math.max(0, row.start - .8), to: row.end + .8, row: row.n, skips: [] });
    li.append(box, element('span', Model.clock(row.start), 'at'), element('span', { pause: 'Pause', filler: 'Filler', retake: 'Retake', 'false start': 'False start' }[row.kind] || row.kind, 'kind'), said, hear); list.append(li);
  }
  if (!t.rows.length) list.append(element('p', 'Nothing to cut was found.', 'hint'));
  trimChanged();
}
async function trimChanged() {
  const t = trimming; stopTrimPlay(); $('trimSave').disabled = !t.on.size || Boolean(t.job); let skips;
  try { skips = await api.trimSkips({ id: t.id, plan: t.plan, cuts: [...t.on] }); } catch (error) { $('trimSummary').textContent = plain(error); return; }
  if (trimming !== t) return;
  t.skips = skips; const gone = skips.reduce((n, [a, b]) => n + Math.max(0, b - a), 0);
  $('trimSummary').textContent = `${t.on.size} of ${t.rows.length} cuts, ${span(t.duration || 0)} becomes about ${span(Math.max(0, (t.duration || 0) - gone))}`;
}
const tickAll = pick => () => { for (const row of trimming.rows) { const on = pick(row); trimming.on[on ? 'add' : 'delete'](row.n); const box = $('cut' + row.n); if (box) box.checked = on; } trimChanged(); };
$('trimSure').onclick = tickAll(row => row.sure); $('trimNone').onclick = tickAll(() => false);
$('trimPause').onchange = e => { store.set('trimPause', Number(e.target.value)); loadTrim(); };
function playTrim(what) { stopTrimPlay(); trimming.playing = what; if (what.row) $('trimList').querySelector(`[data-n="${what.row}"]`).classList.add('playing'); else $('trimPlay').querySelector('span').textContent = 'Stop'; player.seek(what.from); player.audio.play().catch(() => {}); followTrim(); }
function stopTrimPlay() { if (!trimming?.playing) return; trimming.playing = null; player.audio.pause(); for (const li of $('trimList').querySelectorAll('.playing')) li.classList.remove('playing'); $('trimPlay').querySelector('span').textContent = 'Play the trimmed version'; }
function followTrim() {
  const p = trimming?.playing; if (!p) return; const now = player.time;
  if (now >= p.to || player.audio.ended) return stopTrimPlay();
  const skip = p.skips.find(([a, b]) => now >= a - .01 && now < b - .02); if (skip) { if (skip[1] >= p.to - .05) return stopTrimPlay(); player.seek(skip[1]); }
  requestAnimationFrame(followTrim);
}
$('trimPlay').onclick = () => { if (trimming.playing) return stopTrimPlay(); playTrim({ from: 0, to: trimming.duration || player.duration, skips: trimming.skips || [] }); };
$('trimDialog').onclose = () => { stopTrimPlay(); if (!trimming?.job) trimming = null; };
$('trimCancel').onclick = () => { if (trimming?.job) api.trimCancel(trimming.job); };
$('trimForm').onsubmit = async e => {
  e.preventDefault(); const t = trimming, box = $('trimResult'), say = (text, bad) => { box.textContent = text; box.hidden = false; box.classList.toggle('bad', Boolean(bad)); }; stopTrimPlay();
  try {
    $('trimSave').disabled = true; const key = await api.trimStart({ id: t.id, plan: t.plan, cuts: [...t.on] }); if (!key) return;
    t.job = key; $('trimCancel').hidden = false; let job;
    while ((job = await api.trimState(key)).state === 'running') { say(`${job.message}${job.done ? `, ${Math.round(job.done * 100)}%` : ''}${job.result?.xml ? '\nThe file for Premiere is already saved.' : ''}`); await new Promise(r => setTimeout(r, 500)); }
    if (job.state === 'cancelled') say(job.result?.xml ? `Saved: ${job.result.xml}\nThe check was stopped, so listen to it yourself.` : 'Cancelled.');
    else if (job.state === 'failed') { say(job.error, true); reportHere(box); }
    else { say(trimReport(job.result)); const b = element('button', 'Show the file', 'small'); b.type = 'button'; b.onclick = () => api.showTrim(key); box.append('\n', b); if (!$('trimDialog').open) toast('The trim is ready.', { label: 'Show', run: () => api.showTrim(key) }); }
  } catch (error) { say(plain(error), true); reportHere(box); }
  finally { t.job = null; $('trimCancel').hidden = true; $('trimSave').disabled = !t.on.size; if (!$('trimDialog').open && trimming === t) trimming = null; }
};
function trimReport({ xml, before, after, skipped, check, uneven }) {
  const lines = [`Saved: ${xml}`, `${span(before)} became ${span(after)}. In Premiere, choose File, Import. This export is new (beta), so watch the result once.`];
  if (skipped.length) lines.push(`${skipped.length} ${skipped.length === 1 ? 'cut was' : 'cuts were'} left out, because there was no quiet spot to cut at.`);
  if (uneven) lines.push('This recording has an uneven frame rate, so sound and picture may drift in Premiere. Convert it to a constant frame rate first.');
  if (check) { const near = check.filter(c => c.near); lines.push(check.length ? `Checked by listening again: ${check.length} ${check.length === 1 ? 'place sounds' : 'places sound'} different${near.length ? `, ${near.length} next to a cut` : ''}. Listen at ${(near.length ? near : check).slice(0, 6).map(c => Model.clock(c.at)).join(', ')} in the trimmed version.` : 'Checked by listening again: every word that should be there is there.'); }
  return lines.join('\n');
}

// ---- Settings and updates ----
$('openSettings').onclick = () => $('settingsDialog').showModal();

// ---- Help and "Report a bug". What is shown is made by the same code that makes the report. ------------------------
const PARTS = ['Installing or updating', 'Downloading the models', 'Transcribing', 'Reading and editing', 'Folders and search', 'Playback', 'Export', 'Trim for Premiere', 'Claude', 'Something else'];
let reportJob = {}, reportTimer, reportAt = 0;
$('reportPart').options = PARTS.map(p => ({ value: p, label: p }));
const reportNow = action => api.report({ action, what: $('reportWhat').value, steps: $('reportSteps').value, part: $('reportPart').value, mode: reportJob.mode || mode(), people: reportJob.people || people() });
async function drawReport() { const mine = ++reportAt, made = await reportNow('show'); if (mine === reportAt) $('reportText').textContent = made.text.replace(/^(### .+)\n\n(?=\n|$)/gm, '$1\n\n(empty)\n'); return made; }
function openReport(part = 'Something else', job = {}) { if ($('reportDialog').open) return; reportJob = job; $('reportPart').value = part; $('reportError').hidden = true; $('reportDialog').showModal(); drawReport(); }
const reportHere = (box, part = 'Trim for Premiere') => { const b = element('button', 'Report a bug', 'small'); b.type = 'button'; b.onclick = () => openReport(part); box.append('\n', b); };
const reportWrong = text => { $('reportError').textContent = text; $('reportError').hidden = !text; };
$('reportForm').oninput = () => { reportWrong(''); clearTimeout(reportTimer); reportTimer = setTimeout(drawReport, 200); };
$('reportPart').onchange = drawReport;
$('reportForm').onsubmit = async e => {
  e.preventDefault(); const made = await drawReport(); if (made.problem) return reportWrong(made.problem);
  try { await reportNow('open'); $('reportDialog').close(); $('reportWhat').value = $('reportSteps').value = ''; toast('GitHub opens in your browser. Press Create there to send it.'); } catch (error) { reportWrong('GitHub could not be opened. ' + plain(error)); }
};
$('reportCopy').onclick = async () => { const made = await drawReport(); if (made.problem) return reportWrong(made.problem); await navigator.clipboard.writeText(`${made.title}\n\n${made.text}`); $('reportCopy').textContent = 'Copied'; setTimeout(() => { $('reportCopy').textContent = 'Copy report'; }, 1600); };
$('reportSecurity').onclick = () => api.report({ action: 'security' });
$('setupReport').onclick = () => openReport('Downloading the models');
$('reportFromSettings').onclick = () => { $('settingsDialog').close(); openReport(); };
$('openHelp').onclick = () => Library.menu([{ label: 'Report a bug…', run: () => openReport() }, { label: 'Report a security problem', run: () => api.report({ action: 'security' }) }, { line: true }, { label: 'Foxribe on the web', run: () => api.report({ action: 'web' }) }, { label: 'Check for updates', run: () => { $('settingsDialog').showModal(); $('checkUpdates').click(); } }], $('openHelp'), $('openHelp'));
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();
const setSize = px => document.documentElement.style.setProperty('--reading', px + 'px');
$('textSize').value = store.get('textSize', 17); setSize($('textSize').value); $('textSize').oninput = e => { setSize(e.target.value); store.set('textSize', Number(e.target.value)); };
$('followVoice').checked = reader.follow = store.get('follow', true); $('followVoice').onchange = e => { reader.follow = e.target.checked; store.set('follow', reader.follow); };
const drawClaude = ({ on, setup, links }) => {
  $('claudeOn').checked = on; $('claudeSetup').hidden = !on; drawLinks(links);
  $('copyClaudeCode').onclick = () => copy(setup.code, 'Copied. Run it once in a terminal.'); $('copyClaudeDesktop').onclick = () => copy(setup.desktop, 'Copied. In Claude, open Settings, Developer, Edit config.');
};
function drawLinks(links) {
  for (const [which, button, state] of [['code', 'connectCode', 'codeState'], ['desktop', 'connectDesktop', 'desktopState']]) {
    const link = links?.[which] || {}, b = $(button); b.disabled = !link.found && !link.on; b.textContent = link.on ? 'Disconnect' : link.old ? 'Update' : 'Connect';
    $(state).textContent = link.on ? 'Connected' : link.old ? 'Connected to an earlier version' : link.found ? 'Not connected' : `Not found on this ${PC}`;
    b.onclick = async () => {
      b.disabled = true; $(state).textContent = 'One moment…';
      try { links = await api.claudeConnect({ which, on: !link.on }); toast(link.on ? 'Disconnected.' : which === 'code' ? 'Connected. Start a new Claude Code session to use it.' : 'Connected. Quit the Claude app completely and open it again.'); } catch (error) { toast(plain(error)); }
      drawLinks(links);
    };
  }
}
const copy = async (text, done) => { await navigator.clipboard.writeText(text); toast(done); };
$('claudeOn').onchange = async e => { try { drawClaude(await api.claudeAccess(e.target.checked)); } catch (error) { e.target.checked = !e.target.checked; problem('Claude access could not be changed. ' + plain(error), 'Claude'); } };
api.claudeAccess().then(drawClaude, () => {}); api.ready();
api.onClaudeSuggestions(({ id, picks, count }) => {
  if (current?.id === id) { current.result.claude = picks; reader.setClaude(picks); }
  const name = Library.item(id)?.name || 'a transcript';
  toast(`Claude looked at ${count} doubtful ${count === 1 ? 'spot' : 'spots'} in ${stem(name)}.`, current?.id === id ? undefined : { label: 'Open', run: () => openTranscript(id) });
});
$('checkUpdates').onclick = () => api.checkForUpdates();
api.onAppUpdate(({ state, version, percent, manual, url }) => {
  if (state === 'link') {       // Mac: Foxribe cannot replace itself there
    const open = () => api.openUpdate(url), b = element('button', 'Open the download page'); b.type = 'button'; b.onclick = open;
    $('updateStatus').replaceChildren(`New version available: ${version}. `, b); return toast(`New version available: ${version}.`, { label: 'Download', run: open });
  }
  const text = { checking: 'Checking…', available: `Version ${version} is downloading.`, 'up-to-date': 'You have the latest version.', downloading: `Downloading, ${percent}%`, downloaded: 'Ready. It installs when no recording is running.', installing: 'Restarting to install the update.', error: manual ? 'Updates work only in the installed app, or you are offline.' : '' }[state];
  if (text) { $('updateStatus').textContent = text; if (state === 'installing') toast(text); }
});

// ---- Mac menu bar ----
api.onMenu(action => {
  if (action === 'report') return openReport();
  const typing = document.activeElement?.matches('input, textarea, [contenteditable]'), dialog = document.querySelector('dialog[open]'), open = !$('readerView').hidden && !dialog;
  if (action === 'undo' || action === 'redo') { if (typing) document.execCommand(action); else if (open) reader[action](); }
  else if (action === 'find') { if (open) openFind(); }
  else if (dialog) return;
  else if (action === 'settings') $('openSettings').click();
  else if (action === 'updates') { $('openSettings').click(); $('checkUpdates').click(); }
  else if (action === 'open') { show('home'); $('dropzone').click(); }
});

// ---- Keyboard ----
addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]')) return;
  const typing = e.target.closest('input, textarea, [contenteditable]'), open = !$('readerView').hidden, command = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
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
if (!settings.recentLanguages && store.get('language', 'auto') !== 'auto') store.set('recentLanguages', [store.get('language')]);
fillLanguages(); $('speakerCount').value = store.get('speakerCount', '0'); setModeNote(); setSpeed(speed);
api.getNames().then(found => { lists = found; fillNames(); }, () => fillNames());
applyTheme(); show('home'); loadLibrary(); showStorage(); document.fonts.ready.then(drawDrop);
