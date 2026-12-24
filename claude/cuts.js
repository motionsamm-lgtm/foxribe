'use strict';
// Trimming: finds what could go (retakes, false starts, fillers, long pauses), and turns approved cuts into kept pieces and a
// Premiere XML. Works on words and times only; the quiet spots are found in the sound by engine/trim.py. No files are touched here.
const Model = require('../ui/model.js');

const key = text => text.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '');
const FILLERS = { en: 'um umm uh uhh uhm erm er hm hmm', de: 'äh ähm öh öhm hm hmm', es: 'eh em ehm', fr: 'euh heu', it: 'ehm', pt: 'hum', other: 'uhm hmm ehm' };
const CHATTER = new Set('okay ok sorry wait again cut redo restart hold sec second alright right oops damn messed up let me do that one more time go from the top start over'.split(' '));
const EMPHASIS = new Set('very really no yes yeah so many much more far long ha bye that had is okay ok well now never wow knock blah please hey one two three four five six seven eight nine ten zero oh'.split(' '));
const DEFAULTS = { pause: .8, leave: .35 };

// All words in one row, with their unit: a sentence, or a stretch between clear pauses.
function flat(lines) {
  const words = lines.flatMap(line => line.words.map(w => ({ ...w, speaker: line.speaker || null, k: key(w.t) })));
  let unit = 0;
  words.forEach((w, i) => {
    const last = words[i - 1];
    if (last && (/[.?!…]["'”’)]*$/.test(last.t) || w.s - last.e >= .9 || last.speaker !== w.speaker)) unit++;
    w.unit = unit;
  });
  return words;
}

function alike(a, b) {                   // 2 * common words in order / all words
  const row = new Uint16Array(b.length + 1);
  for (const x of a) { let left = 0; for (let j = 1; j <= b.length; j++) { const up = row[j]; row[j] = x === b[j - 1] ? left + 1 : Math.max(up, row[j - 1]); left = up; } }
  return a.length + b.length ? 2 * row[b.length] / (a.length + b.length) : 1;
}

// Speech that is said again: the first version goes, the last one stays. Returns { first, last, kind, sure, instead }.
function repeats(words) {
  const out = [], K = words.map(w => w.k), n = words.length;
  const from = i => { while (i && words[i - 1].unit === words[i].unit) i--; return i; }, to = i => { while (i + 1 < n && words[i + 1].unit === words[i].unit) i++; return i + 1; };
  const starts = i => !i || words[i - 1].unit !== words[i].unit || words[i].s - words[i - 1].e >= .25 || /[,;:—–-]$/.test(words[i - 1].t);
  const finished = j => /[.?!…]["'”’)]*$/.test(words[j - 1].t);
  const test = (i, j) => {
    const L = j - i; let k = 0; while (k < 60 && j + k < n && K[i + k] && K[i + k] === K[j + k]) k++;
    if (!k) return null;
    if (k >= L) {                                     // the same words twice in a row
      if (L === 1) return { kind: 'false start', sure: !EMPHASIS.has(K[i]) && !/[.?!]$/.test(words[i].t) && !/^\d+$/.test(K[i]) };
      if (L === 2) return { kind: 'false start', sure: !['and', 'by', 'after', 'or'].some(x => K[i] === x || K[i + 1] === x) && !(EMPHASIS.has(K[i]) && EMPHASIS.has(K[i + 1])) };
      return { kind: finished(j) || L > 6 ? 'retake' : 'false start', sure: true };
    }
    if (k < 2 || !starts(i) || L < 3) return null;
    const one = to(i) - i, between = words.slice(i + one, j);          // a whole sentence again, with only chatter in between
    if (k >= one && one >= 3 && i + one <= j) {
      const chat = between.filter(w => CHATTER.has(w.k)).length;
      if (between.length <= 14 && chat >= between.length * .5) return { kind: 'retake', sure: true };
      if (between.length <= 8) return { kind: 'retake', sure: false };
    }
    const like = alike(K.slice(i, j), K.slice(j, Math.min(n, j + L)));
    if (L >= 4 && like >= .75) return { kind: 'retake', sure: k >= 3 || like >= .85 };
    const whole = words.slice(i, j).some((_, x) => finished(i + x + 1));      // a complete sentence in between: more than a false start
    if (!finished(j) && k >= 3 && L <= 40 && !whole) return { kind: 'false start', sure: true };
    if (!finished(j) && !whole && k === 2 && L <= 8 && words[j].s - words[j - 1].e >= .15) return { kind: 'false start', sure: false };
    if (L >= 5 && L <= 60 && like >= .55 && k >= 2) return { kind: 'retake', sure: false };
    return null;
  };
  for (let i = 0; i < n;) {
    let found = null;
    for (let j = i + 1; j < n && j - i <= 160 && words[j].s - words[i].s <= 90 && words[j].speaker === words[i].speaker; j++) {
      if (!K[i] || K[j] !== K[i]) continue;
      const hit = test(i, j); if (hit && (!found || (hit.sure && !found.sure))) found = { i, j, ...hit };
      if (found?.sure) break;
    }
    if (!found) { i++; continue; }
    let { i: a, j: b } = found;
    // "So the secret is... The secret is": one or two loose words at the start of a sentence belong to it.
    if (found.kind === 'retake' && words[a].unit !== words[b].unit) { if (a - from(a) <= 2) a = from(a); if (b - from(b) <= 2 && from(b) > a) b = from(b); }
    // The second time broke off and the first was complete: the second one goes.
    let k = 0; while (b + k < n && K[a + k] === K[b + k]) k++;
    if (found.kind === 'retake' || !found.sure) { if (k >= 2 && k < b - a && finished(b) && to(b) === b + k && k < to(a) - a) { out.push({ first: b, last: b + k - 1, kind: 'false start', sure: true, instead: a }); i = b + k; continue; } }
    out.push({ first: a, last: b - 1, kind: found.kind, sure: found.sure, instead: b });
    i = found.sure ? b : i + 1;
  }
  // A complete sentence, then only its beginning again
  for (let u = 0, i = 0; i < n; i = to(i), u++) {
    const end = to(i), next = end < n ? to(end) : end; let k = 0; while (end + k < next && K[i + k] === K[end + k]) k++;
    if (k >= 2 && end + k === next && k < end - i && finished(end) && !out.some(c => c.first <= next - 1 && c.last >= end)) out.push({ first: end, last: next - 1, kind: 'false start', sure: true, instead: i });
  }
  return out;
}

// The proposed cut list. add: cuts someone chose by word number, [{ first, last, why }].
function find(lines, { language, duration, pause = DEFAULTS.pause, leave = DEFAULTS.leave, add = [] } = {}) {
  const words = flat(lines), cuts = [], gone = new Set(), fillers = new Set((FILLERS[language] || FILLERS.other).split(' '));
  const taken = (a, b) => { for (let i = a; i <= b; i++) if (gone.has(i)) return true; return false; };
  const put = cut => { if (cut.sure) for (let i = cut.first; i <= cut.last; i++) gone.add(i); cuts.push(cut); };
  for (const { first, last, why } of add) put({ first, last, kind: 'chosen', sure: true, ...(why ? { why } : {}) });
  const said = repeats(words); for (const cut of [...said.filter(c => c.sure), ...said.filter(c => !c.sure)]) if (!taken(cut.first, cut.last)) put(cut);
  words.forEach((w, i) => { if (fillers.has(w.k) && !gone.has(i)) put({ first: i, last: i, kind: 'filler', sure: true }); });
  const unheard = i => words[i]?.missed !== undefined || words[i + 1]?.before !== undefined;        // the app heard a voice here
  const gap = (after, start, end) => { if (end - start >= pause && !(gone.has(after) || gone.has(after + 1))) cuts.push({ after, kind: 'pause', start, end, sure: !unheard(after) }); };
  if (words.length) {
    gap(-1, 0, words[0].s); for (let i = 0; i + 1 < words.length; i++) gap(i, words[i].e, words[i + 1].s);
    if (duration) gap(words.length - 1, words.at(-1).e, duration);
  }
  const at = c => c.kind === 'pause' ? c.start : words[c.first].s;
  cuts.sort((a, b) => at(a) - at(b)); cuts.forEach((c, i) => { c.n = i + 1; if (c.kind !== 'pause') { c.start = words[c.first].s; c.end = words[c.last].e; } });
  return { words, cuts, leave };
}

// "recommended", 4 and "7-12" to a set of cut numbers
function choose(cuts, wanted) {
  const out = new Set(), known = new Set(cuts.map(c => c.n));
  for (const item of wanted) {
    if (item === 'recommended') { for (const c of cuts) if (c.sure) out.add(c.n); continue; }
    const range = /^(\d+)(?:-(\d+))?$/.exec(String(item)); if (!range) return null;
    const a = Number(range[1]), b = Number(range[2] ?? a); if (b < a || !known.has(a) || !known.has(b)) return null;
    for (let i = a; i <= b; i++) out.add(i);
  }
  return out;
}

// Where to look for the quiet spots. Every joint: sound stops somewhere in `out`, goes on somewhere in `in` ([from, to, best]).
function joints({ words, cuts, leave }, chosen, total) {
  const gone = new Set(), pauses = new Map(), out = [];
  for (const c of cuts) if (chosen.has(c.n)) { if (c.kind === 'pause') pauses.set(c.after, c); else for (let i = c.first; i <= c.last; i++) gone.add(i); }
  const kept = words.map((_, i) => i).filter(i => !gone.has(i));
  if (!kept.length) return null;
  for (let x = -1; x < kept.length; x++) {
    const p = kept[x] ?? -1, q = kept[x + 1] ?? words.length, P = words[p], Q = words[q], cut = q - p > 1, rest = pauses.get(p);
    if (!cut && !rest) continue;
    const first = words[p + 1], last = words[q - 1], sentence = !P || !Q || P.unit !== Q.unit || /[,;:]$/.test(P.t);
    // What is left of the pause: as asked for a pause, a breath between sentences, almost nothing inside one.
    const stay = !cut ? leave : sentence ? Math.min(leave, .28) : .12;
    const mid = !cut ? (P && Q ? (P.e + Q.s) / 2 : 0) : 0;
    const outEnd = !P ? 0 : cut ? Math.max(P.e, first.s + .03) : Q ? mid : total, inStart = !Q ? total : cut ? Math.min(Q.s, last.e - .03) : P ? mid : 0;
    out.push({
      numbers: cuts.filter(c => chosen.has(c.n) && (c.kind === 'pause' ? c.after === p : c.first > p && c.last < q)).map(c => c.n), before: p, after: q,
      out: P ? [P.e - .03, outEnd, Math.min(P.e + stay * .55, (P.e + outEnd) / 2 + .02)] : null,
      in: Q ? [inStart, Q.s + .02, Math.max(Q.s - stay * .45, (inStart + Q.s) / 2 - .02)] : null
    });
  }
  return out;
}

// Kept pieces in frames, from the joints the engine found a quiet spot for.
function pieces(found, frames) {
  const out = []; let at = 0;
  for (const j of found) { if (!j.ok) continue; if (j.out > at) out.push([at, j.out]); at = Math.max(at, j.in); }
  if (at < frames) out.push([at, frames]);
  return out;
}

// ---- Premiere ----
const escape = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
// file, media: { fps: [n, d], frames, width, height, audio: [channels per track], rate }, kept: [[from, to]] in frames
function premiere({ file, name, media, kept }) {
  const fps = media.fps[0] / media.fps[1], base = Math.round(fps), ntsc = Math.abs(fps - base) > .001 ? 'TRUE' : 'FALSE';
  const rate = `<rate><timebase>${base}</timebase><ntsc>${ntsc}</ntsc></rate>`, zero = `<timecode>${rate}<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode>`;
  const picture = `<samplecharacteristics>${rate}<width>${media.width || 1920}</width><height>${media.height || 1080}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics>`;
  const url = 'file://localhost/' + file.replace(/\\/g, '/').replace(/^\/+/, '').split('/').map((part, i) => i === 0 && /^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part)).join('/');
  const sound = media.audio.map(channels => `<audio><samplecharacteristics><depth>16</depth><samplerate>${media.rate}</samplerate></samplecharacteristics><channelcount>${channels}</channelcount></audio>`).join('');
  const title = file.split(/[\\/]/).pop(); let written = false;
  const source = () => { if (written) return '<file id="file-1"/>'; written = true;
    return `<file id="file-1"><name>${escape(title)}</name><pathurl>${escape(url)}</pathurl>${rate}<duration>${media.frames}</duration>${zero}<media>${media.width ? `<video>${picture}</video>` : ''}${sound}</media></file>`; };
  const tracks = [...(media.width ? ['video'] : []), ...media.audio.map((_, i) => i)], total = kept.reduce((sum, [a, b]) => sum + b - a, 0);
  const id = (track, k) => track === 'video' ? `v-${k + 1}` : `a${track + 1}-${k + 1}`;
  const rows = tracks.map(track => { let at = 0; return kept.map(([a, b], k) => {
    const links = tracks.map(t => `<link><linkclipref>${id(t, k)}</linkclipref><mediatype>${t === 'video' ? 'video' : 'audio'}</mediatype><trackindex>${t === 'video' ? 1 : t + 1}</trackindex><clipindex>${k + 1}</clipindex>${t === 'video' ? '' : '<groupindex>1</groupindex>'}</link>`).join('');
    const clip = `<clipitem id="${id(track, k)}"><masterclipid>master-1</masterclipid><name>${escape(title)}</name><enabled>TRUE</enabled><duration>${media.frames}</duration>${rate}<start>${at}</start><end>${at + b - a}</end><in>${a}</in><out>${b}</out>${source()}` +
      `<sourcetrack><mediatype>${track === 'video' ? 'video' : 'audio'}</mediatype><trackindex>${track === 'video' ? 1 : track + 1}</trackindex></sourcetrack>${links}</clipitem>`;
    at += b - a; return clip; }).join(''); });
  const end = '<enabled>TRUE</enabled><locked>FALSE</locked>';
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n<xmeml version="4"><sequence id="sequence-1"><name>${escape(name)}</name><duration>${total}</duration>${rate}<media>` +
    `<video><format>${picture}</format><track>${media.width ? rows[0] : ''}${end}</track></video>` +
    `<audio><numOutputChannels>2</numOutputChannels><format><samplecharacteristics><depth>16</depth><samplerate>${media.rate}</samplerate></samplecharacteristics></format>` +
    media.audio.map((channels, i) => `<track premiereTrackType="${channels === 2 ? 'Stereo' : 'Mono'}">${rows[i + (media.width ? 1 : 0)]}${end}<outputchannelindex>1</outputchannelindex></track>`).join('') +
    `</audio></media>${zero}</sequence></xmeml>\n`;
}

// ---- Check: the trimmed sound transcribed again, against the words that should be in it ----
// wanted: [{ k, t, at, joint }] with the time in the trimmed sound. Returns the places that differ.
function compare(wanted, heard) {
  const a = wanted.filter(w => w.k), b = heard.filter(w => w.k), n = a.length, m = b.length;
  const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) table[i][j] = a[i].k === b[j].k ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const out = []; let i = 0, j = 0, fromI = 0, fromJ = 0;
  const flush = () => {
    if (i === fromI && j === fromJ) return;
    const lost = a.slice(fromI, i), extra = b.slice(fromJ, j);
    if (lost.map(w => w.k).join('') === extra.map(w => w.k).join('')) return;           // "every day" and "everyday"
    const at = lost[0]?.at ?? extra[0].at, near = a.slice(Math.max(0, fromI - 1), i + 1).some(w => w.joint);
    out.push({ at, lost: lost.map(w => w.t).join(' '), extra: extra.map(w => w.t).join(' '), near });
  };
  while (i < n && j < m) {
    if (a[i].k === b[j].k) { flush(); i++; j++; fromI = i; fromJ = j; } else if (table[i + 1][j] >= table[i][j + 1]) i++; else j++;
  }
  i = n; j = m; flush();
  return out;
}

const describe = ({ words, cuts }) => cuts.map(c => {
  const time = `${Model.clock(c.start, true)}-${Model.clock(c.end, true)} (${(c.end - c.start).toFixed(1)} s)`, quote = (a, b) => { const all = words.slice(a, b + 1).map(w => w.t); return '"' + (all.length > 24 ? [...all.slice(0, 12), '…', ...all.slice(-8)] : all).join(' ') + '"'; };
  const maybe = c.sure ? '' : '  MAYBE, not recommended';
  if (c.kind === 'pause') return `${c.n}. ${time} pause ${c.after < 0 ? 'at the start' : c.after === words.length - 1 ? 'at the end' : `after "${words[c.after].t}"`}${c.sure ? '' : ', but a voice may be in it'}${maybe}`;
  return `${c.n}. ${time} ${c.kind}: ${quote(c.first, c.last)}${c.instead !== undefined ? `, kept instead at ${Model.clock(words[c.instead].s, true)}: ${quote(c.instead, Math.min(words.length - 1, c.instead + 9))}` : ''}${c.why ? ` (${c.why})` : ''}${maybe}`;
});

// The same list for the window
const rows = ({ words, cuts }) => cuts.map(c => {
  const quote = (a, b) => words.slice(a, b + 1).map(w => w.t).join(' ');
  return { n: c.n, start: c.start, end: c.end, kind: c.kind, sure: c.sure, text: c.kind === 'pause' ? '' : quote(c.first, c.last), near: c.kind === 'pause' && c.after >= 0 ? words[c.after].t : '', voice: c.kind === 'pause' && !c.sure,
    ...(c.instead !== undefined ? { instead: { at: words[c.instead].s, text: quote(c.instead, Math.min(words.length - 1, c.instead + 14)) } } : {}) };
});

module.exports = { rows, find, flat, repeats, choose, joints, pieces, premiere, compare, describe, key, FILLERS };
