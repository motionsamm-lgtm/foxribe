'use strict';
// The open transcript: reading, checking doubtful words, editing, undo and search.
class Reader {
  constructor({ list, scroller, popover, player, onChange, onMessage }) {
    Object.assign(this, { list, scroller, popover, player, onChange, onMessage });
    this.lines = []; this.claude = {}; this.past = []; this.future = []; this.nodes = new Map(); this.doubt = null; this.hits = []; this.hit = -1;
    this.active = null; this.follow = true; this.editing = null;
    list.addEventListener('click', e => this.click(e));
    list.addEventListener('dblclick', e => { const line = e.target.closest('li'); if (line && !e.target.closest('.who')) this.edit(line, e); });
    document.addEventListener('pointerdown', e => { if (!popover.contains(e.target) && !e.target.closest('.low, .missed, .who, #more, #nextDoubt, #prevDoubt')) this.closePopover(); });
    scroller.addEventListener('wheel', () => { this.scrolledAt = performance.now(); this.closePopover(); }, { passive: true });
    scroller.addEventListener('scroll', () => { if (this.anchor) this.place(this.anchor); }, { passive: true });
  }

  open(lines, claude = {}) {
    this.claude = claude;
    this.finishEdit(false); this.closePopover();
    this.lines = lines; this.past = []; this.future = []; this.doubt = null; this.hits = []; this.hit = -1; this.active = null;
    this.nodes.clear(); this.list.textContent = ''; this.render(); this.scroller.scrollTop = 0;
  }

  // ---- drawing: only lines that changed are rebuilt ----
  render() {
    const seen = new Set();
    let before = null;
    this.lines.forEach((line, index) => {
      const showWho = Boolean(line.speaker) && line.speaker !== this.lines[index - 1]?.speaker;
      let entry = this.nodes.get(line.id);
      if (!entry || entry.line !== line || entry.showWho !== showWho) {
        const node = this.build(line, showWho);
        if (entry) entry.node.replaceWith(node);
        entry = { line, node, showWho }; this.nodes.set(line.id, entry);
      }
      const expected = before ? before.nextSibling : this.list.firstChild;
      if (entry.node !== expected) this.list.insertBefore(entry.node, expected);
      before = entry.node; seen.add(line.id);
    });
    for (const [id, entry] of this.nodes) if (!seen.has(id)) { entry.node.remove(); this.nodes.delete(id); }
    this.times = this.lines.flatMap((line, l) => line.words.map((w, i) => [w.s, w.e, l, i]));
    this.active = null; this.paintHits();
    const doubts = this.doubts(); this.player.setMarks(doubts.map(d => d.at)); this.paintClaude(doubts);
  }

  build(line, showWho) {
    const node = document.createElement('li'); node.dataset.id = line.id;
    const time = document.createElement('button'); time.className = 'stamp'; time.textContent = Model.clock(line.start); time.tabIndex = -1; time.title = 'Play from here';
    const body = document.createElement('div'); body.className = 'body';
    if (showWho) {
      const who = document.createElement('button'); who.className = 'who'; who.textContent = line.speaker; who.title = 'Rename or change speaker';
      body.append(who); node.classList.add('turn');
    }
    const p = document.createElement('p'); p.dir = 'auto';
    line.words.forEach((w, i) => {
      if (i) p.append(' ');
      const span = document.createElement('span'); span.className = w.low ? 'w low' : 'w'; span.dataset.i = i; span.textContent = w.t;
      p.append(span);
      if (w.before !== undefined) p.insertBefore(this.gapMark(i, 'before', w.before), span);
      if (w.missed !== undefined) p.append(this.gapMark(i, 'missed', w.missed));
    });
    body.append(p); node.append(time, body);
    return node;
  }

  // Claude's suggestions only add a sign and a line in the popover. The text stays as it is until the user decides.
  setClaude(picks) { this.claude = picks; this.paintClaude(this.doubts()); if (this.doubt) this.showDoubt(this.doubt); }
  paintClaude(doubts) {
    for (const node of this.list.querySelectorAll('.advised')) node.classList.remove('advised');
    for (const d of doubts) if (['keep', 'other'].includes(this.claude[d.key]?.pick)) this.doubtNode(d)?.classList.add('advised');
  }
  doubtNode(d) { return d.missed ? this.nodes.get(this.lines[d.line].id)?.node.querySelector(`.missed[data-i="${d.index}"][data-side="${d.missed}"]`) : this.wordNode(d.line, d.index); }

  gapMark(i, side, text) {
    const mark = document.createElement('button'); mark.className = 'missed'; mark.dataset.i = i; mark.dataset.side = side; mark.textContent = '+'; mark.tabIndex = -1;
    mark.title = text ? `Possible missing word: ${text}` : 'Speech without text'; mark.setAttribute('aria-label', mark.title);
    return mark;
  }

  lineOf(node) { const id = Number(node.closest('li').dataset.id); return this.lines.findIndex(l => l.id === id); }
  wordNode(l, i) { return this.nodes.get(this.lines[l]?.id)?.node.querySelector(`.w[data-i="${i}"]`); }

  click(e) {
    if (e.target.closest('[contenteditable]')) return;
    if (getSelection().toString().trim()) return;
    const target = e.target.closest('.w, .stamp, .who, .missed'); if (!target) return;
    const l = this.lineOf(target), line = this.lines[l];
    if (target.classList.contains('who')) return this.speakerMenu(l, target);
    if (target.classList.contains('stamp')) return this.player.seek(line.start);
    const i = Number(target.dataset.i), w = line.words[i];
    if (target.classList.contains('missed')) { this.showDoubt({ line: l, index: i, missed: target.dataset.side }); return this.replay(); }
    this.player.seek(w.s + .001);
    if (w.low) this.showDoubt({ line: l, index: i });
    else this.closePopover();
  }

  // ---- playback position ----
  setTime(t) {
    if (!this.player.loaded) t = -1;
    const list = this.times || []; let low = 0, high = list.length - 1, found = -1;
    while (low <= high) { const mid = (low + high) >> 1; if (list[mid][0] <= t + .02) { found = mid; low = mid + 1; } else high = mid - 1; }
    if (found === this.active) return;
    this.activeNode?.classList.remove('now'); this.activeLine?.classList.remove('here');
    this.active = found; this.activeNode = this.activeLine = null;
    if (found < 0) return;
    const [, , l, i] = list[found];
    this.activeNode = this.wordNode(l, i); this.activeLine = this.nodes.get(this.lines[l].id)?.node;
    this.activeNode?.classList.add('now'); this.activeLine?.classList.add('here');
    if (this.follow && !this.player.audio.paused && !this.editing && performance.now() - (this.scrolledAt || -1e9) > 2500) this.reveal(this.activeNode, true);
  }

  reveal(node, soft) {
    if (!node) return;
    const box = this.scroller.getBoundingClientRect(), at = node.getBoundingClientRect();
    if (soft && at.top > box.top + 40 && at.bottom < box.bottom - box.height * .25) return;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.scroller.scrollTo({ top: this.scroller.scrollTop + at.top - box.top - box.height * .33, behavior: calm ? 'instant' : 'smooth' });
  }

  // ---- changes and undo ----
  apply(lines, note) {
    if (lines === this.lines) return;
    this.past.push(this.lines); if (this.past.length > 300) this.past.shift();
    this.future = []; this.lines = lines; this.render(); this.onChange();
    if (note) this.onMessage(note);
  }
  // Better times for the same words: not a step to undo.
  setTimes(lines) { this.lines = lines; this.render(); this.onChange(); }
  change(l, line, note) { this.apply(line ? this.lines.with(l, line) : this.lines.toSpliced(l, 1), note); }
  undo() { this.finishEdit(false); this.closePopover(); if (!this.past.length) return; this.future.push(this.lines); this.lines = this.past.pop(); this.render(); this.onChange(); }
  redo() { this.finishEdit(false); this.closePopover(); if (!this.future.length) return; this.past.push(this.lines); this.lines = this.future.pop(); this.render(); this.onChange(); }

  // ---- editing a line in place ----
  edit(node, event) {
    if (this.editing?.node === node) return;
    this.finishEdit(true);
    const l = this.lineOf(node), p = node.querySelector('p');
    const word = event?.target.closest?.('.w'), offset = word ? Model.offsets(this.lines[l])[Number(word.dataset.i)][0] : null;
    this.closePopover(); this.player.audio.pause();
    p.textContent = Model.text(this.lines[l]); p.contentEditable = 'plaintext-only'; p.spellcheck = true; node.classList.add('editing');
    this.editing = { node, p, id: this.lines[l].id }; p.focus();
    const range = document.createRange(), selection = getSelection();
    if (offset === null) { range.selectNodeContents(p); range.collapse(false); }
    else { range.setStart(p.firstChild, offset); range.setEnd(p.firstChild, offset + word.textContent.length); }
    selection.removeAllRanges(); selection.addRange(range);
    p.onkeydown = e => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); this.finishEdit(false); }
      else if (e.key === 'Enter') { e.preventDefault(); this.finishEdit(true); }
    };
    p.onblur = () => this.finishEdit(true);
  }
  finishEdit(keep) {
    const now = this.editing; if (!now) return;
    this.editing = null; now.p.onblur = null;
    const value = now.p.textContent, l = this.lines.findIndex(line => line.id === now.id), line = this.lines[l];
    const entry = this.nodes.get(now.id); if (entry) entry.line = null;     // force a rebuild of this line
    getSelection().removeAllRanges();
    if (keep && line && value.replace(/\s+/g, ' ').trim() !== Model.text(line)) this.change(l, Model.retext(line, value));
    else this.render();
  }

  // ---- doubtful words ----
  doubts() { return Model.spots(this.lines); }
  stepDoubt(direction) {
    const all = this.doubts(); if (!all.length) { this.closePopover(); return this.onMessage('Nothing left to check.'); }
    // Several marks can share one moment, so step by place in the text while a mark is open.
    const place = d => d.line * 1e6 + d.index * 3 + (d.missed === 'before' ? 0 : d.missed ? 2 : 1), here = this.doubt && (this.doubt.place ?? place(this.doubt));
    const t = this.player.loaded ? this.player.time : -1, after = d => here !== null ? place(d) > here : d.at > t + .002, earlier = d => here !== null ? place(d) < here : d.at < t - .002;
    let next = direction > 0 ? all.find(after) : all.findLast(earlier);
    next ??= direction > 0 ? all[0] : all.at(-1);
    this.player.seek(Math.max(0, next.at - .001)); this.showDoubt(next);
  }
  showDoubt(d) {
    const line = this.lines[d.line], word = line.words[d.index], node = this.doubtNode(d);
    this.markDoubt(false); this.reveal(node, true);
    this.doubt = { ...d, at: d.missed ? Model.missedSpan(line, d.index, d.missed)[0] : word.s }; this.markDoubt(true);
    const box = this.popover; box.textContent = '';
    const say = document.createElement('p'), act = document.createElement('div'); act.className = 'pop-actions';
    const add = (label, key, run, main) => { const b = document.createElement('button'); b.textContent = label; if (main) b.className = 'primary'; if (key) { const k = document.createElement('kbd'); k.textContent = key; b.append(k); } b.onclick = run; act.append(b); };
    if (d.missed && word[d.missed]) { say.append('Possible missing word: ', bold(word[d.missed])); add('Add it', 'A', () => this.settleDoubt(true), true); add('Nothing missing', 'K', () => this.settleDoubt(false)); }
    else if (d.missed) {
      say.append('Someone speaks here, but there is no text.');
      const input = document.createElement('input'); input.type = 'text'; input.placeholder = 'Type what you hear'; input.setAttribute('aria-label', 'Missing words');
      input.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); this.settleDoubt(true); } if (e.key === 'Escape') this.closePopover(); };
      say.append(input); add('Add it', '', () => this.settleDoubt(true), true); add('Nothing missing', 'K', () => this.settleDoubt(false));
    }
    else if (word.alt === undefined) { say.append('Both models agree here, but the sound is unclear.'); add('Looks right', 'K', () => this.settleDoubt(false), true); }
    else if (word.alt === '') { say.append('Only one model heard this.'); add('Remove', 'A', () => this.settleDoubt(true)); add('Keep', 'K', () => this.settleDoubt(false), true); }
    else { say.append('The other model heard ', bold(word.alt)); add('Use it', 'A', () => this.settleDoubt(true), true); add('Keep mine', 'K', () => this.settleDoubt(false)); }
    const replay = document.createElement('button'); replay.className = 'text-button'; replay.textContent = 'Hear it'; const k = document.createElement('kbd'); k.textContent = 'R'; replay.append(k);
    replay.onclick = () => this.replay(); if (this.player.loaded) act.append(replay);
    const g = word.g, spot = this.doubts().find(s => s.line === d.line && (d.missed ? s.missed === d.missed && s.index === d.index : !s.missed && line.words[s.index].g === g));
    const advice = this.claude[spot?.key]; box.append(say);
    if (advice) {
      const note = document.createElement('p'); note.className = 'advice';
      const pick = { keep: d.missed ? 'nothing is missing' : 'keep what is written', other: d.missed ? 'add it' : word.alt === '' ? 'remove it' : 'use the other version', unsure: 'not sure' }[advice.pick];
      note.append('Claude suggests: ', bold(pick)); if (advice.pick === 'unsure') note.firstChild.textContent = 'Claude: ';
      if (advice.reason) note.append('. ' + advice.reason);
      box.append(note);
      const wanted = { keep: 'K', other: 'A' }[advice.pick], buttons = [...act.children].filter(b => b.querySelector('kbd')?.textContent !== 'R');
      if (wanted) for (const b of buttons) b.classList.toggle('primary', b.querySelector('kbd')?.textContent === wanted);
    }
    box.append(act); this.place(node);
    function bold(text) { const b = document.createElement('b'); b.textContent = text; b.dir = 'auto'; return b; }
  }
  markDoubt(on) {
    if (!this.doubt) return;
    if (this.doubt.missed) { this.nodes.get(this.lines[this.doubt.line]?.id)?.node.querySelector(`.missed[data-i="${this.doubt.index}"][data-side="${this.doubt.missed}"]`)?.classList.toggle('chosen', on); return; }
    const line = this.lines[this.doubt.line], g = line?.words[this.doubt.index]?.g;
    line?.words.forEach((w, i) => { if (i === this.doubt.index || (g && w.g === g)) this.wordNode(this.doubt.line, i)?.classList.toggle('chosen', on); });
  }
  replay() {
    const line = this.lines[this.doubt?.line]; if (!line) return;
    const d = this.doubt, g = line.words[d.index].g, group = line.words.filter((w, i) => i === d.index || (g && w.g === g)), a = this.player.audio;
    const [from, to] = d.missed ? Model.missedSpan(line, d.index, d.missed) : [group[0].s, group.at(-1).e], end = to + .9;
    if (!this.player.loaded) return;
    this.player.seek(Math.max(0, from - .9)); a.play().catch(() => {});
    clearInterval(this.stopper); this.stopper = setInterval(() => { if (a.paused) clearInterval(this.stopper); else if (a.currentTime >= end) { a.pause(); clearInterval(this.stopper); } }, 40);
  }
  settleDoubt(use) {
    const d = this.doubt; if (!d) return;
    const line = this.lines[d.line], word = line.words[d.index];
    if (use && !d.missed && word.alt === undefined) use = false;
    const typed = this.popover.querySelector('input')?.value.trim() || '';
    if (d.missed && use && !word[d.missed] && !typed) return this.popover.querySelector('input')?.focus();
    this.markDoubt(false); this.hidePopover();
    this.change(d.line, d.missed ? Model.settleMissed(line, d.index, use ? word[d.missed] || typed : '', d.missed) : Model.settle(line, word.g, use));
    this.doubt = { ...d, place: d.line * 1e6 + d.index * 3 + (d.missed === 'before' ? 0 : d.missed ? 2 : .5) };     // go on from here, also when a word was removed
    if (this.doubts().length) this.stepDoubt(1); else { this.doubt = null; this.onMessage('All doubtful words are checked.'); }
  }

  // ---- speakers ----
  speakerMenu(l, node) {
    this.closePopover();
    const box = this.popover, name = this.lines[l].speaker, names = [...new Set(this.lines.map(x => x.speaker).filter(Boolean))];
    box.textContent = '';
    const input = document.createElement('input'); input.type = 'text'; input.value = name; input.maxLength = 80; input.setAttribute('aria-label', 'Speaker name');
    const act = document.createElement('div'); act.className = 'pop-actions'; let end = l; while (this.lines[end + 1]?.speaker === name) end++;
    const run = fn => { const to = input.value.trim(); this.hidePopover(); if (to) fn(to); };
    const all = to => to !== name && this.apply(this.lines.map(x => x.speaker === name ? { ...x, speaker: to } : x), `${name} is now ${to}.`);
    const here = to => to !== name && this.apply(this.lines.map((x, i) => i >= l && i <= end ? { ...x, speaker: to } : x));
    const button = (label, fn, main) => { const b = document.createElement('button'); b.textContent = label; if (main) b.className = 'primary'; b.onclick = () => run(fn); act.append(b); };
    button('Rename everywhere', all, true); button('Only this part', here);
    input.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); run(all); } if (e.key === 'Escape') this.hidePopover(); };
    box.append(input);
    const others = names.filter(n => n !== name);
    if (others.length) { const row = document.createElement('div'); row.className = 'pop-names'; for (const n of others) { const b = document.createElement('button'); b.textContent = n; b.onclick = () => { input.value = n; input.focus(); }; row.append(b); } box.append(row); }
    box.append(act); this.place(node); input.select();
  }

  // ---- popover ----
  place(node) {
    this.anchor = node;
    const box = this.popover; if (!box.matches(':popover-open')) box.showPopover();
    const at = node.getBoundingClientRect(), size = box.getBoundingClientRect();
    const top = at.bottom + 10 + size.height > innerHeight - 90 ? at.top - size.height - 10 : at.bottom + 10;
    box.style.left = Math.round(Math.min(innerWidth - size.width - 12, Math.max(12, at.left - 12))) + 'px'; box.style.top = Math.round(Math.max(52, top)) + 'px';
    if (!box.dataset.open) { box.dataset.open = '1'; requestAnimationFrame(() => requestAnimationFrame(() => { if (this.anchor === node) this.place(node); })); }   // lines above may just have been laid out
  }
  hidePopover() { this.anchor = null; delete this.popover.dataset.open; if (this.popover.matches(':popover-open')) this.popover.hidePopover(); }
  closePopover() { this.markDoubt(false); this.doubt = null; this.hidePopover(); }

  // ---- search ----
  search(query, options) { this.query = [query, options]; this.hits = Model.find(this.lines, query, options); this.hit = this.hits.length ? 0 : -1; this.paintHits(); this.showHit(); }
  stepHit(direction) { if (this.hits.length) { this.hit = (this.hit + direction + this.hits.length) % this.hits.length; this.paintHits(); this.showHit(); } }
  showHit() { const hit = this.hits[this.hit]; if (hit) { const i = Model.offsets(this.lines[hit.line]).findIndex(([, to]) => to > hit.at); this.reveal(this.wordNode(hit.line, i), true); } }
  replace(value, all) {
    if (!this.hits.length) return 0;
    const hits = all ? this.hits : [this.hits[this.hit]], keep = this.hit;
    this.apply(Model.replaceHits(this.lines, hits, value));
    this.hits = Model.find(this.lines, ...this.query); this.hit = this.hits.length ? Math.min(keep, this.hits.length - 1) : -1; this.paintHits(); this.showHit();
    return hits.length;
  }
  paintHits() {
    if (!CSS.highlights) return;
    if (this.query && this.hits.length) this.hits = Model.find(this.lines, ...this.query);
    const ranges = [], current = [];
    this.hits.forEach((hit, n) => {
      const spans = Model.offsets(this.lines[hit.line]);
      spans.forEach(([from, to], i) => {
        if (to <= hit.at || from >= hit.end) return;
        const node = this.wordNode(hit.line, i)?.firstChild; if (!node) return;
        const range = new Range(); range.setStart(node, Math.max(0, hit.at - from)); range.setEnd(node, Math.min(to - from, hit.end - from));
        (n === this.hit ? current : ranges).push(range);
      });
    });
    CSS.highlights.set('hit', new Highlight(...ranges)); CSS.highlights.set('hit-now', new Highlight(...current));
  }
  clearSearch() { this.hits = []; this.hit = -1; this.query = null; this.paintHits(); }
}
