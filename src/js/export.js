'use strict';
// Janela de exportação: opções, preparo (textos/legendas viram imagens), fila e progresso.
(function () {
  const G = window.Geometry;
  const h = UI.h;
  const I = UI.icon;
  const even = (v) => Math.max(2, Math.round(v / 2) * 2);
  const X = (App.exporter = {});

  const FORMATS = [
    { id: 'mp4', ext: 'mp4', name: 'MP4', desc: 'Recomendado. Funciona em qualquer lugar (YouTube, WhatsApp, Instagram).' },
    { id: 'mov', ext: 'mov', name: 'MOV', desc: 'Bom para editar depois em outros programas ou usar no Mac.' },
    { id: 'webm', ext: 'webm', name: 'WebM', desc: 'Formato para sites. Arquivo menor, exporta mais devagar.' },
    { id: 'gif', ext: 'gif', name: 'GIF', desc: 'Animação sem som, até 640 px de largura. Ideal para trechos curtos.' },
    { id: 'mp3', ext: 'mp3', name: 'MP3', desc: 'Só o áudio do projeto (podcast, música).' },
    { id: 'wav', ext: 'wav', name: 'WAV', desc: 'Só o áudio, sem perda de qualidade.' },
  ];
  const AUDIO_ONLY = new Set(['mp3', 'wav']);
  const QUALITY = [
    { crf: 17, name: 'Máxima', desc: 'arquivo grande' },
    { crf: 20, name: 'Alta', desc: 'recomendado' },
    { crf: 23, name: 'Boa', desc: 'equilibrado' },
    { crf: 28, name: 'Leve', desc: 'arquivo pequeno' },
  ];
  const RES = [480, 720, 1080, 1440, 2160];
  const resName = { 480: '480p', 720: '720p HD', 1080: '1080p Full HD', 1440: '1440p 2K', 2160: '2160p 4K' };

  let opts = Object.assign({ format: 'mp4', crf: 20, res: 1080, gpu: false, loudnorm: true, onlyRange: false }, JSON.parse(localStorage.getItem('export-opts') || '{}'));

  function outSize(short, proj = App.project) {
    const s = proj.settings;
    if (s.width >= s.height) return { W: even((short * s.width) / s.height), H: short };
    return { W: short, H: even((short * s.height) / s.width) };
  }

  let gpuList = null;
  const gpuName = { h264_nvenc: 'NVIDIA', h264_qsv: 'Intel', h264_amf: 'AMD' };

  App.openExport = async () => {
    if (App.playing) App.play(false);
    const dur = App.duration();
    if (!App.project.clips.length || dur <= 0) return UI.toast('Adicione algo à linha do tempo antes de exportar.', 'warn');
    const missing = App.project.media.filter((m) => App.mc(m).missing && App.project.clips.some((c) => c.mediaId === m.id));
    if (missing.length && !(await UI.confirm('Arquivos não encontrados', `${missing.length} arquivo(s) usados no projeto não foram encontrados e ficarão de fora: ${missing.map((m) => m.name).join(', ')}.`, 'Exportar mesmo assim'))) return;
    if (gpuList === null) gpuList = await window.api.gpuEncoders().catch(() => []);
    const rg = App.project.range;
    if (!rg) opts.onlyRange = false;

    const body = h('div', { class: 'export-form' });
    const fmtRow = h('div', { class: 'fmt-grid' });
    const desc = h('p', { class: 'hint' });
    const resSel = h('select', { class: 'select' });
    const qRow = h('div', { class: 'seg' });
    const summary = h('div', { class: 'export-summary' });
    const resField = h('div', { class: 'field' }, h('label', { text: 'Resolução' }), resSel);
    const qField = h('div', { class: 'field' }, h('label', { text: 'Qualidade' }), qRow);
    const chk = (key, label, title, disabled) => {
      const i = h('input', { type: 'checkbox' });
      i.checked = !!opts[key];
      i.disabled = !!disabled;
      i.addEventListener('change', () => { opts[key] = i.checked; refresh(); });
      return h('label', { class: 'check', title: title || '' }, i, ' ' + label);
    };
    const gpuChk = gpuList.length ? chk('gpu', `Usar a placa de vídeo (${gpuName[gpuList[0]] || gpuList[0]}) — exporta bem mais rápido`, 'Usa o codificador da placa de vídeo. A qualidade fica praticamente igual.') : null;
    const loudChk = chk('loudnorm', 'Volume padrão do YouTube (-14 LUFS)', 'Deixa o volume do vídeo no nível que o YouTube usa, nem baixo nem estourado.');
    const rangeChk = rg ? chk('onlyRange', `Só o trecho marcado (${UI.fmtTime(rg.in, false)} a ${UI.fmtTime(rg.out, false)})`) : null;
    const extras = h('div', { class: 'form-col tight' }, gpuChk, loudChk, rangeChk);

    const refresh = () => {
      fmtRow.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.f === opts.format));
      const f = FORMATS.find((x) => x.id === opts.format) || FORMATS[0];
      desc.textContent = f.desc;
      const audioOnly = AUDIO_ONLY.has(opts.format);
      resField.style.display = audioOnly || opts.format === 'gif' ? 'none' : '';
      qField.style.display = audioOnly || opts.format === 'gif' ? 'none' : '';
      if (gpuChk) gpuChk.style.display = ['mp4', 'mov'].includes(opts.format) ? '' : 'none';
      loudChk.style.display = opts.format === 'gif' ? 'none' : '';
      qRow.querySelectorAll('button').forEach((b) => b.classList.toggle('active', +b.dataset.crf === opts.crf));
      const { W, H } = outSize(opts.res);
      const d = opts.onlyRange && rg ? rg.out - rg.in : dur;
      summary.innerHTML = '';
      const items = [['Duração', UI.fmtTime(d, false)], ['Formato', f.name]];
      if (!audioOnly) items.push(['Tamanho', opts.format === 'gif' ? `${Math.min(W, 640)} px de largura` : `${W}×${H}`], ['Quadros/s', String(opts.format === 'gif' ? Math.min(15, App.project.settings.fps) : App.project.settings.fps)]);
      for (const [k, v] of items) summary.append(h('div', {}, h('small', { text: k }), h('b', { text: v })));
    };

    for (const f of FORMATS) {
      const b = h('button', { class: 'fmt-card', 'data-f': f.id, html: `${I(AUDIO_ONLY.has(f.id) ? 'music' : f.id === 'gif' ? 'image' : 'film', 18)}<b>${f.name}</b>` });
      b.addEventListener('click', () => { opts.format = f.id; refresh(); });
      fmtRow.append(b);
    }
    for (const r of RES) {
      const { W, H } = outSize(r);
      resSel.append(h('option', { value: r, text: `${resName[r]}  (${W}×${H})`, selected: r === opts.res }));
    }
    resSel.addEventListener('change', () => { opts.res = +resSel.value; refresh(); });
    for (const q of QUALITY) {
      const b = h('button', { 'data-crf': q.crf, title: q.desc, text: q.name });
      b.addEventListener('click', () => { opts.crf = q.crf; refresh(); });
      qRow.append(b);
    }
    body.append(h('div', { class: 'field' }, h('label', { text: 'Formato' }), fmtRow, desc), resField, qField, extras, summary);
    refresh();

    const go = await UI.modal({
      title: 'Exportar vídeo', body, width: 560,
      buttons: [{ label: 'Cancelar', value: false }, { label: 'Adicionar à fila', value: 'queue' }, { label: 'Exportar', value: 'now', primary: true }],
    });
    if (!go) return;
    localStorage.setItem('export-opts', JSON.stringify(opts));
    const f = FORMATS.find((x) => x.id === opts.format);
    const suffix = opts.onlyRange && rg ? ' (trecho)' : '';
    const outPath = await window.api.exportDialog((App.project.name || 'Meu video') + suffix, f.ext, f.name);
    if (!outPath) return;
    const job = makeJob(outPath, Object.assign({}, opts));
    queue.push(job);
    App.emit('queue');
    if (go === 'queue') {
      UI.toast('Adicionado à fila de exportação. Abra a "Fila" no topo para acompanhar.');
      if (!running) runQueue(false);
    } else {
      job.watch = true;
      if (running) UI.toast('Entrou na fila — começa assim que a exportação atual terminar.');
      else runQueue(true);
    }
  };

  // ---------- Fila ----------
  const queue = [];
  let running = false;
  X.queue = queue;

  function makeJob(outPath, o) {
    let project = JSON.parse(JSON.stringify(App.project));
    if (o.onlyRange && project.range) project = App.sliceProject(project, project.range.in, project.range.out);
    const missingIds = new Set(project.media.filter((m) => App.mc(m).missing).map((m) => m.id));
    project.clips = project.clips.filter((c) => !missingIds.has(c.mediaId));
    project.media = project.media.filter((m) => !missingIds.has(m.id));
    return { id: App.uid(), name: outPath.split(/[\\/]/).pop(), outPath, opts: o, project, status: 'waiting', progress: 0 };
  }

  async function runQueue() {
    if (running) return;
    running = true;
    try {
      let job;
      while ((job = queue.find((j) => j.status === 'waiting'))) {
        await runJob(job);
        App.emit('queue');
      }
    } finally {
      running = false;
      App.emit('queue');
    }
  }

  let current = null;
  window.api.onExportProgress((p) => {
    if (!current) return;
    current.progress = 0.08 + p * 0.92;
    current.onProgress && current.onProgress();
  });

  // Desenha textos/legendas/modelos de cada faixa como sequência de imagens (só os quadros que mudam).
  async function renderGraphics(project, W, H, fps, dir, job) {
    const out = {};
    const total = Math.max(0.1, ...project.clips.map((c) => c.start + c.duration));
    const frames = Math.ceil(total * fps);
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const ctx = cv.getContext('2d');
    let blank = null;
    const tracks = project.tracks.filter((t) => t.type === 'video' && !t.hidden);
    const textTracks = tracks.filter((t) => project.clips.some((c) => c.trackId === t.id && c.kind === 'text'));
    let doneTracks = 0;
    for (const track of textTracks) {
      const texts = project.clips.filter((c) => c.trackId === track.id && c.kind === 'text').sort((a, b) => a.start - b.start);
      const dyn = new Map(texts.map((c) => [c.id, G.hasKf(c, 'opacity') || G.hasAnyKf(c) ? [[0, c.duration]] : G.textDynamicRanges(c)]));
      const wordsOf = new Map(texts.map((c) => [c.id, App.render.wordsValid(c.text) && c.text.captionMode !== 'plain' ? c.text.words : null]));
      const keyAt = (t) => {
        const parts = [];
        for (const c of texts) {
          const local = t - c.start;
          if (local < 0 || local >= c.duration) continue;
          let k = c.id;
          if (dyn.get(c.id).some(([a, b]) => local >= a - 1e-6 && local < b + 1 / fps)) k += '@' + Math.round(t * fps);
          const ws = wordsOf.get(c.id);
          if (ws) {
            let wi = -1;
            for (let i = 0; i < ws.length; i++) if (ws[i].s <= local + 1e-4) wi = i; else break;
            k += '#' + wi;
          }
          parts.push(k);
        }
        return parts.join('|');
      };
      const entries = []; // {file, frames}
      const files = new Map();
      let n = 0;
      let lastKey = null;
      for (let f = 0; f < frames; f++) {
        if (job && job.cancelled) throw new Error('cancel');
        const t = f / fps;
        const key = keyAt(t);
        if (key === lastKey && entries.length) { entries[entries.length - 1].frames++; continue; }
        lastKey = key;
        let file;
        if (!key) {
          if (!blank) {
            ctx.clearRect(0, 0, W, H);
            blank = 'blank.png';
            await writeCanvas(cv, dir, blank);
          }
          file = blank;
        } else if (files.has(key)) file = files.get(key);
        else {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.globalAlpha = 1;
          ctx.filter = 'none';
          ctx.clearRect(0, 0, W, H);
          for (const c of texts) {
            const local = t - c.start;
            if (local < 0 || local >= c.duration) continue;
            const tf = c.transform;
            const alpha = G.kf(c, 'opacity', local, tf.opacity === undefined ? 1 : tf.opacity) * G.fadeAlpha(c, local);
            ctx.save();
            App.renderText(ctx, c, W, H, alpha, local);
            ctx.restore();
          }
          file = `g${track.id.slice(0, 6)}_${String(++n).padStart(6, '0')}.png`;
          await writeCanvas(cv, dir, file);
          files.set(key, file);
        }
        entries.push({ file, frames: 1 });
        if (job && f % 30 === 0) { job.progress = 0.08 * ((doneTracks + f / frames) / textTracks.length); job.onProgress && job.onProgress('Preparando textos e legendas…'); }
      }
      let list = 'ffconcat version 1.0\n';
      for (const e of entries) list += `file '${e.file}'\nduration ${(e.frames / fps).toFixed(6)}\n`;
      if (entries.length) list += `file '${entries[entries.length - 1].file}'\n`;
      const name = `g-${track.id}.txt`;
      await window.api.writeJobFile(dir, name, list);
      out[track.id] = name;
      doneTracks++;
    }
    return out;
  }

  // toDataURL é síncrono: toBlob fica muito lento quando a janela está oculta/em segundo plano.
  async function writeCanvas(cv, dir, name) {
    const bin = atob(cv.toDataURL('image/png').split(',')[1]);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    await window.api.writeJobFile(dir, name, u8);
  }

  async function renderMasks(project, W, H, dir) {
    const out = {};
    const media = Object.fromEntries(project.media.map((m) => [m.id, m]));
    for (const c of project.clips) {
      if (!['video', 'image'].includes(c.kind) || !G.hasRound(c) || !media[c.mediaId]) continue;
      const ref = G.refSize(c, media[c.mediaId], W, H);
      const e = {};
      if ((c.transform.radius || 0) > 0) { e.mask = `mask-${c.id}.png`; await writeCanvas(App.render.maskCanvas(c, ref.w, ref.h), dir, e.mask); }
      if ((c.transform.border || 0) > 0) { e.border = `border-${c.id}.png`; await writeCanvas(App.render.borderCanvas(c, ref.w, ref.h), dir, e.border); }
      out[c.id] = e;
    }
    return out;
  }

  // Prepara e roda um trabalho de exportação. Retorna {ok, path, error, cancelled}.
  async function runJob(job) {
    job.status = 'running';
    current = job;
    App.emit('queue');
    const o = job.opts;
    const project = job.project;
    const { W, H } = outSize(o.res, project);
    const fps = project.settings.fps;
    let ui = null;
    if (job.watch && !App.headless) ui = progressUI(job);
    let dir = null;
    let res;
    try {
      dir = await window.api.makeJobDir();
      let graphics = {};
      let masks = {};
      if (!AUDIO_ONLY.has(o.format)) {
        job.onProgress && job.onProgress('Preparando textos e legendas…');
        graphics = await renderGraphics(project, W, H, fps, dir, job);
        masks = await renderMasks(project, W, H, dir);
      }
      const lutPaths = {};
      for (const c of project.clips) if (c.lut && c.lut.path) lutPaths[c.id] = c.lut.path;
      job.onProgress && job.onProgress('Exportando…');
      const encoder = o.gpu && gpuList && gpuList.length && ['mp4', 'mov'].includes(o.format) ? gpuList[0] : 'libx264';
      res = await window.api.startExport({ project, W, H, fps, crf: o.crf, format: o.format, outPath: job.outPath, dir, graphics, masks, lutPaths, encoder, loudnorm: !!o.loudnorm, keepDir: !!job.keepDir });
      // Se a placa de vídeo falhar, tenta de novo no processador
      if (!res.ok && !res.cancelled && encoder !== 'libx264') {
        job.onProgress && job.onProgress('A placa de vídeo falhou — exportando pelo processador…');
        dir = await window.api.makeJobDir();
        if (!AUDIO_ONLY.has(o.format)) { graphics = await renderGraphics(project, W, H, fps, dir, job); masks = await renderMasks(project, W, H, dir); }
        res = await window.api.startExport({ project, W, H, fps, crf: o.crf, format: o.format, outPath: job.outPath, dir, graphics, masks, lutPaths, encoder: 'libx264', loudnorm: !!o.loudnorm });
      }
    } catch (e) {
      if (dir) window.api.removeJobDir(dir);
      res = job.cancelled ? { ok: false, cancelled: true } : { ok: false, error: String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') };
    }
    current = null;
    job.status = res.ok ? 'done' : res.cancelled ? 'cancelled' : 'error';
    job.result = res;
    job.progress = res.ok ? 1 : job.progress;
    job.project = null; // libera memória
    if (ui) ui.close();
    App.emit('queue');
    if (App.headless) return res;
    if (job.watch) await showResult(res);
    else if (res.ok) UI.toast('Exportado: ' + job.name);
    else if (!res.cancelled) UI.toast('Falha ao exportar ' + job.name + ' (veja a Fila)', 'error', 6000);
    return res;
  }

  function progressUI(job) {
    const bar = h('div', { class: 'progress' }, h('div', { class: 'progress-fill' }));
    const pct = h('div', { class: 'progress-pct', text: '0%' });
    const eta = h('div', { class: 'hint', text: 'Preparando…' });
    const body = h('div', { class: 'export-progress' }, h('div', { class: 'export-anim', html: I('film', 34) }), pct, bar, eta);
    let closeFn;
    const started = Date.now();
    job.onProgress = (msg) => {
      if (!bar.isConnected) return;
      const p = job.progress;
      bar.firstChild.style.width = (p * 100).toFixed(1) + '%';
      pct.textContent = Math.floor(p * 100) + '%';
      const el = (Date.now() - started) / 1000;
      if (msg) eta.textContent = msg;
      else if (p > 0.1) {
        const rem = (el / p) * (1 - p);
        eta.textContent = 'Faltam cerca de ' + (rem < 60 ? Math.ceil(rem) + ' segundos' : Math.ceil(rem / 60) + ' minuto(s)');
      }
    };
    UI.modal({
      title: 'Exportando…', body, width: 420, dismissable: false,
      buttons: [{ label: 'Continuar editando', value: 'bg' }, { label: 'Cancelar exportação', value: 'cancel' }],
      onMount: ({ close }) => { closeFn = close; },
    }).then((v) => {
      if (v === 'cancel') cancelJob(job);
      if (v === 'bg') { job.watch = false; job.onProgress = null; UI.toast('A exportação continua. Acompanhe na "Fila".'); }
    });
    return { close: () => closeFn && closeFn('done') };
  }

  function cancelJob(job) {
    if (job.status === 'waiting') { job.status = 'cancelled'; App.emit('queue'); return; }
    if (job.status === 'running') { job.cancelled = true; window.api.cancelExport(); }
  }

  async function showResult(res) {
    if (res.ok) {
      const choice = await UI.modal({
        title: 'Pronto! 🎉',
        body: h('div', { class: 'export-done' }, h('div', { class: 'done-ic', html: I('check', 34) }), h('p', { text: 'Seu vídeo foi exportado com sucesso:' }), h('code', { text: res.path })),
        buttons: [{ label: 'Mostrar na pasta', value: 'folder' }, { label: 'Abrir vídeo', value: 'open', primary: true }],
      });
      if (choice === 'folder') window.api.showInFolder(res.path);
      if (choice === 'open') window.api.openPath(res.path);
    } else if (res.cancelled) {
      UI.toast('Exportação cancelada');
    } else {
      await UI.modal({
        title: 'Não foi possível exportar',
        body: h('div', {}, h('p', { text: 'Aconteceu um erro durante a exportação. Detalhes técnicos:' }), h('pre', { class: 'error-log', text: res.error || 'erro desconhecido' })),
        buttons: [{ label: 'Fechar', value: true, primary: true }],
        width: 620,
      });
    }
  }

  // Janela da fila
  X.showQueue = () => {
    const list = h('div', { class: 'queue-list' });
    const paint = () => {
      if (!list.isConnected && list.dataset.mounted) { App._l.queue = (App._l.queue || []).filter((f) => f !== paint); return; }
      list.innerHTML = '';
      if (!queue.length) list.append(h('p', { class: 'panel-hint', text: 'A fila está vazia. Na janela Exportar, use "Adicionar à fila" para exportar várias versões (ex.: vídeo, Short, só o áudio) uma depois da outra enquanto você continua editando.' }));
      const st = { waiting: 'Na fila', running: 'Exportando', done: 'Pronto', error: 'Erro', cancelled: 'Cancelado' };
      for (const j of queue) {
        const row = h('div', { class: 'queue-row ' + j.status },
          h('div', { class: 'q-info' }, h('b', { text: j.name }), h('small', { text: `${st[j.status]} · ${j.opts.format.toUpperCase()}${AUDIO_ONLY.has(j.opts.format) ? '' : ' · ' + resName[j.opts.res]}` + (j.status === 'error' && j.result ? ' — ' + (j.result.error || '').split('\n').pop() : '') })),
          h('div', { class: 'progress sm' }, h('div', { class: 'progress-fill', style: `width:${(j.progress * 100).toFixed(1)}%` })),
          j.status === 'done' ? h('button', { class: 'btn sm', text: 'Abrir', onclick: () => window.api.openPath(j.outPath) }) : null,
          j.status === 'done' ? h('button', { class: 'btn sm ghost', text: 'Pasta', onclick: () => window.api.showInFolder(j.outPath) }) : null,
          j.status === 'waiting' || j.status === 'running' ? h('button', { class: 'btn sm ghost', text: 'Cancelar', onclick: () => cancelJob(j) }) : null,
        );
        list.append(row);
      }
    };
    App.on('queue', paint);
    const tick = setInterval(() => { if (current) paint(); }, 700);
    paint();
    list.dataset.mounted = '1';
    const clearBtn = { label: 'Limpar concluídos', value: 'clear' };
    UI.modal({ title: 'Fila de exportação', body: list, width: 620, buttons: [clearBtn, { label: 'Fechar', value: true, primary: true }] }).then((v) => {
      clearInterval(tick);
      App._l.queue = (App._l.queue || []).filter((f) => f !== paint);
      if (v === 'clear') {
        for (let i = queue.length - 1; i >= 0; i--) if (['done', 'error', 'cancelled'].includes(queue[i].status)) queue.splice(i, 1);
        App.emit('queue');
      }
    });
  };
  X.activeCount = () => queue.filter((j) => j.status === 'waiting' || j.status === 'running').length;

  // Exportação sem janela (modo linha de comando).
  X.exportHeadless = async (outPath, o) => {
    if (gpuList === null) gpuList = await window.api.gpuEncoders().catch(() => []);
    const job = makeJob(outPath, Object.assign({}, opts, o));
    job.keepDir = !!o.keepDir;
    let lastMsg = '';
    job.onProgress = (msg) => { if (msg && msg !== lastMsg) { lastMsg = msg; window.api.headlessLog(msg); } };
    return runJob(job);
  };
  X.outSize = outSize;
})();
