'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, desktopCapturer, session } = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { buildExportArgs } = require('./exporter');

const unpack = (p) => p.replace('app.asar', 'app.asar.unpacked');
const FFMPEG = unpack(require('ffmpeg-static'));
const FFPROBE = unpack(require('ffprobe-static').path);

const IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.tif', '.tiff'];
const AUDIO_EXT = ['.mp3', '.wav', '.aac', '.m4a', '.ogg', '.flac', '.wma', '.opus', '.aiff', '.aif'];

// Transcrição local (whisper.cpp, licença MIT) — baixada sob demanda pelo usuário.
const WHISPER_ZIP = 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.9.2/whisper-bin-x64.zip';
const WHISPER_MODELS = {
  base: { file: 'ggml-base-q5_1.bin', url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base-q5_1.bin', size: 59.7 },
  small: { file: 'ggml-small-q5_1.bin', url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin', size: 190 },
};

// ---------- Modo automático (linha de comando) ----------
// editor --render projeto.vedproj --out video.mp4 [--formato mp4] [--qualidade 20] [--resolucao 1080]
//        [--cortar-silencios] [--legendas karaoke] [--gpu] [--loudnorm]
const argv = process.argv.slice(1);
const headless = argv.includes('--render') ? parseArgs(argv) : null;
function parseArgs(list) {
  const o = {};
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const nx = list[i + 1];
    if (nx !== undefined && !nx.startsWith('--')) { o[key] = nx; i++; } else o[key] = true;
  }
  if (o.render && typeof o.render === 'string') o.render = path.resolve(o.render);
  if (o.out && typeof o.out === 'string') o.out = path.resolve(o.out);
  return o;
}

let win = null;
let dirty = false;
let exportProc = null;
let captureChoice = null;

const ensure = (d) => { fs.mkdirSync(d, { recursive: true }); return d; };
// Os dados continuam na pasta antiga (de antes do nome "Editor Felipe"): modelos de legenda, sons, salvamento automático.
app.setPath('userData', path.join(app.getPath('appData'), 'Editor de Vídeo'));
const cacheDir = () => ensure(path.join(app.getPath('userData'), 'cache'));
const tempDir = () => ensure(path.join(app.getPath('temp'), 'editor-video'));
const whisperDir = () => ensure(path.join(app.getPath('userData'), 'whisper'));
const sfxDir = () => ensure(path.join(app.getPath('userData'), 'sons'));
const autosavePath = () => path.join(app.getPath('userData'), 'autosave.vedproj');

function cacheKey(file, extra = '') {
  let stat = { mtimeMs: 0, size: 0 };
  try { stat = fs.statSync(file); } catch (e) { /* ignore */ }
  return crypto.createHash('md5').update(file + stat.mtimeMs + stat.size + extra).digest('hex');
}

function run(bin, args, { onStdout, onStderr, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true, cwd });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; if (onStdout) onStdout(d.toString()); });
    p.stderr.on('data', (d) => { err += d; if (err.length > 100000) err = err.slice(-50000); if (onStderr) onStderr(d.toString()); });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(err.slice(-2000) || 'código ' + code))));
  });
}

const send = (ch, ...a) => { if (win && !win.isDestroyed()) win.webContents.send(ch, ...a); };

function createWindow() {
  win = new BrowserWindow({
    width: 1500,
    height: 920,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#0f1115',
    title: 'Editor Felipe',
    icon: path.join(__dirname, 'build', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // Necessário para ler vídeos locais no canvas da prévia (app 100% local, sem conteúdo remoto)
      webSecurity: false,
      backgroundThrottling: !headless,
    },
  });
  win.setMenu(null);
  win.loadFile(path.join(__dirname, 'src', 'index.html'), headless ? { query: { headless: '1' } } : undefined);
  // No modo linha de comando, erros da interface aparecem no terminal
  if (headless) win.webContents.on('console-message', (ev, level, message, line, src) => { if (level >= 3 || level === 'error') process.stderr.write(`[interface] ${message} (${path.basename(src || '')}:${line})
`); });
  if (!headless) win.once('ready-to-show', () => { win.maximize(); win.show(); });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('close', (e) => {
    if (!dirty || headless) return;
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

  // Gravação de tela: entrega a tela/janela escolhida no editor (com o som do computador, se pedido)
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    desktopCapturer.getSources({ types: ['screen', 'window'] }).then((sources) => {
      const src = (captureChoice && sources.find((s) => s.id === captureChoice.id)) || sources[0];
      callback(captureChoice && captureChoice.audio ? { video: src, audio: 'loopback' } : { video: src });
    }).catch(() => callback({}));
  });
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => {
  if (exportProc) try { exportProc.kill(); } catch (e) { /* ignore */ }
  app.quit();
});

// ---------- IPC básico ----------
ipcMain.on('set-dirty', (e, v) => { dirty = !!v; });
ipcMain.handle('headless-args', () => headless);
ipcMain.handle('headless-log', (e, msg) => { process.stdout.write(String(msg) + '\n'); return true; });
ipcMain.handle('headless-done', (e, code, msg) => {
  if (msg) (code ? process.stderr : process.stdout).write(String(msg) + '\n');
  setTimeout(() => app.exit(code || 0), 100);
  return true;
});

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

ipcMain.handle('open-file-dialog', async (e, { title, filters, multi, folder } = {}) => {
  const r = await dialog.showOpenDialog(win, {
    title: title || 'Abrir',
    properties: folder ? ['openDirectory'] : multi ? ['openFile', 'multiSelections'] : ['openFile'],
    filters: folder ? undefined : filters,
  });
  return r.canceled ? null : multi ? r.filePaths : r.filePaths[0];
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

// Volume (pico) a cada 1/30 s — usado para cortar silêncios e para abaixar a música na prévia.
// Mesmo critério do auto-editor: pico absoluto de cada pedaço, de 0 a 1.
ipcMain.handle('levels', (e, file) => audioLevels(file));
async function audioLevels(file) {
  const out = path.join(cacheDir(), cacheKey(file, 'levels30') + '.json');
  if (fs.existsSync(out)) return JSON.parse(fs.readFileSync(out, 'utf8'));
  const RATE = 12000;
  const per = RATE / 30;
  const levels = [];
  let idx = 0;
  let peak = 0;
  let carry = null;
  await new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(RATE), '-f', 's16le', 'pipe:1'], { windowsHide: true });
    p.stdout.on('data', (buf) => {
      if (carry) { buf = Buffer.concat([carry, buf]); carry = null; }
      const len = buf.length - (buf.length % 2);
      if (len < buf.length) carry = buf.subarray(len);
      for (let i = 0; i < len; i += 2) {
        const v = Math.abs(buf.readInt16LE(i)) / 32767;
        if (v > peak) peak = v;
        idx++;
        if (idx >= per * (levels.length + 1)) { levels.push(Math.round(peak * 1000) / 1000); peak = 0; }
      }
    });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error('Não foi possível analisar o áudio.'))));
  });
  if (peak > 0) levels.push(Math.round(peak * 1000) / 1000);
  fs.writeFileSync(out, JSON.stringify(levels));
  return levels;
}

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
    filters: [{ name: 'Projeto do Editor Felipe', extensions: ['vedproj'] }],
  });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('save-project-dialog', async (e, defaultName) => {
  const r = await dialog.showSaveDialog(win, {
    title: 'Salvar projeto',
    defaultPath: path.join(app.getPath('documents'), (defaultName || 'Meu projeto') + '.vedproj'),
    filters: [{ name: 'Projeto do Editor Felipe', extensions: ['vedproj'] }],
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

// Salvar dados (texto ou binário) num arquivo escolhido pelo usuário.
ipcMain.handle('save-data-dialog', async (e, { data, base64, defaultName, ext, label, folder }) => {
  const r = await dialog.showSaveDialog(win, {
    title: 'Salvar',
    defaultPath: path.join(app.getPath(folder || 'documents'), (defaultName || 'arquivo') + '.' + ext),
    filters: [{ name: label || ext.toUpperCase(), extensions: [ext] }],
  });
  if (r.canceled) return null;
  await fs.promises.writeFile(r.filePath, base64 ? Buffer.from(data, 'base64') : data);
  return r.filePath;
});

ipcMain.handle('read-file', async (e, file) => fs.promises.readFile(file, 'utf8'));
ipcMain.handle('write-file', async (e, file, text) => { await fs.promises.writeFile(file, text, 'utf8'); return true; });
// Usado só no modo linha de comando (quadros da prévia em PNG)
ipcMain.handle('headless-write-png', async (e, file, base64) => {
  if (!headless || !/.png$/i.test(file)) throw new Error('Não permitido');
  await fs.promises.writeFile(file, Buffer.from(base64, 'base64'));
  return file;
});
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
// ---------- Sobre / atualizações ----------
const REPO = 'FelipeOliveiraF/Editor-Video';
ipcMain.handle('app-info', () => ({
  version: require('./package.json').version, electron: process.versions.electron, chrome: process.versions.chrome,
  os: `${process.platform === 'win32' ? 'Windows' : process.platform} ${require('os').release()} (${process.arch})`,
  dataDir: app.getPath('userData'), repo: REPO, packaged: app.isPackaged,
}));
ipcMain.handle('check-update', () => new Promise((resolve) => {
  const req = https.get(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { 'User-Agent': 'EditorFelipe', Accept: 'application/vnd.github+json' } }, (res) => {
    let body = '';
    res.on('data', (c) => { body += c; });
    res.on('end', () => {
      try {
        const r = JSON.parse(body);
        if (!r.tag_name) return resolve(null);
        const asset = (r.assets || []).find((a) => /Instalador\.exe$/i.test(a.name));
        resolve({ version: r.tag_name.replace(/^v/, ''), date: r.published_at, url: asset ? asset.browser_download_url : r.html_url, page: r.html_url, notes: r.body || '' });
      } catch (e) { resolve(null); }
    });
  });
  req.on('error', () => resolve(null));
  req.setTimeout(10000, () => { req.destroy(); resolve(null); });
}));
ipcMain.handle('open-external', (e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return true; });

// ---------- Pasta de trabalho da exportação ----------
const jobDirs = new Set();
ipcMain.handle('make-job-dir', () => {
  const d = fs.mkdtempSync(path.join(tempDir(), 'exp-'));
  jobDirs.add(d);
  return d;
});
ipcMain.handle('write-job-file', async (e, dir, name, data) => {
  if (!jobDirs.has(dir) || /[\\/]/.test(name)) throw new Error('Caminho inválido');
  await fs.promises.writeFile(path.join(dir, name), typeof data === 'string' ? data : Buffer.from(data));
  return path.join(dir, name);
});
ipcMain.handle('remove-job-dir', (e, dir) => {
  if (jobDirs.has(dir)) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (err) { /* ignore */ } jobDirs.delete(dir); }
  return true;
});

// ---------- Placa de vídeo (exportação acelerada) ----------
let gpuCache = null;
ipcMain.handle('gpu-encoders', async () => {
  if (gpuCache) return gpuCache;
  const found = [];
  for (const enc of ['h264_nvenc', 'h264_qsv', 'h264_amf']) {
    try {
      await run(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:d=0.3', '-c:v', enc, '-f', 'null', '-']);
      found.push(enc);
    } catch (e) { /* sem suporte */ }
  }
  gpuCache = found;
  return found;
});

// ---------- Exportação ----------
ipcMain.handle('start-export', async (e, job) => {
  if (exportProc) throw new Error('Já existe uma exportação em andamento.');
  const dir = job.dir && jobDirs.has(job.dir) ? job.dir : fs.mkdtempSync(path.join(tempDir(), 'exp-'));
  jobDirs.add(dir);
  // LUTs são copiadas para a pasta de trabalho (nomes simples evitam problemas de caminho no FFmpeg)
  const luts = {};
  for (const [id, src] of Object.entries(job.lutPaths || {})) {
    const name = 'lut-' + id + '.cube';
    try { fs.copyFileSync(src, path.join(dir, name)); luts[id] = name; } catch (err) { /* ignora */ }
  }
  const { args, graph, total } = buildExportArgs({ ...job, luts });
  const graphFile = path.join(dir, 'graph.txt');
  fs.writeFileSync(graphFile, graph, 'utf8');
  const fullArgs = args.map((a) => (a === '__GRAPH__' ? graphFile : a));
  fs.writeFileSync(path.join(dir, 'command.txt'), fullArgs.join('\n'), 'utf8');

  return new Promise((resolve) => {
    let log = '';
    const p = spawn(FFMPEG, fullArgs, { windowsHide: true, cwd: dir });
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
          send('export-progress', Math.max(0, Math.min(1, sec / total)));
          if (headless) process.stdout.write(`\rExportando: ${Math.floor((sec / total) * 100)}%   `);
        }
      }
    });
    p.stderr.on('data', (d) => { log += d.toString(); if (log.length > 20000) log = log.slice(-20000); });
    p.on('error', (err) => { exportProc = null; resolve({ ok: false, error: err.message }); });
    p.on('close', (code) => {
      const cancelled = p.cancelled;
      exportProc = null;
      if (!job.keepDir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (err) { /* ignore */ } jobDirs.delete(dir); }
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

// ---------- Downloads (transcrição) ----------
function download(url, dest, onProgress, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 8) return reject(new Error('Redirecionamentos demais'));
    const req = https.get(url, { headers: { 'User-Agent': 'EditorDeVideo' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(download(new URL(res.headers.location, url).toString(), dest, onProgress, redirects + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('Falha no download (HTTP ' + res.statusCode + ')')); }
      const total = parseInt(res.headers['content-length'] || '0', 10);
      let got = 0;
      const tmp = dest + '.part';
      const f = fs.createWriteStream(tmp);
      res.on('data', (c) => { got += c.length; if (onProgress && total) onProgress(got / total, got, total); });
      res.pipe(f);
      f.on('finish', () => f.close(() => { fs.renameSync(tmp, dest); resolve(dest); }));
      f.on('error', reject);
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(60000, () => req.destroy(new Error('Tempo esgotado no download')));
  });
}

const whisperBin = () => path.join(whisperDir(), 'bin', 'Release', 'whisper-cli.exe');
ipcMain.handle('whisper-status', () => ({
  bin: fs.existsSync(whisperBin()),
  models: Object.fromEntries(Object.entries(WHISPER_MODELS).map(([k, m]) => [k, fs.existsSync(path.join(whisperDir(), m.file))])),
  sizes: Object.fromEntries(Object.entries(WHISPER_MODELS).map(([k, m]) => [k, m.size])),
}));

ipcMain.handle('whisper-install', async (e, model) => {
  const mdl = WHISPER_MODELS[model] || WHISPER_MODELS.base;
  if (!fs.existsSync(whisperBin())) {
    const zip = path.join(whisperDir(), 'whisper-bin-x64.zip');
    await download(WHISPER_ZIP, zip, (p) => send('task-progress', { task: 'whisper', p: p * 0.15, msg: 'Baixando o programa de transcrição…' }));
    const binDir = ensure(path.join(whisperDir(), 'bin'));
    const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    await run(tar, ['-xf', zip, '-C', binDir]);
    try { fs.unlinkSync(zip); } catch (err) { /* ignore */ }
    if (!fs.existsSync(whisperBin())) throw new Error('O pacote de transcrição não tem o arquivo esperado.');
  }
  const mpath = path.join(whisperDir(), mdl.file);
  if (!fs.existsSync(mpath)) {
    await download(mdl.url, mpath, (p) => send('task-progress', { task: 'whisper', p: 0.15 + p * 0.85, msg: `Baixando o modelo de voz (${mdl.size} MB)…` }));
  }
  return true;
});

// Transcreve o áudio de um arquivo. Retorna palavras com tempo (segundos do arquivo).
const transcribing = new Map();
ipcMain.handle('transcribe', async (e, file, { lang = 'pt', model = 'base' } = {}) => {
  const mdl = WHISPER_MODELS[model] || WHISPER_MODELS.base;
  const out = path.join(cacheDir(), cacheKey(file, 'tr3-' + lang + '-' + model) + '.json');
  if (fs.existsSync(out)) return JSON.parse(fs.readFileSync(out, 'utf8'));
  const mpath = path.join(whisperDir(), mdl.file);
  if (!fs.existsSync(whisperBin()) || !fs.existsSync(mpath)) throw new Error('A transcrição ainda não foi instalada.');
  // O whisper.cpp não abre caminhos com acento (ex.: "Editor de Vídeo", nomes de usuário):
  // trabalha dentro da pasta dele, passando só nomes relativos sem acento.
  const work = fs.mkdtempSync(path.join(whisperDir(), 'tr-'));
  const rel = path.basename(work);
  try {
    const wav = path.join(work, 'audio.wav');
    send('task-progress', { task: 'transcribe', file, p: 0.02, msg: 'Preparando o áudio…' });
    await run(FFMPEG, ['-y', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]);
    const prefix = path.join(work, 'out');
    const threads = String(Math.max(2, Math.min(8, require('os').cpus().length - 1)));
    const p = spawn(whisperBin(), ['-m', mdl.file, '-f', rel + '/audio.wav', '-l', lang, '-oj', '-of', rel + '/out', '-ml', '1', '-sow', '-pp', '-t', threads], { windowsHide: true, cwd: whisperDir() });
    transcribing.set(file, p);
    let err = '';
    await new Promise((resolve, reject) => {
      p.stderr.on('data', (d) => {
        const s = d.toString();
        err += s;
        if (err.length > 50000) err = err.slice(-20000);
        const m = s.match(/progress\s*=\s*(\d+)%/g);
        if (m) {
          const pct = parseInt(m[m.length - 1].match(/(\d+)/)[1], 10);
          send('task-progress', { task: 'transcribe', file, p: 0.05 + 0.93 * (pct / 100), msg: 'Transcrevendo…' });
        }
      });
      p.stdout.on('data', () => {});
      p.on('error', reject);
      p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(p.cancelled ? 'Cancelado' : 'A transcrição falhou: ' + err.split('\n').slice(-4).join(' ')))));
    });
    const json = JSON.parse(fs.readFileSync(prefix + '.json', 'utf8'));
    const words = [];
    for (const seg of json.transcription || []) {
      const w = String(seg.text || '').trim();
      if (!w || /^\[.*\]$/.test(w) || /^\(.*\)$/.test(w)) continue;
      const s = seg.offsets.from / 1000;
      const en = seg.offsets.to / 1000;
      // pontuação solta vai para a palavra anterior
      if (/^[.,!?;:…]+$/.test(w) && words.length) { words[words.length - 1].w += w; continue; }
      words.push({ w, s: +s.toFixed(3), e: +Math.max(s + 0.05, en).toFixed(3) });
    }
    try { alignWords(words, await audioLevels(file)); } catch (err) { /* mantém os tempos do whisper */ }
    const result = { lang, model, words };
    fs.writeFileSync(out, JSON.stringify(result));
    return result;
  } finally {
    transcribing.delete(file);
    try { fs.rmSync(work, { recursive: true, force: true }); } catch (err) { /* ignore */ }
  }
});
// O whisper às vezes "gruda" as primeiras palavras depois de uma pausa longa num mesmo instante,
// antes de a fala começar. Empurra essas palavras para onde o som realmente começa e as espalha.
function alignWords(words, levels) {
  const RATE = 30;
  const voiced = (t) => (levels[Math.floor(t * RATE)] || 0) >= 0.02;
  const est = (w) => Math.min(0.45, Math.max(0.08, w.w.replace(/[^\p{L}\p{N}]/gu, '').length * 0.055));
  let prev = null;
  let prevMoved = false;
  for (const w of words) {
    const s0 = w.s;
    let s = w.s;
    let near = false;
    for (let t = s; t <= s + 0.1; t += 1 / RATE) if (voiced(t)) { near = true; break; }
    if (!near) for (let t = s; t <= s + 1.2; t += 1 / RATE) if (voiced(t)) { s = t; break; }
    if (prev) {
      const collapsed = prev.e - prev.s < 0.08;
      s = Math.max(s, prev.s + (prevMoved || collapsed ? est(prev) : 0.04));
    }
    w.s = +s.toFixed(3);
    prevMoved = w.s > s0 + 0.02;
    prev = w;
  }
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const nx = words[i + 1];
    let e = Math.max(w.e, w.s + 0.08);
    if (nx && e > nx.s && nx.s > w.s + 0.05) e = nx.s;
    w.e = +e.toFixed(3);
  }
  return words;
}

ipcMain.handle('cancel-transcribe', () => {
  for (const p of transcribing.values()) { p.cancelled = true; try { p.kill(); } catch (e) { /* ignore */ } }
  return true;
});

// ---------- Biblioteca de sons (gerados localmente, livres de direitos) ----------
const SFX = [
  { id: 'whoosh', name: 'Whoosh (passagem)', d: 0.9, f: "anoisesrc=d=0.9:c=pink:a=0.9:r=48000,highpass=f=400,lowpass=f=2600,volume='0.25+3*sin(PI*t/0.9)*sin(PI*t/0.9)':eval=frame,afade=t=in:d=0.3,afade=t=out:st=0.45:d=0.45" },
  { id: 'swoosh', name: 'Swoosh rápido', d: 0.4, f: "anoisesrc=d=0.4:c=white:a=0.6:r=48000,highpass=f=1500,lowpass=f=7000,volume='3*sin(PI*t/0.4)':eval=frame" },
  { id: 'pop', name: 'Pop', d: 0.18, f: "aevalsrc='0.9*sin(2*PI*(1100-4000*t)*t)*exp(-28*t)':d=0.18:s=48000" },
  { id: 'click', name: 'Clique', d: 0.08, f: "aevalsrc='0.9*(random(0)*2-1)*exp(-160*t)+0.5*sin(2*PI*2400*t)*exp(-90*t)':d=0.08:s=48000" },
  { id: 'ding', name: 'Ding', d: 1.6, f: "aevalsrc='0.5*sin(2*PI*1320*t)*exp(-3.5*t)+0.25*sin(2*PI*2640*t)*exp(-5*t)+0.12*sin(2*PI*3960*t)*exp(-7*t)':d=1.6:s=48000" },
  { id: 'notificacao', name: 'Notificação', d: 0.7, f: "aevalsrc='0.45*sin(2*PI*880*t)*exp(-9*t)*lt(t,0.18)+0.45*sin(2*PI*1320*(t-0.15))*exp(-7*(t-0.15))*gte(t,0.15)':d=0.7:s=48000" },
  { id: 'impacto', name: 'Impacto (boom)', d: 1.8, f: "aevalsrc='0.9*sin(2*PI*(45+90*exp(-10*t))*t)*exp(-2.2*t)+0.35*(random(0)*2-1)*exp(-18*t)':d=1.8:s=48000,lowpass=f=1800" },
  { id: 'subida', name: 'Suspense subindo (riser)', d: 3, f: "aevalsrc='0.35*sin(2*PI*(180+260*t*t)*t)*(t/3)+0.15*(random(0)*2-1)*(t/3)*(t/3)':d=3:s=48000,highpass=f=120,afade=t=out:st=2.85:d=0.15" },
  { id: 'erro', name: 'Erro (buzina)', d: 0.5, f: "aevalsrc='0.35*(sgn(sin(2*PI*140*t))+0.5*sgn(sin(2*PI*147*t)))*exp(-2*t)':d=0.5:s=48000,lowpass=f=2500" },
  { id: 'acerto', name: 'Acerto (certo!)', d: 0.8, f: "aevalsrc='0.4*sin(2*PI*1046.5*t)*exp(-8*t)*lt(t,0.12)+0.4*sin(2*PI*1568*(t-0.1))*exp(-5*(t-0.1))*gte(t,0.1)':d=0.8:s=48000" },
  { id: 'tictac', name: 'Tic-tac (relógio)', d: 2, f: "aevalsrc='0.8*(random(0)*2-1)*exp(-300*mod(t,0.5))*if(lt(mod(t,1),0.5),1,0.6)':d=2:s=48000,highpass=f=1800,lowpass=f=5000" },
  { id: 'camera', name: 'Clique de câmera', d: 0.35, f: "aevalsrc='0.9*(random(0)*2-1)*(exp(-120*t)+exp(-120*abs(t-0.12))*gte(t,0.12))':d=0.35:s=48000,highpass=f=1200,lowpass=f=6000" },
];
const MUSIC = [
  { id: 'calmo', name: 'Fundo calmo (60s)', d: 60, chords: [[261.6, 329.6, 392.0], [220.0, 261.6, 329.6], [174.6, 220.0, 261.6], [196.0, 246.9, 293.7]] },
  { id: 'inspirador', name: 'Inspirador (60s)', d: 60, chords: [[196.0, 246.9, 293.7], [220.0, 277.2, 329.6], [246.9, 293.7, 370.0], [220.0, 277.2, 329.6]] },
  { id: 'misterio', name: 'Mistério (60s)', d: 60, chords: [[220.0, 261.6, 329.6], [207.7, 246.9, 311.1], [196.0, 233.1, 293.7], [207.7, 246.9, 311.1]] },
];
function padExpr(chords) {
  // cada acorde dura 4 s, com notas suaves (seno + oitava) e "respiração" de volume
  const sel = (i, body) => `if(eq(mod(floor(t/4),${chords.length}),${i}),${body},0)`;
  const parts = chords.map((ch, i) => sel(i, ch.map((f) => `(sin(2*PI*${f}*t)+0.35*sin(2*PI*${f * 2}*t)+0.15*sin(2*PI*${f / 2}*t))`).join('+')));
  const env = '(0.55+0.45*sin(PI*mod(t,4)/4))';
  return `0.09*${env}*(${parts.join('+')})`;
}
ipcMain.handle('sound-library', async () => {
  const dir = sfxDir();
  const list = [];
  for (const s of SFX) {
    const f = path.join(dir, s.id + '.wav');
    if (!fs.existsSync(f)) {
      try { await run(FFMPEG, ['-y', '-v', 'error', '-f', 'lavfi', '-i', s.f, '-t', String(s.d), '-ac', '2', '-ar', '48000', f]); } catch (e) { continue; }
    }
    list.push({ id: s.id, name: s.name, path: f, kind: 'sfx' });
  }
  for (const m of MUSIC) {
    const f = path.join(dir, 'musica-' + m.id + '.m4a');
    if (!fs.existsSync(f)) {
      try {
        await run(FFMPEG, ['-y', '-v', 'error', '-f', 'lavfi', '-i', `aevalsrc='${padExpr(m.chords)}':d=${m.d}:s=48000`, '-af', 'lowpass=f=3500,aecho=0.8:0.7:120|240:0.3|0.2,afade=t=in:d=2,afade=t=out:st=' + (m.d - 3) + ':d=3', '-ac', '2', '-c:a', 'aac', '-b:a', '160k', f]);
      } catch (e) { continue; }
    }
    list.push({ id: m.id, name: m.name, path: f, kind: 'music' });
  }
  return list;
});

// Lista as músicas de uma pasta do usuário (biblioteca pessoal).
ipcMain.handle('scan-audio-folder', async (e, dir) => {
  const out = [];
  const walk = (d, depth) => {
    let items = [];
    try { items = fs.readdirSync(d, { withFileTypes: true }); } catch (err) { return; }
    for (const it of items) {
      const p = path.join(d, it.name);
      if (it.isDirectory() && depth < 3) walk(p, depth + 1);
      else if (it.isFile() && AUDIO_EXT.includes(path.extname(it.name).toLowerCase())) out.push({ name: it.name, path: p, folder: path.relative(dir, d) || '' });
      if (out.length > 2000) return;
    }
  };
  walk(dir, 0);
  return out;
});

// ---------- Gravação de tela / webcam / narração ----------
ipcMain.handle('capture-sources', async () => {
  const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } });
  return sources.map((s) => ({ id: s.id, name: s.name, thumb: s.thumbnail.toDataURL(), screen: s.id.startsWith('screen') }));
});
ipcMain.handle('set-capture', (e, choice) => { captureChoice = choice; return true; });

// Pasta das gravações (o usuário pode escolher; fica salva em config.json)
const configPath = () => path.join(app.getPath('userData'), 'config.json');
const readConfig = () => { try { return JSON.parse(fs.readFileSync(configPath(), 'utf8')); } catch (e) { return {}; } };
const writeConfig = (c) => fs.writeFileSync(configPath(), JSON.stringify(c, null, 2));
const defaultRecDir = () => path.join(app.getPath('videos'), 'Editor Felipe - Gravações');
function recDir() {
  const custom = readConfig().recDir;
  if (custom) { try { return ensure(custom); } catch (e) { /* pasta inacessível: usa a padrão */ } }
  return ensure(defaultRecDir());
}
ipcMain.handle('rec-dir', () => ({ dir: recDir(), custom: !!readConfig().recDir }));
ipcMain.handle('rec-dir-choose', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Onde salvar as gravações', defaultPath: recDir(), properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  writeConfig(Object.assign(readConfig(), { recDir: r.filePaths[0] }));
  return { dir: recDir(), custom: true };
});
ipcMain.handle('rec-dir-reset', () => {
  const c = readConfig();
  delete c.recDir;
  writeConfig(c);
  return { dir: recDir(), custom: false };
});

const recFiles = new Map();
ipcMain.handle('rec-open', (e, name) => {
  const dir = recDir();
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const file = path.join(dir, `${name} ${stamp}.webm`);
  const id = crypto.randomBytes(6).toString('hex');
  recFiles.set(id, { file, stream: fs.createWriteStream(file + '.part') });
  return id;
});
ipcMain.handle('rec-chunk', (e, id, data) => {
  const r = recFiles.get(id);
  if (r) r.stream.write(Buffer.from(data));
  return true;
});
ipcMain.handle('rec-close', async (e, id) => {
  const r = recFiles.get(id);
  if (!r) return null;
  recFiles.delete(id);
  await new Promise((res) => r.stream.end(res));
  // Reorganiza o arquivo (o gravador do navegador não grava a duração)
  try {
    await run(FFMPEG, ['-y', '-v', 'error', '-i', r.file + '.part', '-c', 'copy', r.file]);
    fs.unlinkSync(r.file + '.part');
  } catch (err) {
    fs.renameSync(r.file + '.part', r.file);
  }
  return r.file;
});
