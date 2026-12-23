const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = channel => value => ipcRenderer.invoke(channel, value);
const listen = channel => callback => { ipcRenderer.on(channel, (_, data) => callback(data)); };

contextBridge.exposeInMainWorld('transcriber', {
  pickAudio: call('pick-audio'),
  pathForFile: file => webUtils.getPathForFile(file),
  transcribe: call('transcribe'),
  cancelJob: call('cancel-job'),
  onJobEvent: listen('job-event'),
  onCloseBlocked: listen('close-blocked'),
  listTranscripts: call('list-transcripts'),
  readTranscript: call('read-transcript'),
  linkRecording: call('link-recording'),
  saveEdits: call('save-edits'),
  restoreOriginal: call('restore-original'),
  getNames: call('get-names'),
  saveNames: call('save-names'),
  exportFiles: call('export-files'),
  setWindowTheme: call('set-window-theme'),
  setup: call('setup'),
  onSetup: listen('setup-status'),
  checkForUpdates: call('check-for-updates'),
  onAppUpdate: listen('app-update-status')
});
