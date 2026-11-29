'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { buildExportArgs } = require('./exporter');

const unpack = (p) => p.replace('app.asar', 'app.asar.unpacked');
const FFMPEG = unpack(require('ffmpeg-static'));
const FFPROBE = unpack(require('ffprobe-static').path);

const IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.tif', '.tiff'];
const AUDIO_EXT = ['.mp3', '.wav', '.aac', '.m4a', '.ogg', '.flac', '.wma', '.opus', '.aiff', '.aif'];

let win = null;
let dirty = false;
let exportProc = null;

const cacheDir = () => {
  const d = path.join(app.getPath('userData'), 'cache');
  fs.mkdirSync(d, { recursive: true });
  return d;
};
const tempDir = () => {
  const d = path.join(app.getPath('temp'), 'editor-video');
  fs.mkdirSync(d, { recursive: true });
  return d;
};
const autosavePath = () => path.join(app.getPath('userData'), 'autosave.vedproj');

function cacheKey(file, extra = '') {
  let stat = { mtimeMs: 0, size: 0 };
  try { stat = fs.statSync(file); } catch (e) { /* ignore */ }
  return crypto.createHash('md5').update(file + stat.mtimeMs + stat.size + extra).digest('hex');
}

function run(bin, args, { onStdout, onStderr } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; if (onStdout) onStdout(d.toString()); });
    p.stderr.on('data', (d) => { err += d; if (onStderr) onStderr(d.toString()); });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(err.slice(-2000) || 'código ' + code))));
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1500,
    height: 920,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#0f1115',
    title: 'Editor de Vídeo',
    icon: path.join(__dirname, 'build', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // Necessário para ler vídeos locais no canvas da prévia (app 100% local, sem conteúdo remoto)
      webSecurity: false,
    },
  });
  win.setMenu(null);
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('close', (e) => {
    if (!dirty) return;
    const r = dialog.showMessageBoxSync(win, {
      type: 'question',
      buttons: ['Sair sem salvar', 'Cancelar'],
      defaultId: 1,
      cancelId: 1,
      title: 'Alterações não salvas',
      message: 'Seu projeto tem alterações não salvas. Deseja sair mesmo assim?',
      detail: 'Uma cópia de recuperação automática fica guardada e será oferecida na próxima vez.',
    });
    if (r === 1) e.preventDefault();
  });
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => {
  if (exportProc) try { exportProc.kill(); } catch (e) { /* ignore */ }
  app.quit();
});

// ---------- IPC ----------
ipcMain.on('set-dirty', (e, v) => { dirty = !!v; });

ipcMain.handle('open-media-dialog', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Importar mídia',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Mídia', extensions: ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v', 'wmv', 'flv', '3gp', 'mts', 'ts', ...IMAGE_EXT.map((x) => x.slice(1)), ...AUDIO_EXT.map((x) => x.slice(1))] },
      { name: 'Todos os arquivos', extensions: ['*'] },
    ],
  });
  return r.canceled ? [] : r.filePaths;
});

ipcMain.handle('probe', async (e, file) => {
  const ext = path.extname(file).toLowerCase();
  const name = path.basename(file);
  let info = {};
  try {
    const out = await run(FFPROBE, ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', file]);
    info = JSON.parse(out);
  } catch (err) {
    if (!IMAGE_EXT.includes(ext)) throw new Error('Não foi possível ler o arquivo "' + name + '".');
  }
  const streams = info.streams || [];
  const v = streams.find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
  const a = streams.find((s) => s.codec_type === 'audio');
  let type = 'video';
  if (IMAGE_EXT.includes(ext) || (v && ['png', 'mjpeg', 'bmp', 'webp', 'tiff'].includes(v.codec_name) && !a && !(parseFloat(info.format && info.format.duration) > 0.5))) type = 'image';
  else if (!v) type = 'audio';
  if (type === 'video' && !v) type = 'audio';
  if (type === 'audio' && !a) throw new Error('O arquivo "' + name + '" não tem vídeo nem áudio.');

  let width = v ? v.width : 0;
  let height = v ? v.height : 0;
  const rot = v && ((v.tags && parseInt(v.tags.rotate, 10)) || ((v.side_data_list || []).find((s) => s.rotation !== undefined) || {}).rotation || 0);
  if (rot && Math.abs(rot) % 180 === 90) [width, height] = [height, width];
  let fps = 30;
  if (v && v.avg_frame_rate && v.avg_frame_rate.includes('/')) {
    const [n, d] = v.avg_frame_rate.split('/').map(Number);
    if (d) fps = n / d;
  }
  const duration = parseFloat((info.format && info.format.duration) || (v && v.duration) || (a && a.duration) || 0);
  return {
    path: file,
    name,
    type,
    duration: type === 'image' ? 0 : duration,
    width,
    height,
    fps,
    hasAudio: !!a && type !== 'image',
    hasVideo: !!v,
    size: info.format ? parseInt(info.format.size, 10) : 0,
  };
});

ipcMain.handle('thumbnail', async (e, file, duration) => {
  const out = path.join(cacheDir(), cacheKey(file, 'thumb') + '.jpg');
  if (fs.existsSync(out)) return out;
  const t = Math.min(1, (duration || 0) / 3);
  try {
    await run(FFMPEG, ['-y', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'scale=320:-2', '-q:v', '4', out]);
  } catch (err) {
    await run(FFMPEG, ['-y', '-i', file, '-frames:v', '1', '-vf', 'scale=320:-2', '-q:v', '4', out]);
  }
  return out;
});

ipcMain.handle('waveform', async (e, file) => {
  const out = path.join(cacheDir(), cacheKey(file, 'wave2') + '.png');
  if (fs.existsSync(out)) return out;
  await run(FFMPEG, ['-y', '-i', file, '-filter_complex', 'aformat=channel_layouts=mono,showwavespic=s=1600x120:colors=0x7dd3fc:scale=sqrt', '-frames:v', '1', out]);
  return out;
});

ipcMain.handle('make-proxy', async (e, file, type) => {
  const isAudio = type === 'audio';
  const out = path.join(cacheDir(), cacheKey(file, 'proxy') + (isAudio ? '.m4a' : '.mp4'));
  if (fs.existsSync(out)) return out;
  const tmp = out + '.part' + (isAudio ? '.m4a' : '.mp4');
  const args = isAudio
    ? ['-y', '-i', file, '-vn', '-c:a', 'aac', '-b:a', '192k', tmp]
    : ['-y', '-i', file, '-vf', "scale='min(1280,iw)':-2", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-g', '15', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', tmp];
  await run(FFMPEG, args);
  fs.renameSync(tmp, out);
  return out;
});

ipcMain.handle('open-project-dialog', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Abrir projeto',
    properties: ['openFile'],
    filters: [{ name: 'Projeto do Editor de Vídeo', extensions: ['vedproj'] }],
  });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('save-project-dialog', async (e, defaultName) => {
  const r = await dialog.showSaveDialog(win, {
    title: 'Salvar projeto',
    defaultPath: path.join(app.getPath('documents'), (defaultName || 'Meu projeto') + '.vedproj'),
    filters: [{ name: 'Projeto do Editor de Vídeo', extensions: ['vedproj'] }],
  });
  return r.canceled ? null : r.filePath;
});

ipcMain.handle('export-dialog', async (e, defaultName, ext, label) => {
  const r = await dialog.showSaveDialog(win, {
    title: 'Exportar',
    defaultPath: path.join(app.getPath('videos'), (defaultName || 'Meu video') + '.' + ext),
    filters: [{ name: label || ext.toUpperCase(), extensions: [ext] }],
  });
  return r.canceled ? null : r.filePath;
});

ipcMain.handle('read-file', async (e, file) => fs.promises.readFile(file, 'utf8'));
ipcMain.handle('write-file', async (e, file, text) => { await fs.promises.writeFile(file, text, 'utf8'); return true; });
ipcMain.handle('file-exists', async (e, file) => fs.existsSync(file));

ipcMain.handle('autosave-write', async (e, text) => { await fs.promises.writeFile(autosavePath(), text, 'utf8'); return true; });
ipcMain.handle('autosave-read', async () => {
  try { return await fs.promises.readFile(autosavePath(), 'utf8'); } catch (err) { return null; }
});
ipcMain.handle('autosave-clear', async () => { try { fs.unlinkSync(autosavePath()); } catch (err) { /* ignore */ } return true; });

ipcMain.handle('save-png', async (e, dataUrl, defaultName) => {
  const r = await dialog.showSaveDialog(win, {
    title: 'Salvar quadro como imagem',
    defaultPath: path.join(app.getPath('pictures'), (defaultName || 'quadro') + '.png'),
    filters: [{ name: 'Imagem PNG', extensions: ['png'] }],
  });
  if (r.canceled) return null;
  await fs.promises.writeFile(r.filePath, Buffer.from(dataUrl.split(',')[1], 'base64'));
  return r.filePath;
});

ipcMain.handle('show-in-folder', (e, file) => { shell.showItemInFolder(file); return true; });
ipcMain.handle('open-path', (e, file) => shell.openPath(file));

ipcMain.handle('start-export', async (e, job) => {
  if (exportProc) throw new Error('Já existe uma exportação em andamento.');
  const dir = fs.mkdtempSync(path.join(tempDir(), 'exp-'));
  const textFiles = {};
  for (const [id, b64] of Object.entries(job.textImages || {})) {
    const f = path.join(dir, 'text-' + id + '.png');
    fs.writeFileSync(f, Buffer.from(b64, 'base64'));
    textFiles[id] = f;
  }
  const { args, graph, total } = buildExportArgs({ ...job, textFiles });
  const graphFile = path.join(dir, 'graph.txt');
  fs.writeFileSync(graphFile, graph, 'utf8');
  const fullArgs = args.map((a) => (a === '__GRAPH__' ? graphFile : a));
  fs.writeFileSync(path.join(dir, 'command.txt'), fullArgs.join('\n'), 'utf8');

  return new Promise((resolve) => {
    let log = '';
    const p = spawn(FFMPEG, fullArgs, { windowsHide: true });
    exportProc = p;
    let buf = '';
    p.stdout.on('data', (d) => {
      buf += d.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop();
      for (const l of lines) {
        const m = l.match(/^out_time_(?:us|ms)=(\d+)/);
        if (m && total > 0) {
          const sec = parseInt(m[1], 10) / 1e6;
          win.webContents.send('export-progress', Math.max(0, Math.min(1, sec / total)));
        }
      }
    });
    p.stderr.on('data', (d) => { log += d.toString(); if (log.length > 20000) log = log.slice(-20000); });
    p.on('error', (err) => { exportProc = null; resolve({ ok: false, error: err.message }); });
    p.on('close', (code) => {
      const cancelled = p.cancelled;
      exportProc = null;
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (err) { /* ignore */ }
      if (cancelled) {
        try { fs.unlinkSync(job.outPath); } catch (err) { /* ignore */ }
        resolve({ ok: false, cancelled: true });
      } else if (code === 0) resolve({ ok: true, path: job.outPath });
      else resolve({ ok: false, error: log.split('\n').filter((l) => l.trim()).slice(-12).join('\n') });
    });
  });
});

ipcMain.handle('cancel-export', () => {
  if (exportProc) {
    exportProc.cancelled = true;
    try { exportProc.stdin.write('q'); } catch (e) { /* ignore */ }
    setTimeout(() => { if (exportProc) try { exportProc.kill(); } catch (e) { /* ignore */ } }, 1500);
  }
  return true;
});
