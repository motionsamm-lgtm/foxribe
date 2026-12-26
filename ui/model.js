'use strict';
// Transcript data and exports. No DOM in here, so it can be tested with plain Node (see bench/test_model.js).
(function (root) {
  const clean = text => String(text ?? '').replace(/\s+/g, ' ').trim();
  const keyOf = text => text.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '');

  // Spread words over a time range by length, for text that has no word times. est: the time is a guess until the engine has
  // measured it (see retimed).
  function spread(texts, start, end) {
    const total = texts.reduce((sum, t) => sum + t.length + 1, 0) || 1;
    let at = start;
    return texts.map(t => {
      const from = at;
      at += (end - start) * (t.length + 1) / total;
      return { t, s: from, e: at, est: true };
    });
  }

  let nextLine = 1;
  const newId = () => nextLine++;

  function fromResult(result) {
    let group = 0;
    return (result.chunks || []).map(chunk => {
      let words;
      if (Array.isArray(chunk.words) && chunk.words.length) {
        words = chunk.words.map(w => {
          const out = { t: clean(w.text), s: w.start, e: w.end };
          if (w.low) {
            if (!w.alt_with_previous) group++;
            out.low = true; out.g = group;
            if (typeof w.alt === 'string') out.alt = w.alt;
          }
          for (const [from, to] of [['missed', 'missed'], ['missed_before', 'before']]) {     // possible missing word after / before this one
            if (typeof w[from] === 'string') { out[to] = w[from]; if (Array.isArray(w[from + '_at'])) out[to + 'At'] = w[from + '_at']; }
          }
          return out;
        }).filter(w => w.t);
        let head = null;
        for (const w of words) {                 // every word of a group knows the other version
          if (!w.low) { head = null; continue; }
          if (head && head.g === w.g) { if (head.alt !== undefined) w.alt = head.alt; } else head = w;
        }
      } else {
        const texts = clean(chunk.text).split(' ').filter(Boolean);
        words = spread(texts, chunk.start ?? 0, Math.max(chunk.end ?? 0, chunk.start ?? 0));
      }
      return { id: newId(), start: chunk.start ?? 0, end: chunk.end ?? 0, speaker: chunk.speaker || null, words };
    }).filter(line => line.words.length);
  }

  const text = line => line.words.map(w => w.t).join(' ');

  function withWords(line, words) {
    return { ...line, words, start: words.length ? words[0].s : line.start, end: words.length ? words.at(-1).e : line.end };
  }

  // Typing new words into a gap answers its "possible missing word" mark.
  const gapFilled = (old, i, fromI, j, fromJ) => j > fromJ && i === fromI;

  // Replace a line's text. Words that did not change keep their exact times and marks.
  function retext(line, value) {
    const texts = clean(value).split(' ').filter(Boolean);
    if (!texts.length) return null;
    const old = line.words, a = old.map(w => keyOf(w.t) || w.t), b = texts.map(t => keyOf(t) || t);
    const n = a.length, m = b.length;
    const lcs = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
    const out = [];
    let i = 0, j = 0, fromI = 0, fromJ = 0;
    const flush = () => {
      if (j > fromJ) {
        const gone = old.slice(fromI, i);
        const before = out.length ? out.at(-1).e : (gone[0]?.s ?? line.start);
        const after = old[i] ? old[i].s : line.end;
        const start = gone.length ? gone[0].s : before;
        const end = gone.length ? gone.at(-1).e : Math.max(after, before);
        out.push(...spread(texts.slice(fromJ, j), start, Math.max(end, start)));
      }
    };
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        flush();
        const kept = { ...old[i], t: texts[j] };
        if (gapFilled(old, i, fromI, j, fromJ)) { const last = out.at(-1); if (last) { delete last.missed; delete last.missedAt; } delete kept.before; delete kept.beforeAt; }
        if (kept.t !== old[i].t) { delete kept.low; delete kept.alt; delete kept.g; }
        out.push(kept); i++; j++; fromI = i; fromJ = j;
      } else if (lcs[i + 1][j] >= lcs[i][j + 1]) i++;
      else j++;
    }
    i = n; j = m; flush();
    return withWords(line, out);
  }

  // Accept the other model's version of a doubtful group ('' removes the words), or keep the current one.
  function settle(line, g, useOther) {
    const from = line.words.findIndex(w => w.g === g);
    if (from < 0) return line;
    let to = from;
    while (to < line.words.length && line.words[to].g === g) to++;
    const group = line.words.slice(from, to);
    const texts = useOther ? clean(group[0].alt).split(' ').filter(Boolean) : null;
    const done = texts ? spread(texts, group[0].s, group.at(-1).e) : group.map(({ low, alt, g: _, ...w }) => w);
    if (texts?.length) {                          // "possible missing word" marks beside the group stay
      for (const k of ['before', 'beforeAt']) if (group[0][k] !== undefined) done[0][k] = group[0][k];
      for (const k of ['missed', 'missedAt']) if (group.at(-1)[k] !== undefined) done.at(-1)[k] = group.at(-1)[k];
    }
    const words = [...line.words.slice(0, from), ...done, ...line.words.slice(to)];
    if (!done.length && words.length) {           // removed words hand their "possible missing word" marks to a neighbour
      const heard = [group[0].before, group.at(-1).missed].filter(x => x !== undefined);
      if (heard.length) {
        const [k, side] = from ? [from - 1, 'missed'] : [0, 'before'];
        if (words[k][side] !== undefined) heard.unshift(words[k][side]);
        words[k] = { ...words[k], [side]: heard.filter(Boolean).join(' ') };
      }
    }
    return words.length ? withWords(line, words) : null;
  }

  // The other model heard extra words after this one: add them, or dismiss the hint.
  // side: 'missed' = after the word, 'before' = in front of it. text: what to add ('' = nothing was missing).
  function settleMissed(line, index, text, side = 'missed') {
    const { [side]: _, [side + 'At']: at, ...rest } = line.words[index];
    const [start, stop] = missedSpan(line, index, side);
    const extra = spread(clean(text).split(' ').filter(Boolean), start, Math.max(stop, start));
    const both = side === 'before' ? [...extra, rest] : [rest, ...extra];
    return withWords(line, [...line.words.slice(0, index), ...both, ...line.words.slice(index + 1)]);
  }

  // Where a possible missing word would be: its own time when the engine knows it, else the gap between its neighbours.
  function missedSpan(line, index, side = 'missed') {
    const word = line.words[index], next = line.words[index + 1], last = line.words[index - 1], at = word[side + 'At'];
    const [from, to] = side === 'before' ? [last ? last.e : Math.max(0, word.s - .4), word.s] : [word.e, next ? next.s : word.e + .4];
    return at ? [Math.max(from, at[0]), Math.max(from, side === 'before' || next ? Math.min(to, at[1]) : at[1])] : [from, Math.max(from, to)];
  }

  // Every spot that needs a check, in reading order. The key stays the same as long as the spot itself does not change,
  // so an answer given for it can never land on other words.
  function spots(lines) {
    const out = [], used = new Map();
    const add = (line, index, missed, at, current, other, count) => {
      let hash = 2166136261;
      for (const c of [missed || 'word', Math.round(at * 1000), current, other ?? '\u0001'].join('\u0000')) hash = Math.imul(hash ^ c.codePointAt(0), 16777619) >>> 0;
      const base = hash.toString(36), same = used.get(base) || 0; used.set(base, same + 1);
      out.push({ key: same ? `${base}-${same}` : base, line, index, ...(missed ? { missed } : { count }), at, current, other });
    };
    lines.forEach((line, l) => {
      let group = null;
      line.words.forEach((w, i) => {
        if (w.before !== undefined) add(l, i, 'before', missedSpan(line, i, 'before')[0], '', w.before);
        if (w.low && w.g !== group) {
          let end = i; while (line.words[end]?.low && line.words[end].g === w.g) end++;
          add(l, i, undefined, w.s, line.words.slice(i, end).map(x => x.t).join(' '), w.alt, end - i);
        }
        group = w.low ? w.g : null;
        if (w.missed !== undefined) add(l, i, 'missed', missedSpan(line, i)[0], '', w.missed);
      });
    });
    return out;
  }

  function find(lines, query, { matchCase = false, whole = false } = {}) {
    const wanted = matchCase ? query : query.toLowerCase();
    if (!wanted.trim()) return [];
    const letter = /[\p{L}\p{N}\p{M}]/u, hits = [];
    lines.forEach((line, index) => {
      const body = matchCase ? text(line) : text(line).toLowerCase();
      for (let at = body.indexOf(wanted); at >= 0; at = body.indexOf(wanted, at + wanted.length)) {
        const end = at + wanted.length;
        if (whole && ((at && letter.test(body[at - 1])) || (end < body.length && letter.test(body[end])))) continue;
        hits.push({ line: index, at, end });
      }
    });
    return hits;
  }

  function replaceHits(lines, hits, value) {
    const byLine = new Map();
    for (const hit of hits) (byLine.get(hit.line) || byLine.set(hit.line, []).get(hit.line)).push(hit);
    return lines.map((line, index) => {
      const mine = byLine.get(index);
      if (!mine) return line;
      let body = text(line);
      for (const hit of [...mine].reverse()) body = body.slice(0, hit.at) + value + body.slice(hit.end);
      return retext(line, body);
    }).filter(Boolean);
  }

  // Word positions inside the joined line text.
  function offsets(line) {
    let at = 0;
    return line.words.map(w => { const from = at; at += w.t.length + 1; return [from, from + w.t.length]; });
  }

  const pad = (n, size = 2) => String(n).padStart(size, '0');
  function clock(seconds, tenths = false) {
    const s = Math.max(0, seconds || 0), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    return (h ? h + ':' + pad(m) : m) + ':' + pad(Math.floor(s) % 60) + (tenths ? '.' + Math.floor(s * 10) % 10 : '');
  }
  function stamp(seconds) {
    const ms = Math.max(0, Math.round(seconds * 1000));
    return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
  }

  const DEFAULTS = { maxChars: 42, maxWords: 0, maxLines: 2 };

  function wrap(words, maxChars) {
    const rows = [''];
    for (const w of words) {
      const row = rows.at(-1);
      if (!row) rows[rows.length - 1] = w.t;
      else if (row.length + 1 + w.t.length <= maxChars) rows[rows.length - 1] = row + ' ' + w.t;
      else rows.push(w.t);
    }
    return rows;
  }

  function captions(lines, options = {}) {
    const { maxChars, maxWords, maxLines } = { ...DEFAULTS, ...options };
    const cues = [];
    let current = [], speaker = null;
    const flush = () => {
      if (current.length) cues.push({ start: current[0].s, end: current.at(-1).e, speaker, rows: wrap(current, maxChars), words: current });
      current = [];
    };
    for (const line of lines) {
      flush(); speaker = line.speaker;
      for (const w of line.words) {
        const last = current.at(-1);
        if (last && ((maxWords && current.length >= maxWords) || wrap([...current, w], maxChars).length > maxLines || w.s - last.e > .8)) flush();
        current.push(w);
      }
    }
    flush();
    cues.forEach((cue, i) => {                    // hold a caption briefly, never into the next one
      const next = cues[i + 1]?.start ?? Infinity;
      cue.end = Math.max(cue.start + .05, Math.min(next, Math.max(cue.end + .15, cue.start + .6)));
    });
    return cues;
  }

  const toSrt = (lines, options, speakers) => captions(lines, options).map((cue, i, all) =>
    `${i + 1}\n${stamp(cue.start)} --> ${stamp(cue.end)}\n` +
    (speakers && cue.speaker && cue.speaker !== all[i - 1]?.speaker ? cue.speaker + ': ' : '') + cue.rows.join('\n')).join('\n\n') + '\n';

  const toTxt = (lines, { times = false, speakers = true } = {}) => lines.map((line, i) =>
    (times ? `[${clock(line.start)}] ` : '') + (speakers && line.speaker && line.speaker !== lines[i - 1]?.speaker ? line.speaker + ': ' : '') + text(line)).join('\n') + '\n';

  // Edits saved before version 0.2.7 do not say which times are guesses: a time the engine never gave is one.
  function markGuesses(lines, original) {
    const place = w => [w.s, w.e, keyOf(w.t) || w.t].join('/'), known = new Set(original.flatMap(line => line.words.filter(w => !w.est).map(place)));
    return lines.map(line => ({ ...line, words: line.words.map(w => w.est || known.has(place(w)) ? w : { ...w, est: true }) }));
  }

  const guessed = lines => lines.some(line => line.words.some(w => w.est));

  // Put measured times ([[start, end] or null], one per word) on the words that only had a guess. Other words stay as they are.
  function retimed(lines, times) {
    let k = 0;
    return lines.map(line => {
      let changed = false;
      const words = line.words.map(w => {
        const at = times[k++];
        if (!w.est || !at) return w;
        const { est, ...rest } = w; changed = true;
        return { ...rest, s: at[0], e: at[1] };
      });
      return changed ? withWords(line, words) : line;
    });
  }

  // Times that can be used as they are: every word lasts a moment, none starts before the last one ended.
  // The aligner works in steps of 80 ms, so it gives a quick "the" no length at all; it gets a sliver of its neighbour.
  const SHORT = .06;
  function steady(lines) {
    const all = lines.map(line => ({ ...line, words: line.words.map(w => ({ ...w })) }));
    const words = all.flatMap(line => line.words.map(w => [w, line.speaker]));      // two people may really talk at the same time
    const beside = (i, step) => words[i + step]?.[1] === words[i][1] ? words[i + step]?.[0] : undefined;
    words.forEach(([w], i) => {
      const next = beside(i, 1), last = beside(i, -1);
      if (last && w.s < last.e) w.s = last.e;
      if (w.e < w.s + SHORT) w.e = Math.max(w.s + .02, next ? Math.min(w.s + SHORT, Math.max(next.s, next.e - SHORT)) : w.s + SHORT);
      if (next && w.e > next.s && next.s - w.s >= SHORT) w.e = next.s;
    });
    return all.map(line => line.words.length ? withWords(line, line.words) : line);
  }

  const round = n => Math.round(n * 1000) / 1000;
  const toJson = (lines, info = {}) => JSON.stringify({
    ...info,
    segments: steady(lines).map(line => ({
      start: round(line.start), end: round(line.end), ...(line.speaker ? { speaker: line.speaker } : {}), text: text(line),
      words: line.words.map(w => ({ word: w.t, start: round(w.s), end: round(w.e), ...(w.low ? { uncertain: true } : {}), ...(w.est ? { estimated: true } : {}) }))
    }))
  }, null, 2) + '\n';

  const api = { fromResult, text, retext, settle, settleMissed, missedSpan, spots, find, replaceHits, offsets, clock, stamp, captions, toSrt, toTxt, toJson, markGuesses, guessed, retimed, steady, withWords, newId, DEFAULTS };
  if (typeof module !== 'undefined') module.exports = api; else root.Model = api;
})(this);
