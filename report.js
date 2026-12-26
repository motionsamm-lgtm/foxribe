'use strict';
// "Report a bug": what the app adds to a report, and how the report looks. No Electron in here, so it can be tested by itself.
// Error lines are never passed on as they are: they can hold a path, a file name or a spoken word. Only three things get through:
// sentences this app wrote itself (KNOWN), kinds of errors and numbers with a fixed form, and places in our own code.
const fs = require('fs'), path = require('path');
const REPO = 'motionsamm-lgtm/foxribe', PLACE = `https://github.com/${REPO}`;
const PARTS = ['Installing or updating', 'Downloading the models', 'Transcribing', 'Reading and editing', 'Folders and search', 'Playback', 'Export', 'Trim for Premiere', 'Claude', 'Something else'];
const TITLES = { what: 'What went wrong?', steps: 'What did you do just before?', part: 'Where in Foxribe?', details: 'Added by Foxribe' };
const LONGEST = 1500, URL_MAX = 7600;

const KNOWN = ['CUDA out of memory', 'out of memory', 'CUDA failed with error', 'CUDA driver version is insufficient', 'cublas64_12.dll', 'cudnn', 'No space left on device', 'There is not enough space on the disk', 'Permission denied', 'Access is denied', 'being used by another process', 'getaddrinfo failed', 'timed out', 'Connection reset', 'Max retries exceeded', 'certificate verify failed', 'Metal', 'No CUDA GPUs are available', 'Invalid data found when processing input', 'Transcription failed.', 'Second model skipped', 'Playback file failed', 'could not time the words', 'All connection attempts failed',
  'A downloaded file is damaged', 'The download finished but some files are missing', 'The connection closed early', 'Another download is already running', 'does not allow writing to', 'did not allow writing to', 'Not enough space on', 'is full. Free up some space', 'This file has no audio track', 'The file was moved or deleted', 'does not allow opening this file', 'This recording is too long for the memory of this', 'This file could not be read. It may be damaged or still copying', 'This file has no sound in it', 'The local speaker worker failed', 'No reliable speaker labels were found', 'Invalid speaker model archive', 'Empty speaker model download', 'Speaker model download is unexpectedly large', 'Speaker model configuration could not be loaded',
  'A recording is already being transcribed', 'Invalid transcription request', 'This recording is no longer there', 'The engine did not return a valid transcript', 'There is no transcript with this id', 'Invalid names list', 'Invalid settings', 'Invalid edits', 'Invalid version', 'Invalid request', 'The copy is not complete', 'There are already other files in', 'GitHub answered', 'It is not the same file', 'The original recording is not at', 'These cuts would leave nothing', 'This trim is no longer there', 'Claude Code was not found on', 'Claude Code did not keep the change', 'Claude did not keep the change', 'The Claude desktop app was not found on', 'Foxribe is not reachable', 'sha512 checksum mismatch', 'The folders could not be read', 'net::ERR_'];
const PY = ['audio', 'decide', 'download', 'gpu', 'mac', 'merge', 'packs', 'preview', 'qwen_asr_local', 'qwen_mlx', 'speakers', 'timing', 'transcribe', 'trim', 'whisper_asr', 'whisper_mlx', 'worker'].map(n => n + '.py');
const KINDS = new Set(['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'AssertionError', 'RuntimeError', 'ValueError', 'KeyError', 'IndexError', 'AttributeError', 'OSError', 'PermissionError', 'FileNotFoundError', 'FileExistsError', 'MemoryError', 'ImportError', 'ModuleNotFoundError', 'UnicodeDecodeError', 'UnicodeEncodeError', 'TimeoutError', 'ConnectionError', 'ConnectionResetError', 'BrokenPipeError', 'InvalidDataError', 'DownloadError', 'SetupError', 'Offline', 'NotImplementedError', 'ZeroDivisionError', 'JSONDecodeError', 'DOMException', 'NotAllowedError', 'NotSupportedError', 'AbortError', 'InvalidStateError']);
const CODES = /\b(?:E(?:NOENT|ACCES|PERM|BUSY|EXIST|NOSPC|MFILE|PIPE|CONNRESET|CONNREFUSED|TIMEDOUT|NOTFOUND|AI_AGAIN|ISDIR|NOTDIR|XDEV|INVAL|IO|ROFS|NAMETOOLONG)|(?:Errno|WinError) \d{1,5}|HTTP [1-5]\d\d|0x[0-9a-fA-F]{8}|net::ERR_[A-Z_]{3,40})\b/g;
const ours = root => new Set([...PY, ...['.', 'ui', 'claude', 'mac'].flatMap(d => { try { return fs.readdirSync(path.join(root, d)).filter(f => /^[\w-]+\.js$/.test(f)); } catch { return []; } })]);

// One safe line from any error text, or '' when nothing of it may be passed on.
function safe(text, files) {
  text = String(text ?? '').slice(-6000); const found = [];
  for (const s of KNOWN) if (text.toLowerCase().includes(s.toLowerCase()) && !found.some(f => f.toLowerCase().includes(s.toLowerCase()))) found.push(s);
  const kinds = [...new Set(text.match(/\b[A-Z]\w+\b/g) || [])].filter(k => KINDS.has(k) && k !== 'Error').slice(0, 3), codes = [...new Set(text.match(CODES) || [])].slice(0, 4), places = [];
  for (const m of text.matchAll(/([\w-]{1,40}\.(?:js|py))(?::(\d{1,5})|", line (\d{1,5}))/g)) if (files.has(m[1])) places.push(`${m[1]}:${m[2] || m[3]}`);
  return [found.slice(0, 3).join('; '), kinds.join(', '), codes.join(', '), places.length ? 'at ' + [...new Set(places)].slice(0, 4).join(', ') : ''].filter(Boolean).join(' | ').slice(0, 300);
}

// The last errors, already reduced to safe lines before they are kept.
class Recent {
  constructor({ file, root, now = () => Date.now() }) { Object.assign(this, { file, files: ours(root), now }); try { this.lines = JSON.parse(fs.readFileSync(file, 'utf8')).filter(x => x && typeof x.line === 'string' && Number.isFinite(x.at)).slice(-10); } catch { this.lines = []; } }
  note(where, error, more = '') {
    try {
      const text = error?.stack ? `${error.trace || ''}\n${error.message}\n${error.stack}\n${error.code || ''}` : String(error ?? ''), line = `${where}: ${safe(text, this.files) || 'an error without a known message'}${more ? ' (' + more + ')' : ''}`, last = this.lines.at(-1);
      if (last?.line === line) { last.times = (last.times || 1) + 1; last.at = this.now(); } else this.lines = [...this.lines, { at: this.now(), line }].slice(-10);
      if (this.file) fs.writeFileSync(this.file, JSON.stringify(this.lines));
    } catch {}                    // keeping an error must never make a new one
  }
  // Only the last two days: an older error is hardly about this.
  list() { const from = this.now() - 1728e5; return this.lines.filter(x => x.at > from).slice(-5).map(x => `${new Date(x.at).toISOString().slice(0, 16).replace('T', ' ')} ${x.line}${x.times > 1 ? `, ${x.times} times` : ''}`); }
}

// What the person typed: paths, addresses, names of recordings and names from the names lists come out, in case they slipped in.
const quote = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function tidy(text, { recordings = [], names = [] } = {}) {
  let t = String(text ?? '').normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, ' ');
  const file = '[^\\\\/\\n"\'<>|:*?]*\\.\\w{2,5}\\b|[^\\\\/\\s"\'<>|:*?]*', folders = '(?:[^\\\\/\\n"\'<>|:*?]+[\\\\/])*';
  t = t.replace(new RegExp(`(?:\\b[A-Za-z]:[\\\\/]|\\\\\\\\)${folders}(?:${file})`, 'g'), '[path]').replace(new RegExp(`(?<![\\w:/])(?:~|/(?:Users|home|Volumes|private|tmp|var|Applications|Library))/${folders}(?:${file})`, 'g'), '[path]');
  for (const name of [...new Set(recordings.flatMap(n => [n, n.replace(/\.[^.]+$/, '')]))].filter(n => n.length > 3).sort((a, b) => b.length - a.length)) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${quote(name)}(?![\\p{L}\\p{N}])`, 'giu'), '[recording]');
  t = t.replace(/[^\s"'<>|:*?\\/]+\.(?:mp4|mov|mkv|avi|webm|mxf|mts|m4v|mp3|wav|m4a|aac|flac|ogg|opus|wma|aif|aiff|srt|txt|xml|prproj)\b/gi, '[file]').replace(/[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}/gi, '[address]');
  for (const name of [...new Set(names)].filter(n => n.length > 2 && !/^(?:foxribe|whale|claude|premiere|windows|mac|github)$/i.test(n)).sort((a, b) => b.length - a.length)) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${quote(name)}(?![\\p{L}\\p{N}])`, 'giu'), '[name]');
  return t.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}

// The report exactly as it will be posted, and the address of the filled-in form. Titles and order are those of .github/ISSUE_TEMPLATE/bug.yml.
function make({ what, steps, part, details, secrets }) {
  const w = tidy(what, secrets), s = tidy(steps, secrets), p = PARTS.includes(part) ? part : 'Something else', fields = { what: w, steps: s, part: p, details };
  const title = `Bug: ${w.split('\n')[0].slice(0, 70) || p}`, text = Object.entries(fields).map(([k, v]) => `### ${TITLES[k]}\n\n${v}`).join('\n\n');
  const url = `${PLACE}/issues/new?${new URLSearchParams({ template: 'bug.yml', title, ...fields })}`;
  const problem = !w ? 'Write what went wrong.' : !s ? 'Write what you did just before, so it can be repeated.' : w.length > LONGEST || s.length > LONGEST ? `Please keep each part under ${LONGEST} characters.` : url.length > URL_MAX ? `This is too long for GitHub's form. Please make it about ${Math.ceil((url.length - URL_MAX) / (url.length / (w.length + s.length + 400)) / 10) * 10} characters shorter.` : '';
  return { title, text, url, problem };
}
const details = ({ version, system, card, mode, errors }) => [`Foxribe: ${version}`, `System: ${system}`, `Graphics: ${card}`, `Mode: ${mode}`, ...(errors.length ? ['Last errors:', ...errors.map(e => '- ' + e)] : ['Last errors: none'])].join('\n');
// "ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 (0x00002484) Direct3D11 vs_5_0 ps_5_0, D3D11)" -> "NVIDIA GeForce RTX 3070"
const cardName = renderer => (/^ANGLE \([^,]+, (?:ANGLE Metal Renderer: )?(.+?)(?: \(0x|, | Direct3D| OpenGL|\)$)/.exec(String(renderer || ''))?.[1] || String(renderer || '')).replace(/[^\w .()+/-]/g, '').slice(0, 80) || 'not known';
module.exports = { Recent, PARTS, TITLES, PLACE, LONGEST, safe, tidy, make, details, cardName, ours };
