// Contrast of every text/background pair the app uses, in every theme (WCAG: 4.5 for text, 3 for marks).
const css = require('fs').readFileSync(require('path').join(__dirname, '../themes.css'), 'utf8');
const lum = h => { const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
const pairs = [...['side', 'canvas', 'surface', 'raised'].flatMap(b => [['text', b, 4.5], ['muted', b, 4.5]]), ['accent', 'canvas', 4.5], ['accent', 'raised', 4.5], ['on-accent', 'accent', 4.5], ['text', 'now', 4.5], ['text', 'hit', 4.5], ['doubt', 'canvas', 3], ['doubt', 'surface', 3], ['danger', 'canvas', 4.5], ['canvas', 'text', 4.5]];
let bad = 0;
for (const [, name, body] of css.matchAll(/data-theme="(\w+)"\]\s*{([^}]+)}/g)) {
  const v = Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#\w{6})/g)].map(m => [m[1], m[2]]));
  const all = pairs.map(([a, b, need]) => ({ a, b, need, r: ratio(v[a], v[b]) })), low = all.filter(x => x.r < x.need); bad += low.length;
  console.log(name.padEnd(10), 'lowest text', Math.min(...all.filter(x => x.need > 3).map(x => x.r)).toFixed(2), low.map(x => `LOW ${x.a} on ${x.b} ${x.r.toFixed(2)}`).join('; '));
}
process.exitCode = bad ? 1 : 0;
