'use strict';
// Draws assets/app-icon.icns from the logo: npx electron scripts/make_icon_mac.js
// macOS icons keep some room around the shape; the small sizes use the simple logo, as on Windows.
const { app, BrowserWindow } = require('electron'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), uri = f => 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(root, f)).toString('base64');
const SIZES = [['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic13', 256], ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024]];
app.disableHardwareAcceleration(); app.commandLine.appendSwitch('force-device-scale-factor', '1'); app.commandLine.appendSwitch('force-color-profile', 'srgb');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false }); await win.loadURL('about:blank');
  const drawn = await win.webContents.executeJavaScript(`(async()=>{ const out=[]; for (const [, size] of ${JSON.stringify(SIZES)}) { const inner=Math.round(size*824/1024/2)*2, at=(size-inner)/2, img=new Image(inner,inner);
    img.src=size<=64?${JSON.stringify(uri('assets/app-icon-small.svg'))}:${JSON.stringify(uri('assets/app-icon.svg'))}; await img.decode();
    const c=document.createElement('canvas'); c.width=c.height=size; c.getContext('2d').drawImage(img,at,at,inner,inner); out.push(c.toDataURL('image/png').split(',')[1]); } return out; })()`);
  const parts = drawn.map((png, i) => { const data = Buffer.from(png, 'base64'), head = Buffer.alloc(8); head.write(SIZES[i][0], 'ascii'); head.writeUInt32BE(data.length + 8, 4); return Buffer.concat([head, data]); });
  const head = Buffer.alloc(8), body = Buffer.concat(parts); head.write('icns', 'ascii'); head.writeUInt32BE(body.length + 8, 4);
  fs.writeFileSync(path.join(root, 'assets/app-icon.icns'), Buffer.concat([head, body])); console.log('Mac icon', body.length + 8, 'bytes'); app.quit();
}).catch(error => { console.error(error); app.exit(1); });
