'use strict';
// Janela de exportação: opções, progresso e resultado.
(function () {
  const h = UI.h;
  const I = UI.icon;
  const even = (v) => Math.max(2, Math.round(v / 2) * 2);

  const FORMATS = [
    { id: 'mp4', ext: 'mp4', name: 'MP4', desc: 'Recomendado. Funciona em qualquer lugar (WhatsApp, YouTube, Instagram).' },
    { id: 'mov', ext: 'mov', name: 'MOV', desc: 'Bom para editar depois em outros programas ou usar no Mac.' },
    { id: 'webm', ext: 'webm', name: 'WebM', desc: 'Formato para sites. Arquivo menor, exporta mais devagar.' },
    { id: 'gif', ext: 'gif', name: 'GIF', desc: 'Animação sem som, até 640 px de largura. Ideal para trechos curtos.' },
    { id: 'mp3', ext: 'mp3', name: 'MP3', desc: 'Só o áudio do projeto.' },
  ];
  const QUALITY = [
    { crf: 17, name: 'Máxima', desc: 'arquivo grande' },
    { crf: 20, name: 'Alta', desc: 'recomendado' },
    { crf: 23, name: 'Boa', desc: 'equilibrado' },
    { crf: 28, name: 'Leve', desc: 'arquivo pequeno' },
  ];
  const RES = [480, 720, 1080, 1440, 2160];
  const resName = { 480: '480p', 720: '720p HD', 1080: '1080p Full HD', 1440: '1440p 2K', 2160: '2160p 4K' };

  let opts = JSON.parse(localStorage.getItem('export-opts') || 'null') || { format: 'mp4', crf: 20, res: 1080 };

  function outSize(short) {
    const s = App.project.settings;
    if (s.width >= s.height) return { W: even((short * s.width) / s.height), H: short };
    return { W: short, H: even((short * s.height) / s.width) };
  }

  App.openExport = async () => {
    if (App.playing) App.play(false);
    const dur = App.duration();
    if (!App.project.clips.length || dur <= 0) return UI.toast('Adicione algo à linha do tempo antes de exportar.', 'warn');
    const missing = App.project.media.filter((m) => App.mc(m).missing && App.project.clips.some((c) => c.mediaId === m.id));
    if (missing.length && !(await UI.confirm('Arquivos não encontrados', `${missing.length} arquivo(s) usados no projeto não foram encontrados e ficarão de fora: ${missing.map((m) => m.name).join(', ')}.`, 'Exportar mesmo assim'))) return;

    const body = h('div', { class: 'export-form' });
    const fmtRow = h('div', { class: 'fmt-grid' });
    const desc = h('p', { class: 'hint' });
    const resSel = h('select', { class: 'select' });
    const qRow = h('div', { class: 'seg' });
    const summary = h('div', { class: 'export-summary' });
    const resField = h('div', { class: 'field' }, h('label', { text: 'Resolução' }), resSel);
    const qField = h('div', { class: 'field' }, h('label', { text: 'Qualidade' }), qRow);

    const refresh = () => {
      fmtRow.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.f === opts.format));
      const f = FORMATS.find((x) => x.id === opts.format);
      desc.textContent = f.desc;
      const audioOnly = opts.format === 'mp3';
      resField.style.display = audioOnly || opts.format === 'gif' ? 'none' : '';
      qField.style.display = audioOnly || opts.format === 'gif' ? 'none' : '';
      qRow.querySelectorAll('button').forEach((b) => b.classList.toggle('active', +b.dataset.crf === opts.crf));
      const { W, H } = outSize(opts.res);
      summary.innerHTML = '';
      const items = [['Duração', UI.fmtTime(dur, false)], ['Formato', f.name]];
      if (!audioOnly) items.push(['Tamanho', opts.format === 'gif' ? `${Math.min(W, 640)} px de largura` : `${W}×${H}`], ['Quadros/s', String(opts.format === 'gif' ? Math.min(15, App.project.settings.fps) : App.project.settings.fps)]);
      for (const [k, v] of items) summary.append(h('div', {}, h('small', { text: k }), h('b', { text: v })));
    };

    for (const f of FORMATS) {
      const b = h('button', { class: 'fmt-card', 'data-f': f.id, html: `${I(f.id === 'mp3' ? 'music' : f.id === 'gif' ? 'image' : 'film', 18)}<b>${f.name}</b>` });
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
    body.append(h('div', { class: 'field' }, h('label', { text: 'Formato' }), fmtRow, desc), resField, qField, summary);
    refresh();

    const go = await UI.modal({ title: 'Exportar vídeo', body, width: 540, buttons: [{ label: 'Cancelar', value: false }, { label: 'Exportar', value: true, primary: true }] });
    if (!go) return;
    localStorage.setItem('export-opts', JSON.stringify(opts));
    const f = FORMATS.find((x) => x.id === opts.format);
    const outPath = await window.api.exportDialog(App.project.name || 'Meu video', f.ext, f.name);
    if (!outPath) return;
    runExport(outPath);
  };

  App.runExport = runExport;
  async function runExport(outPath) {
    const { W, H } = outSize(opts.res);
    const fps = App.project.settings.fps;
    // Projeto "limpo" para exportar: sem mídias ausentes
    const project = JSON.parse(JSON.stringify(App.project));
    const missingIds = new Set(project.media.filter((m) => App.mc(m).missing).map((m) => m.id));
    project.clips = project.clips.filter((c) => !missingIds.has(c.mediaId));
    project.media = project.media.filter((m) => !missingIds.has(m.id));

    // Textos são desenhados aqui (mesma função da prévia) e enviados como imagens
    const textImages = {};
    if (opts.format !== 'mp3') {
      const cv = document.createElement('canvas');
      cv.width = W;
      cv.height = H;
      const cx = cv.getContext('2d');
      for (const c of project.clips) {
        if (c.kind !== 'text') continue;
        cx.clearRect(0, 0, W, H);
        App.renderText(cx, c, W, H, 1);
        textImages[c.id] = cv.toDataURL('image/png').split(',')[1];
      }
      // rotação do texto já está na imagem
      for (const c of project.clips) if (c.kind === 'text') c.transform.rotation = 0;
    }

    const bar = h('div', { class: 'progress' }, h('div', { class: 'progress-fill' }));
    const pct = h('div', { class: 'progress-pct', text: '0%' });
    const eta = h('div', { class: 'hint', text: 'Preparando…' });
    const body = h('div', { class: 'export-progress' }, h('div', { class: 'export-anim', html: I('film', 34) }), pct, bar, eta);
    let closeFn;
    const started = Date.now();
    window.api.onExportProgress((p) => {
      if (!bar.isConnected) return;
      bar.firstChild.style.width = (p * 100).toFixed(1) + '%';
      pct.textContent = Math.floor(p * 100) + '%';
      const el = (Date.now() - started) / 1000;
      if (p > 0.02) {
        const rem = (el / p) * (1 - p);
        eta.textContent = 'Faltam cerca de ' + (rem < 60 ? Math.ceil(rem) + ' segundos' : Math.ceil(rem / 60) + ' minuto(s)');
      }
    });
    const progressModal = UI.modal({
      title: 'Exportando…', body, width: 420, dismissable: false,
      buttons: [{ label: 'Cancelar exportação', value: 'cancel' }],
      onMount: ({ close }) => { closeFn = close; },
    });
    progressModal.then((v) => { if (v === 'cancel') window.api.cancelExport(); });

    let res;
    try {
      res = await window.api.startExport({ project, W, H, fps, crf: opts.crf, format: opts.format, outPath, textImages });
    } catch (e) {
      res = { ok: false, error: e.message };
    }
    if (closeFn) closeFn('done');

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
})();
