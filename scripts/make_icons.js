'use strict';
// Draws every picture that comes from the logo: npx electron scripts/make_icons.js
//   assets/app-icon.ico(.base64): the small logo up to 64 px, the detailed one above that
//   docs/images/banner.png and docs/images/social-preview.png (1280x640, for GitHub's settings page)
const { app, BrowserWindow } = require('electron'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(root, f)), uri = (f, type) => `data:${type};base64,${read(f).toString('base64')}`;
const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256], TAGLINE = 'Fast, accurate transcription on your own PC';

// Windows wants pictures up to 128 px as plain bitmaps, bottom row first, with an (unused) mask.
function bitmap({ size, data }) {
  const head = Buffer.alloc(40), pixels = Buffer.alloc(size * size * 4), mask = Buffer.alloc(Math.ceil(size / 32) * 4 * size);
  head.writeUInt32LE(40, 0); head.writeInt32LE(size, 4); head.writeInt32LE(size * 2, 8); head.writeUInt16LE(1, 12); head.writeUInt16LE(32, 14); head.writeUInt32LE(pixels.length + mask.length, 20);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const from = (y * size + x) * 4, to = ((size - 1 - y) * size + x) * 4;
    pixels[to] = data[from + 2]; pixels[to + 1] = data[from + 1]; pixels[to + 2] = data[from]; pixels[to + 3] = data[from + 3];
  }
  return Buffer.concat([head, pixels, mask]);
}
app.disableHardwareAcceleration(); app.commandLine.appendSwitch('force-device-scale-factor', '1'); app.commandLine.appendSwitch('force-color-profile', 'srgb');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: false } }); await win.loadURL('about:blank');
  const js = code => win.webContents.executeJavaScript(`(async()=>{${code}})()`);
  const [small, big] = [uri('assets/app-icon-small.svg', 'image/svg+xml'), uri('assets/app-icon.svg', 'image/svg+xml')];
  const drawn = await js(`const out=[]; for (const size of ${JSON.stringify(SIZES)}) { const img=new Image(size,size); img.src=size<=64?${JSON.stringify(small)}:${JSON.stringify(big)}; await img.decode();
    const c=document.createElement('canvas'); c.width=c.height=size; const g=c.getContext('2d'); g.drawImage(img,0,0,size,size); out.push({size,data:[...g.getImageData(0,0,size,size).data],png:c.toDataURL('image/png').split(',')[1]}); } return out;`);
  const images = drawn.map(d => d.size < 256 ? bitmap(d) : Buffer.from(d.png, 'base64')), head = Buffer.alloc(6 + 16 * images.length); let at = head.length;
  head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
  images.forEach((b, i) => { const p = 6 + 16 * i, s = SIZES[i] % 256; head[p] = s; head[p + 1] = s; head.writeUInt16LE(1, p + 4); head.writeUInt16LE(32, p + 6); head.writeUInt32LE(b.length, p + 8); head.writeUInt32LE(at, p + 12); at += b.length; });
  const ico = Buffer.concat([head, ...images]); fs.writeFileSync(path.join(root, 'assets/app-icon.ico'), ico);
  fs.writeFileSync(path.join(root, 'assets/app-icon.ico.base64'), ico.toString('base64').replace(/(.{76})/g, '$1\n') + '\n');

  const fonts = fs.readdirSync(path.join(root, 'assets/fonts')).filter(f => /instrument/i.test(f) && /\.woff2$/.test(f));
  const card = async (file, w, h, logo, name, line, gap) => {
    const png = await js(`for (const f of ${JSON.stringify(fonts.map(f => uri('assets/fonts/' + f, 'font/woff2')))}) { const face=new FontFace('Brand','url('+f+')',{weight:'400 700'}); await face.load(); document.fonts.add(face); }
      const img=new Image(${logo},${logo}); img.src=${JSON.stringify(big)}; await img.decode(); const c=document.createElement('canvas'); c.width=${w}; c.height=${h}; const g=c.getContext('2d');
      g.fillStyle='#0e0c12'; g.fillRect(0,0,${w},${h}); const font='Brand, "Segoe UI", sans-serif'; g.textBaseline='alphabetic';
      g.font='700 ${name}px '+font; const a=g.measureText('Foxribe').width; g.font='500 ${line}px '+font; const b=g.measureText(${JSON.stringify(TAGLINE)}).width;
      const all=${logo}+${gap}+Math.max(a,b), x=Math.round((${w}-all)/2), y=${h}/2; g.drawImage(img,x,Math.round(y-${logo}/2),${logo},${logo}); const tx=x+${logo}+${gap};
      g.font='700 ${name}px '+font; g.fillStyle='#fff1dc'; g.fillText('Foxribe',tx-${name}*.05,y+${name}*.1); g.font='500 ${line}px '+font; g.fillStyle='#c9bfae'; g.fillText(${JSON.stringify(TAGLINE)},tx,y+${name}*.1+${line}*1.9);
      if (x<${w}*.05) throw new Error('Too wide'); return c.toDataURL('image/png').split(',')[1];`);
    fs.writeFileSync(path.join(root, 'docs/images', file), Buffer.from(png, 'base64'));
  };
  await card('banner.png', 1600, 480, 300, 150, 44, 64); await card('social-preview.png', 1280, 640, 260, 128, 38, 52);
  console.log('Icon', ico.length, 'bytes; banner and social preview written.'); app.quit();
}).catch(error => { console.error(error); app.exit(1); });
