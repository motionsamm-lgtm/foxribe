'use strict';
// <fox-select>: the one dropdown of the app. It takes <option> children or `options`, has `value`, and sends "input" and "change" like a
// normal <select>. Attributes: label (its name for screen readers), search (placeholder of a search box), compact.
// An option is { value, label, note, lang, tag, group, find, action }. An action is not chosen: it sends "action" with its value.
(() => {
  const make = (tag, className, text) => { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; return n; };
  const symbol = name => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#i-' + name); s.setAttribute('aria-hidden', 'true'); s.append(u); return s; };
  const flat = text => String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const GAP = 6, EDGE = 8, TALL = 372;
  let count = 0, open = null;

  class FoxSelect extends HTMLElement {
    #options = []; #value = ''; #shown = []; #active = -1; #typed = ''; #typing = 0; #built = false;

    connectedCallback() {
      if (this.#built) return; this.#built = true;
      const given = [...this.querySelectorAll('option')].map(o => ({ value: o.value, label: o.textContent.trim() })); this.textContent = '';
      this.key = this.id || 'fox' + ++count;
      const button = this.button = make('button', 'fox-field'); button.type = 'button'; button.setAttribute('role', 'combobox');
      button.setAttribute('aria-haspopup', 'listbox'); button.setAttribute('aria-expanded', 'false'); button.setAttribute('aria-controls', this.key + '-list');
      if (this.getAttribute('label')) button.setAttribute('aria-label', this.getAttribute('label'));
      if (this.title) { button.title = this.title; this.removeAttribute('title'); }
      this.text = make('span', 'fox-value'); button.append(this.text, symbol('chevron'));
      const panel = this.panel = make('div', 'fox-panel'); panel.popover = 'manual';
      if (this.hasAttribute('search')) {
        const row = make('div', 'fox-search'), box = this.box = make('input'); box.type = 'text'; box.placeholder = this.getAttribute('search'); box.spellcheck = false; box.autocomplete = 'off';
        for (const [name, value] of [['role', 'combobox'], ['aria-autocomplete', 'list'], ['aria-expanded', 'true'], ['aria-controls', this.key + '-list'], ['aria-label', this.getAttribute('search')]]) box.setAttribute(name, value);
        // Typing here is not a change of the choice, so nobody outside hears about it.
        box.addEventListener('input', e => { e.stopPropagation(); this.#draw(); this.#go(this.#shown.length ? 0 : -1); this.#place(); }); box.addEventListener('change', e => e.stopPropagation());
        row.append(symbol('search'), box); panel.append(row);
      }
      this.list = make('div', 'fox-list'); this.list.id = this.key + '-list'; this.list.setAttribute('role', 'listbox'); this.list.setAttribute('aria-label', this.getAttribute('label') || 'Choices');
      this.none = make('p', 'fox-none'); this.none.setAttribute('role', 'status'); this.foot = make('div', 'fox-foot');
      this.list.append(make('div', 'fox-rows'), this.foot); panel.append(this.list, this.none); this.append(button, panel);

      button.addEventListener('click', () => this.panel.matches(':popover-open') ? this.close() : this.open());
      this.addEventListener('keydown', e => this.#key(e));
      panel.addEventListener('mousedown', e => { if (e.target !== this.box) e.preventDefault(); });        // the focus stays where the keys are read
      // Only a pointer that really moved: the browser also reports a "move" when the list changes under a pointer that rests.
      panel.addEventListener('mousemove', e => { const at = e.clientX + ',' + e.clientY, moved = this.pointer && this.pointer !== at; this.pointer = at; const row = e.target.closest('.fox-option'); if (row && moved) this.#go(Number(row.dataset.at), false); });
      panel.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); const row = e.target.closest('.fox-option'); if (row) this.#choose(this.#shown[row.dataset.at]); });
      this.addEventListener('focusout', e => { if (this.isOpen && !this.contains(e.relatedTarget)) this.close(false); });
      if (given.length) this.options = given; else this.#label();
    }

    get options() { return this.#options; }
    set options(list) { this.#options = list; if (!list.some(o => !o.action && o.value === this.#value)) this.#value = list.find(o => !o.action)?.value ?? ''; this.#label(); if (this.isOpen) { this.#draw(); this.#place(); } }
    get value() { return this.#value; }
    set value(value) { const all = this.#options.filter(o => !o.action); this.#value = (all.find(o => o.value === String(value)) || all[0])?.value ?? ''; this.#label(); }
    get disabled() { return this.button.disabled; }
    set disabled(off) { this.button.disabled = Boolean(off); if (off) this.close(false); }
    get isOpen() { return Boolean(this.panel?.matches(':popover-open')); }
    focus(options) { this.button.focus(options); }

    #label() { if (!this.text) return; const now = this.#options.find(o => !o.action && o.value === this.#value); this.text.textContent = now ? now.short || now.label : ''; }

    #draw() {
      const query = this.box ? flat(this.box.value.trim()) : '', rows = this.list.firstChild; rows.textContent = ''; this.foot.textContent = '';
      const choices = this.#options.filter(o => !o.action); let found = choices;
      if (query) {          // names that start with it come first; a language that is listed twice shows once
        const rank = o => { const all = [o.label, o.note, o.find].filter(Boolean).map(flat); return o.value === query ? -1 : all.some(t => t.startsWith(query)) ? 0 : all.some(t => t.split(/[\s(-]+/).some(w => w.startsWith(query))) ? 1 : all.some(t => t.includes(query)) ? 2 : 3; };
        const seen = new Set(); found = choices.filter(o => !seen.has(o.value) && seen.add(o.value)).map(o => [rank(o), o]).filter(([r]) => r < 3).sort((a, b) => a[0] - b[0]).map(([, o]) => o);
      }
      this.#shown = [...found, ...this.#options.filter(o => o.action)]; let group = null, into = rows; const now = this.#shown.find(o => !o.action && o.value === this.#value);
      this.#shown.forEach((o, at) => {
        if (!o.action && !query && o.group !== group) {
          group = o.group; into = rows;
          if (group) { into = make('div', 'fox-group'); into.setAttribute('role', 'group'); into.setAttribute('aria-label', group); const head = make('div', 'fox-head', group); head.setAttribute('aria-hidden', 'true'); into.append(head); rows.append(into); }
        }
        const row = make('div', 'fox-option'); row.id = `${this.key}-${at}`; row.dataset.at = at; row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', String(o === now));
        row.append(make('span', 'fox-label', o.label));
        if (o.note) { const own = make('bdi', 'fox-note', o.note); if (o.lang) own.lang = o.lang; row.append(own); }
        if (o.tag) row.append(make('span', 'fox-tag', o.tag));
        const tick = symbol('tick'); tick.classList.add('fox-tick'); row.append(tick); (o.action ? this.foot : into).append(row);
      });
      this.none.textContent = query && !found.length ? 'Nothing matches that.' : ''; this.none.hidden = !this.none.textContent; this.foot.hidden = !this.foot.children.length;
    }

    // Under the field, or above it when there is more room there. It lies on top of everything, so no box can cut it off.
    #place() {
      const field = this.button.getBoundingClientRect(), panel = this.panel, at = this.list.scrollTop, below = innerHeight - field.bottom - GAP - EDGE, above = field.top - GAP - EDGE;
      panel.style.maxHeight = ''; panel.style.minWidth = field.width + 'px'; panel.style.width = field.width >= 280 ? field.width + 'px' : '';
      const wanted = Math.min(TALL, panel.scrollHeight + 2, this.list.scrollHeight + (panel.offsetHeight - this.list.offsetHeight));
      const up = this.isOpen && panel.dataset.side ? panel.dataset.side === 'up' : below < wanted && above > below;
      panel.dataset.side = up ? 'up' : 'down'; panel.style.maxHeight = Math.max(120, Math.min(TALL, up ? above : below)) + 'px';
      panel.style.left = Math.max(EDGE, Math.min(field.left, innerWidth - panel.offsetWidth - EDGE)) + 'px';
      panel.style.top = up ? 'auto' : field.bottom + GAP + 'px'; panel.style.bottom = up ? innerHeight - field.top + GAP + 'px' : 'auto';
      this.list.scrollTop = at;          // measuring lets the list grow for a moment, which would send it back to the top
    }
    #follow = e => { if (e.type === 'resize') this.close(false); else if (!this.contains(e.target)) this.#place(); };
    #outside = e => { if (!this.contains(e.target)) this.close(false); };

    open() {
      if (this.isOpen || this.button.disabled) return;
      open?.close(false); open = this; this.#typed = ''; if (this.box) this.box.value = '';
      this.dispatchEvent(new Event('opening')); this.#draw(); delete this.panel.dataset.side;
      this.panel.style.visibility = 'hidden'; this.panel.showPopover(); delete this.panel.dataset.side; this.#side(); this.panel.style.visibility = '';
      this.button.setAttribute('aria-expanded', 'true'); this.toggleAttribute('open', true);
      this.#go(Math.max(0, this.#shown.findIndex(o => !o.action && o.value === this.#value)), true, true); this.box?.focus({ preventScroll: true });
      addEventListener('scroll', this.#follow, true); addEventListener('resize', this.#follow); document.addEventListener('pointerdown', this.#outside, true);
    }
    #side() { this.panel.dataset.side = ''; this.#place(); }

    close(back = true) {
      if (!this.isOpen) return;
      if (open === this) open = null;
      removeEventListener('scroll', this.#follow, true); removeEventListener('resize', this.#follow); document.removeEventListener('pointerdown', this.#outside, true);
      this.button.setAttribute('aria-expanded', 'false'); this.toggleAttribute('open', false); this.button.removeAttribute('aria-activedescendant');
      const inside = this.panel.contains(document.activeElement); this.panel.hidePopover(); if (back || inside) this.button.focus({ preventScroll: true });
    }

    #go(at, scroll = true, middle = false) {
      this.list.querySelector('.active')?.classList.remove('active'); this.#active = at; const row = at < 0 ? null : document.getElementById(`${this.key}-${at}`), reader = this.box || this.button;
      if (!row) return reader.removeAttribute('aria-activedescendant');
      row.classList.add('active'); reader.setAttribute('aria-activedescendant', row.id);
      if (scroll) { if (at === 0) this.list.scrollTop = 0; else row.scrollIntoView({ block: middle ? 'center' : 'nearest' }); }
    }
    #choose(o) {
      if (!o) return; this.close();
      if (o.action) return void this.dispatchEvent(new CustomEvent('action', { detail: o.value }));
      if (o.value === this.#value) return;
      this.#value = o.value; this.#label(); for (const type of ['input', 'change']) this.dispatchEvent(new Event(type, { bubbles: true }));
    }

    #key(e) {
      if (e.isComposing) return;
      const typing = e.target === this.box, letter = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey, take = () => { e.preventDefault(); e.stopPropagation(); };
      if (!this.isOpen) {
        if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key) && !e.ctrlKey && !e.metaKey) { take(); this.open(); }
        return;                                             // everything else belongs to the page
      }
      const last = this.#shown.length - 1, page = Math.max(1, Math.floor(this.list.clientHeight / 40) - 1), to = at => { take(); if (last >= 0) this.#go(Math.max(0, Math.min(last, at))); };
      if (e.key === 'ArrowDown') return e.altKey ? take() : to(this.#active + 1);
      if (e.key === 'ArrowUp') { if (e.altKey) { take(); return this.close(); } return to(this.#active - 1); }
      if (e.key === 'PageDown') return to(this.#active + page);
      if (e.key === 'PageUp') return to(this.#active - page);
      if (e.key === 'Home' && !typing) { this.#typed = ''; return to(0); }
      if (e.key === 'End' && !typing) return to(last);
      if (e.key === 'Enter' || (e.key === ' ' && !typing && !this.#typed)) { take(); return this.#choose(this.#shown[this.#active]); }
      if (e.key === 'Escape') { take(); return this.close(); }
      if (e.key === 'Tab') return this.close();             // the browser then moves on from the field
      e.stopPropagation(); if (typing || !letter) return;
      e.preventDefault(); clearTimeout(this.#typing); this.#typing = setTimeout(() => { this.#typed = ''; }, 700); this.#typed += flat(e.key);
      const same = new Set(this.#typed).size === 1, look = same ? this.#typed[0] : this.#typed, from = same ? this.#active + 1 : this.#active;
      for (let i = 0; i <= last; i++) { const at = (from + i) % (last + 1); if (flat(this.#shown[at].label).startsWith(look)) return this.#go(at); }
    }
  }
  customElements.define('fox-select', FoxSelect);
})();
