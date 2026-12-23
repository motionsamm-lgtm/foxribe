'use strict';
// Playback and the waveform. The waveform also marks doubtful words, so you can see where to check.
class Player {
  constructor({ audio, canvas, wave, onTime, onState }) {
    Object.assign(this, { audio, canvas, wave, onTime, onState });
    this.peaks = null; this.marks = []; this.duration = 0; this.loaded = false; this.hover = null;
    const frame = () => { if (!audio.paused) { this.tick(); requestAnimationFrame(frame); } };
    audio.addEventListener('play', () => { onState(true); requestAnimationFrame(frame); });
    audio.addEventListener('pause', () => { onState(false); this.tick(); });
    audio.addEventListener('seeked', () => this.tick());
    audio.addEventListener('ended', () => onState(false));
    const at = e => { const box = wave.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * this.duration; };
    wave.addEventListener('pointerdown', e => { if (!this.loaded || e.button) return; wave.setPointerCapture(e.pointerId); this.dragging = true; this.seek(at(e)); });
    wave.addEventListener('pointermove', e => { this.hover = at(e); if (this.dragging) this.seek(this.hover); else this.draw(); });
    wave.addEventListener('pointerleave', () => { this.hover = null; this.draw(); });
    for (const type of ['pointerup', 'pointercancel']) wave.addEventListener(type, () => { this.dragging = false; });
    wave.addEventListener('keydown', e => {
      const step = { ArrowLeft: -5, ArrowRight: 5, PageDown: -30, PageUp: 30 }[e.key];
      if (step) { e.preventDefault(); e.stopPropagation(); this.seek(this.time + step); }
    });
    new ResizeObserver(() => this.draw()).observe(wave);
  }

  get time() { return this.audio.currentTime || 0; }

  load(player, duration) {
    this.audio.pause();
    this.duration = duration || 0; this.loaded = Boolean(player); this.peaks = null;
    if (player) {
      this.audio.src = player.url;
      this.audio.onloadedmetadata = () => { if (Number.isFinite(this.audio.duration)) this.duration = this.audio.duration; this.tick(); };
      if (player.waveform?.peaks) this.peaks = Uint8Array.from(atob(player.waveform.peaks), c => c.charCodeAt(0));
    } else { this.audio.removeAttribute('src'); this.audio.load(); }
    this.tick();
  }

  toggle() { if (this.loaded) this.audio.paused ? this.audio.play().catch(() => {}) : this.audio.pause(); }
  seek(seconds) { if (this.loaded) { this.audio.currentTime = Math.min(Math.max(0, seconds), this.duration || seconds); this.tick(); } }
  setSpeed(rate) { this.audio.playbackRate = this.audio.defaultPlaybackRate = rate; }
  setMarks(marks) { this.marks = marks; this.draw(); }

  tick() {
    this.onTime(this.time, this.duration);
    this.wave.setAttribute('aria-valuemax', Math.round(this.duration)); this.wave.setAttribute('aria-valuenow', Math.round(this.time));
    this.wave.setAttribute('aria-valuetext', Model.clock(this.time));
    this.draw();
  }

  draw() {
    const { canvas, wave } = this, scale = devicePixelRatio || 1, w = wave.clientWidth, h = wave.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) { canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale); }
    const c = canvas.getContext('2d'), style = getComputedStyle(document.documentElement), colour = name => style.getPropertyValue(name).trim();
    c.setTransform(scale, 0, 0, scale, 0, 0); c.clearRect(0, 0, w, h);
    const played = this.duration ? this.time / this.duration * w : 0, bar = 2, gap = 1.5, middle = h / 2 - 2;
    const count = Math.floor(w / (bar + gap)), per = this.peaks ? this.peaks.length / count : 0;
    for (let i = 0; i < count; i++) {
      let top = 0;
      if (this.peaks) for (let k = Math.floor(i * per); k < Math.max(Math.floor((i + 1) * per), Math.floor(i * per) + 1); k++) top = Math.max(top, this.peaks[k] || 0);
      const x = i * (bar + gap), size = Math.max(2, top / 255 * (h - 14));
      c.fillStyle = colour(x < played ? '--accent' : '--wave');
      c.beginPath(); c.roundRect(x, middle - size / 2, bar, size, 1); c.fill();
    }
    if (!this.duration) return;
    c.fillStyle = colour('--doubt');
    for (const t of this.marks) { c.beginPath(); c.arc(t / this.duration * w, h - 3, 1.8, 0, 7); c.fill(); }
    if (this.hover !== null && this.loaded) { c.fillStyle = colour('--muted'); c.fillRect(this.hover / this.duration * w, 2, 1, h - 10); }
    c.fillStyle = colour('--accent'); c.fillRect(Math.min(w - 2, Math.max(0, played - 1)), 0, 2, h - 8);
  }
}
