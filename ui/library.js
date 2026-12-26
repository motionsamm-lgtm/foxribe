'use strict';
// The list of transcripts on the left: folders that open and close, moving by dragging, right-click or selecting several.
// Folders are only information about where something is shown (folders.js); nothing here touches a transcript.
const Library = (() => {
  let items = [], state = { folders: [], places: {}, current: 'unsorted' }, chosen = new Set(), last = null, dragging = null, openId = null, hooks;
  const FIXED = new Set(['claude', 'unsorted']), DRAG = 'application/x-foxribe-';
  const folderOf = item => { const f = state.places[item.id]; return f && state.folders.some(x => x.id === f) ? f : item.by === 'claude' ? 'claude' : 'unsorted'; };
  const nameOf = id => state.folders.find(f => f.id === id)?.name || 'Unsorted';
  const count = n => `${n} ${n === 1 ? 'transcript' : 'transcripts'}`;
  const box = () => $('library');

  async function ask(action, data) { const answer = await api.folders({ action, ...data }); state = answer.state; draw(); hooks.changed(state); return answer.result; }
  const tell = error => toast(plain(error));

  // ---- Drawing ----
  const day = 864e5;
  function when(created) {
    const today = new Date().setHours(0, 0, 0, 0); if (created >= today) return 'Today'; if (created >= today - day) return 'Yesterday';
    const d = new Date(created); return d.toLocaleDateString('en', { day: 'numeric', month: 'short', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
  }
  function entry(item, folder) {
    const li = element('li'), b = element('button', undefined, 'entry'); b.dataset.id = item.id; b.title = item.name; b.draggable = true;
    b.append(element('span', stem(item.name), 'entry-name'), element('small', [folder, when(item.created), item.duration ? Model.clock(item.duration) : '', folder ? '' : item.sourceFolder || '', item.edited ? 'edited' : ''].filter(Boolean).join(' · ')));
    li.append(b); return li;
  }
  function section(folder, inside) {
    const part = element('section', undefined, 'folder'); part.dataset.folder = folder.id; part.classList.toggle('current', folder.id === state.current);
    const head = element('div', undefined, 'folder-head'), name = element('button', undefined, 'folder-name'), more = element('button', undefined, 'icon folder-more'), list = element('ul'); list.id = 'folder-' + folder.id;
    name.draggable = true; name.setAttribute('aria-expanded', folder.open); name.setAttribute('aria-controls', list.id); name.title = folder.id === state.current ? 'New transcriptions go here' : folder.name;
    const label = element('span', folder.name, 'folder-label'), n = element('span', inside.length, 'folder-count'); n.setAttribute('aria-label', count(inside.length)); name.append(icon('chevron'), label, n);
    more.append(icon('more')); more.setAttribute('aria-label', `Actions for the folder ${folder.name}`); more.setAttribute('aria-haspopup', 'menu');
    head.append(name, more); part.append(head, list); list.hidden = !folder.open;
    if (folder.open) { if (inside.length) list.append(...inside.map(item => entry(item))); else list.append(element('li', folder.id === 'claude' ? 'What Claude transcribes appears here.' : folder.id === 'unsorted' && !items.length ? 'Finished transcripts appear here.' : 'Empty. Drag transcripts here.', 'hint')); }
    return part;
  }
  function draw() {
    const query = $('librarySearch').value.trim().toLowerCase(), nav = box(), at = nav.scrollTop, focused = document.activeElement?.closest?.('#library') ? document.activeElement : null, mark = focused && (focused.dataset.id || focused.closest('.folder')?.dataset.folder), kind = focused?.classList[0];
    chosen = new Set([...chosen].filter(id => items.some(x => x.id === id))); const parts = [];
    if (query) {
      const found = items.filter(x => `${x.name} ${x.sourceFolder || ''} ${nameOf(folderOf(x))}`.toLowerCase().includes(query)), list = element('ul');
      parts.push(element('p', found.length ? `${count(found.length)} found` : 'No transcript has that name.', 'hint')); list.append(...found.map(item => entry(item, nameOf(folderOf(item))))); parts.push(list);
    } else {
      const inside = new Map(state.folders.map(f => [f.id, []])); for (const item of items) inside.get(folderOf(item))?.push(item);
      for (const f of state.folders) parts.push(section(f, inside.get(f.id)));
    }
    nav.replaceChildren(...parts); nav.scrollTop = at; mark && [...nav.querySelectorAll('.' + kind)].find(n => (n.dataset.id || n.closest('.folder')?.dataset.folder) === mark)?.focus({ preventScroll: true });
    marks();
  }
  function marks() {
    for (const b of box().querySelectorAll('.entry')) { b.toggleAttribute('aria-current', b.dataset.id === openId); b.classList.toggle('chosen', chosen.has(b.dataset.id)); if (chosen.size) b.setAttribute('aria-pressed', chosen.has(b.dataset.id)); else b.removeAttribute('aria-pressed'); }
    $('chosenBar').hidden = !chosen.size; $('chosenCount').textContent = `${chosen.size} selected`;
  }

  // ---- Menus ----
  let menuBack = null;
  function menu(rows, place, back) {
    const m = $('contextMenu'); if (m.matches(':popover-open')) m.hidePopover(); m.replaceChildren();
    const list = element('div', undefined, 'fox-list'); m.append(list);
    for (const row of rows.filter(Boolean)) {
      if (row.head) { list.append(element('div', row.head, 'fox-head')); continue; }
      if (row.line) { const line = element('div', undefined, 'context-line'); line.setAttribute('role', 'separator'); list.append(line); continue; }
      const b = element('button', undefined, 'fox-option' + (row.danger ? ' danger' : '')); b.type = 'button'; b.tabIndex = -1; b.disabled = Boolean(row.off); b.setAttribute('role', 'menuitem'); b.append(element('span', row.label, 'fox-label'));
      b.onclick = () => { m.hidePopover(); row.run(); }; b.onmousemove = () => b.focus({ preventScroll: true }); list.append(b);
    }
    menuBack = back; m.showPopover(); const w = m.offsetWidth, h = m.offsetHeight, r = place.getBoundingClientRect ? place.getBoundingClientRect() : null, x = r ? r.left : place.x, y = r ? r.bottom + 4 : place.y;
    m.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px'; m.style.top = Math.max(8, y + h > innerHeight - 8 ? (r ? r.top - 4 : y) - h : y) + 'px'; m.querySelector('button:enabled')?.focus({ preventScroll: true });
  }
  const moveRows = (ids, from) => [...state.folders.map(f => ({ label: f.name, off: f.id === from, run: () => move(ids, f.id) })), { line: true }, { label: 'New folder…', run: () => nameFolder(null, id => move(ids, id)) }];
  function entryMenu(id, place, back) {
    const ids = chosen.has(id) ? shown().filter(x => chosen.has(x)) : [id], one = ids.length === 1 && items.find(x => x.id === ids[0]);
    menu([one && { label: 'Open', run: () => hooks.open(one.id) }, one && { label: 'Select', run: () => { chosen.add(one.id); last = one.id; marks(); } }, one && { line: true }, { head: one ? 'Move to' : `Move ${ids.length} transcripts to` }, ...moveRows(ids, one ? folderOf(one) : null)], place, back);
  }
  function folderMenu(id, place, back) {
    const at = state.folders.findIndex(f => f.id === id), f = state.folders[at], n = items.filter(x => folderOf(x) === id).length; if (!f) return;
    menu([!FIXED.has(id) && { label: 'Rename…', run: () => nameFolder(f) }, { label: 'Move up', off: !at, run: () => ask('reorder', { id, before: state.folders[at - 1].id }).catch(tell) }, { label: 'Move down', off: at === state.folders.length - 1, run: () => ask('reorder', { id, before: state.folders[at + 2]?.id ?? null }).catch(tell) },
      n && { label: 'Select all inside', run: () => { for (const x of items) if (folderOf(x) === id) chosen.add(x.id); if (!f.open) ask('show', { id, open: true }).catch(tell); marks(); } }, { line: true }, { label: 'New folder…', run: () => nameFolder(null) }, !FIXED.has(id) && { label: 'Delete folder', danger: true, run: () => remove(f, n) }], place, back);
  }

  // ---- Changes ----
  async function move(ids, folder) {
    ids = ids.filter(id => { const item = items.find(x => x.id === id); return item && folderOf(item) !== folder; }); chosen.clear(); if (!ids.length) return marks();
    try { const places = await ask('move', { ids, folder }); moved(ids.length, folder, places); } catch (error) { tell(error); }
  }
  const moved = (n, folder, places, who = '') => toast(`${who}${n === 1 ? '1 transcript' : n + ' transcripts'} moved to ${nameOf(folder)}.`, { label: 'Undo', run: () => ask('putBack', { places }).catch(tell) });
  async function remove(folder, n) {
    try { const gone = await ask('remove', { id: folder.id }); toast(`The folder ${folder.name} is gone.` + (n ? ` ${count(n)} moved to Unsorted.` : ''), { label: 'Undo', run: () => ask('restore', { gone }).catch(tell) }); } catch (error) { tell(error); }
  }
  // One small dialog for a new name and a changed one.
  function nameFolder(folder, then) {
    const d = $('folderDialog'), input = $('folderNameInput'); $('folderTitle').textContent = folder ? 'Rename folder' : 'New folder'; $('folderSave').textContent = folder ? 'Rename' : 'Create'; input.value = folder?.name || ''; $('folderError').hidden = true; d.showModal(); input.select();
    $('folderForm').onsubmit = async e => {
      e.preventDefault();
      try { const id = folder ? await ask('rename', { id: folder.id, name: input.value }) : await ask('create', { name: input.value }); d.close(); if (!folder) { if (then) await then(id); else await ask('show', { id, open: true }); } } catch (error) { $('folderError').textContent = plain(error); $('folderError').hidden = false; input.focus(); }
    };
  }

  // ---- Mouse and keys ----
  const shown = () => [...box().querySelectorAll('.entry')].map(b => b.dataset.id);
  function start(given) {
    hooks = given; const nav = box();
    nav.addEventListener('click', e => {
      const b = e.target.closest('.entry'), name = e.target.closest('.folder-name'), more = e.target.closest('.folder-more'), id = e.target.closest('.folder')?.dataset.folder;
      if (name) return void ask('show', { id, open: !state.folders.find(f => f.id === id).open }).catch(tell);
      if (more) return folderMenu(id, more, more);
      if (!b) return;
      if (e.shiftKey) { const all = shown(), from = Math.max(0, all.indexOf(last ?? openId)), to = all.indexOf(b.dataset.id); for (const x of all.slice(Math.min(from, to), Math.max(from, to) + 1)) chosen.add(x); return marks(); }
      if (e.ctrlKey || e.metaKey) { last = b.dataset.id; if (!chosen.delete(last)) chosen.add(last); return marks(); }
      last = b.dataset.id; chosen.clear(); marks(); hooks.open(last);
    });
    nav.addEventListener('contextmenu', e => {
      const b = e.target.closest('.entry'), head = e.target.closest('.folder'), at = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : document.activeElement; e.preventDefault();
      if (b) entryMenu(b.dataset.id, at, b); else if (head) folderMenu(head.dataset.folder, at, head.querySelector('.folder-name')); else menu([{ label: 'New folder…', run: () => nameFolder(null) }], at);
    });
    nav.addEventListener('keydown', e => {
      if (e.key === 'Escape' && chosen.size) { e.stopPropagation(); chosen.clear(); return marks(); }
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!step || e.ctrlKey || e.metaKey || e.altKey) return;
      const all = [...nav.querySelectorAll('.entry, .folder-name')], at = all.indexOf(e.target.closest('.entry, .folder-name')); if (at < 0) return; e.preventDefault(); all[Math.max(0, Math.min(all.length - 1, at + step))].focus();
    });
    const m = $('contextMenu');
    m.addEventListener('keydown', e => {
      const all = [...m.querySelectorAll('button:enabled')], at = all.indexOf(document.activeElement); e.stopPropagation();
      const to = { ArrowDown: (at + 1) % all.length, ArrowUp: (at - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key]; if (to !== undefined) { e.preventDefault(); return all[to].focus(); }
      if (e.key === 'Tab') { e.preventDefault(); return m.hidePopover(); }
      if (e.key.length === 1 && e.key !== ' ') { const key = e.key.toLowerCase(); all.slice(at + 1).concat(all.slice(0, at + 1)).find(b => b.textContent.toLowerCase().startsWith(key))?.focus(); }
    });
    m.addEventListener('beforetoggle', e => { if (e.newState === 'closed' && m.contains(document.activeElement)) (menuBack?.isConnected ? menuBack : nav.querySelector('.entry, .folder-name'))?.focus({ preventScroll: true }); });
    $('librarySearch').oninput = draw; $('newFolder').onclick = () => nameFolder(null);
    $('chosenMove').onclick = () => { const ids = shown().filter(x => chosen.has(x)).concat([...chosen].filter(x => !shown().includes(x))); menu([{ head: `Move ${count(ids.length)} to` }, ...moveRows(ids)], $('chosenMove'), $('chosenMove')); };
    $('chosenNone').onclick = () => { chosen.clear(); marks(); };

    // Dragging: transcripts onto a folder, or a folder between folders. Files from outside have their own handler.
    const clear = () => { for (const n of nav.querySelectorAll('.drop, .drop-before, .drop-after')) n.classList.remove('drop', 'drop-before', 'drop-after'); };
    nav.addEventListener('dragstart', e => {
      const b = e.target.closest?.('.entry'), name = e.target.closest?.('.folder-name'); if (!b && !name) return;
      if (b) { if (!chosen.has(b.dataset.id)) { chosen.clear(); marks(); } dragging = { ids: chosen.size ? [...chosen] : [b.dataset.id] }; e.dataTransfer.setData(DRAG + 'transcripts', '1'); const ghost = $('dragGhost'); ghost.textContent = dragging.ids.length > 1 ? count(dragging.ids.length) : b.querySelector('.entry-name').textContent; e.dataTransfer.setDragImage(ghost, 12, 14); }
      else { dragging = { folder: name.closest('.folder').dataset.folder }; e.dataTransfer.setData(DRAG + 'folder', '1'); }
      e.dataTransfer.effectAllowed = 'move';
    });
    const half = (e, part) => { const r = part.querySelector('.folder-head').getBoundingClientRect(); return e.clientY > r.top + r.height / 2; };
    nav.addEventListener('dragover', e => {
      const part = e.target.closest('.folder'); clear(); if (!dragging || !part || part.dataset.folder === dragging.folder) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'move'; part.classList.add(dragging.ids ? 'drop' : half(e, part) ? 'drop-after' : 'drop-before');
    });
    nav.addEventListener('dragleave', e => { if (!nav.contains(e.relatedTarget)) clear(); });
    nav.addEventListener('drop', e => {
      const part = e.target.closest('.folder'), what = dragging; clear(); dragging = null; if (!what || !part) return; e.preventDefault(); const id = part.dataset.folder;
      if (what.ids) return move(what.ids, id); if (id === what.folder) return;
      const at = state.folders.findIndex(f => f.id === id), before = half(e, part) ? state.folders[at + 1]?.id ?? null : id; if (before !== what.folder) ask('reorder', { id: what.folder, before }).catch(tell);
    });
    nav.addEventListener('dragend', () => { dragging = null; clear(); });
    api.onFoldersChanged(async ({ before, folder }) => { await load(); moved(Object.keys(before).length, folder, before, 'Claude: '); });
  }
  async function load() {
    try { const [list, answer] = await Promise.all([api.listTranscripts(), api.folders()]); items = list; state = answer.state; if (state.damaged) toast('The folders could not be read, so all transcripts are in Unsorted for now. Nothing is lost.'); hooks.changed(state); }
    catch (error) { toast('Saved transcripts could not be listed. ' + plain(error)); }
    draw();
  }
  return { start, load, draw, menu, item: id => items.find(x => x.id === id), mark(id) { openId = id; marks(); }, get state() { return state; }, show: id => ask('show', { id, open: true }).catch(tell), nameFolder,
    moveMenu(id, place) { const item = items.find(x => x.id === id); if (item) menu([{ head: 'Move to' }, ...moveRows([id], folderOf(item))], place, place); } };
})();
