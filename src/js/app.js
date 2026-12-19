'use strict';
// Inicialização: barra superior, controles de reprodução, atalhos, arquivos e salvamento automático.
(function () {
  const I = UI.icon;
  const $ = (s) => document.querySelector(s);

  // ---------- Arquivos de projeto ----------
  async function confirmDiscard() {
    if (!App.dirty) return true;
    const v = await UI.modal({
      title: 'Alterações não salvas',
      body: UI.h('p', { text: 'O projeto atual tem alterações não salvas. O que deseja fazer?' }),
      buttons: [{ label: 'Cancelar', value: null }, { label: 'Descartar', value: 'discard', danger: true }, { label: 'Salvar', value: 'save', primary: true }],
    });
    if (v === 'save') return saveProject();
    return v === 'discard';
  }

  App.confirmDiscard = confirmDiscard;

  async function newProject() {
    if (!(await confirmDiscard())) return;
    App.newProject();
    window.api.autosaveClear();
  }

  async function openProject() {
    if (!(await confirmDiscard())) return;
    const p = await window.api.openProjectDialog();
    if (!p) return;
    try {
      const obj = JSON.parse(await window.api.readFile(p));
      App.loadProject(obj, p);
      App.processAllMedia();
      window.api.autosaveClear();
      UI.toast('Projeto aberto');
    } catch (e) {
      UI.toast('Não foi possível abrir: ' + e.message, 'error', 5000);
    }
  }

  async function saveProject(saveAs = false) {
    let p = App.filePath;
    if (!p || saveAs) {
      p = await window.api.saveProjectDialog(App.project.name);
      if (!p) return false;
      const base = p.split(/[\\/]/).pop().replace(/\.vedproj$/i, '');
      if (!App.filePath || saveAs) App.project.name = base;
    }
    try {
      await window.api.writeFile(p, App.serialize());
      App.filePath = p;
      App.setDirty(false);
      window.api.autosaveClear();
      App.emit('dirty');
      UI.toast('Projeto salvo');
      return true;
    } catch (e) {
      UI.toast('Erro ao salvar: ' + e.message, 'error', 5000);
      return false;
    }
  }

  // ---------- Barra superior ----------
  function initTopbar() {
    const bar = $('#topbar');
    bar.innerHTML = `
      <button class="brand" data-act="about" title="Sobre o Editor Felipe"><span class="brand-mark"></span><span>Editor Felipe</span></button>
      <div class="tb-group">
        <button class="top-btn" data-act="new" title="Novo projeto (Ctrl+N)">${I('filePlus', 17)}<span>Novo</span></button>
        <button class="top-btn" data-act="open" title="Abrir projeto (Ctrl+O)">${I('folder', 17)}<span>Abrir</span></button>
        <button class="top-btn" data-act="save" title="Salvar projeto (Ctrl+S)">${I('save', 17)}<span>Salvar</span></button>
      </div>
      <div class="tb-group">
        <button class="icon-btn" data-act="undo" title="Desfazer (Ctrl+Z)">${I('undo', 18)}</button>
        <button class="icon-btn" data-act="redo" title="Refazer (Ctrl+Y)">${I('redo', 18)}</button>
      </div>
      <div class="project-name"><span class="pn-text"></span><span class="pn-dirty" title="Alterações não salvas">●</span></div>
      <div class="tb-spacer"></div>
      <div class="tb-group">
        <button class="top-btn" data-act="record" title="Gravar tela, webcam ou narração">${I('record', 17)}<span class="rec-label">Gravar</span></button>
        <button class="top-btn" data-act="thumb" title="Criar a thumbnail do vídeo (1280×720)">${I('image', 17)}<span>Thumbnail</span></button>
        <button class="top-btn" data-act="short" title="Criar um Short vertical a partir do trecho marcado (I/O)">${I('smartphone', 17)}<span>Short</span></button>
        <button class="top-btn" data-act="queue" title="Fila de exportação">${I('list', 17)}<span>Fila</span><span class="q-badge"></span></button>
      </div>
      <button class="top-btn upd-pill" data-act="about" title="Tem versão nova do editor">${I('download', 15)}<span>Atualizar</span></button>
      <button class="top-btn" data-act="help" title="Como usar">${I('help', 17)}<span>Ajuda</span></button>
      <button class="btn btn-primary btn-export" data-act="export" title="Exportar vídeo (Ctrl+E)">${I('download', 17)}<span>Exportar</span></button>`;
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      ({ new: newProject, open: openProject, save: () => saveProject(), undo: App.undo, redo: App.redo, export: App.openExport, help: showHelp, about: showAbout, record: App.tools.recordDialog, thumb: App.tools.thumbnail, short: App.tools.makeShort, queue: App.exporter.showQueue })[b.dataset.act]();
    });
    const upd = () => {
      bar.querySelector('.pn-text').textContent = App.project.name;
      bar.querySelector('.pn-dirty').style.visibility = App.dirty ? 'visible' : 'hidden';
      bar.querySelector('[data-act="undo"]').disabled = !App.canUndo();
      bar.querySelector('[data-act="redo"]').disabled = !App.canRedo();
      document.title = (App.dirty ? '• ' : '') + App.project.name + ' — Editor Felipe';
    };
    App.on('dirty', upd);
    App.on('history', upd);
    App.on('project', upd);
    App.on('change', upd);
    const qb = bar.querySelector('.q-badge');
    App.on('queue', () => { const n = App.exporter.activeCount(); qb.textContent = n || ''; qb.style.display = n ? '' : 'none'; });
    qb.style.display = 'none';
    App.on('recording', () => {
      const b = bar.querySelector('[data-act="record"]');
      const on = App.tools.isRecording();
      b.classList.toggle('recording', on);
      b.querySelector('.rec-label').textContent = on ? 'Parar' : 'Gravar';
    });
  }

  // ---------- Controles da prévia ----------
  function initTransport() {
    const tr = $('#transport');
    tr.innerHTML = `
      <div class="tr-left">
        <span class="tc"><b class="tc-cur">00:00.00</b><span class="tc-sep">/</span><span class="tc-total">00:00.00</span></span>
      </div>
      <div class="tr-center">
        <button class="icon-btn" data-act="start" title="Ir para o início (Home)">${I('skipBack', 18)}</button>
        <button class="icon-btn" data-act="prev" title="Quadro anterior (←)">${I('chevronLeft', 20)}</button>
        <button class="play-btn" data-act="play" title="Reproduzir / pausar (Espaço)">${I('play', 22)}</button>
        <button class="icon-btn" data-act="next" title="Próximo quadro (→)">${I('chevronRight', 20)}</button>
        <button class="icon-btn" data-act="end" title="Ir para o fim (End)">${I('skipForward', 18)}</button>
      </div>
      <div class="tr-right">
        <button class="icon-btn" data-act="mute" title="Som da prévia">${I('volume', 18)}</button>
        <input type="range" class="vol" min="0" max="1" step="0.01" value="1" title="Volume da prévia">
        <button class="icon-btn" data-act="snap" title="Salvar este quadro como imagem">${I('camera', 18)}</button>
        <button class="icon-btn" data-act="full" title="Tela cheia">${I('maximize', 18)}</button>
      </div>`;
    const frame = () => 1 / App.project.settings.fps;
    tr.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const a = b.dataset.act;
      if (a === 'play') App.play();
      if (a === 'start') App.seek(0);
      if (a === 'end') App.seek(App.duration());
      if (a === 'prev') { App.play(false); App.seek(App.time - frame()); }
      if (a === 'next') { App.play(false); App.seek(App.time + frame()); }
      if (a === 'snap') App.preview.snapshot();
      if (a === 'full') {
        const p = $('#preview-panel');
        if (document.fullscreenElement) document.exitFullscreen(); else p.requestFullscreen();
      }
      if (a === 'mute') {
        App.masterMuted = !App.masterMuted;
        b.innerHTML = I(App.masterMuted ? 'volumeX' : 'volume', 18);
      }
    });
    const vol = tr.querySelector('.vol');
    vol.addEventListener('input', () => { App.masterVolume = +vol.value; });
    const cur = tr.querySelector('.tc-cur');
    const tot = tr.querySelector('.tc-total');
    const playBtn = tr.querySelector('.play-btn');
    App.on('time', () => { cur.textContent = UI.fmtTime(App.time); });
    App.on('change', () => { tot.textContent = UI.fmtTime(App.duration()); });
    App.on('project', () => { tot.textContent = UI.fmtTime(App.duration()); cur.textContent = UI.fmtTime(App.time); });
    App.on('play', () => { playBtn.innerHTML = I(App.playing ? 'pause' : 'play', 22); playBtn.classList.toggle('playing', App.playing); });
  }

  // ---------- Atalhos ----------
  function initKeys() {
    document.addEventListener('keydown', (e) => {
      if (document.querySelector('.modal-overlay')) return;
      const tag = e.target.tagName;
      const typing = (tag === 'INPUT' && !['range', 'checkbox', 'color'].includes(e.target.type)) || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (ctrl && k === 's') { e.preventDefault(); saveProject(e.shiftKey); return; }
      if (ctrl && k === 'o') { e.preventDefault(); openProject(); return; }
      if (ctrl && k === 'n') { e.preventDefault(); newProject(); return; }
      if (ctrl && k === 'e') { e.preventDefault(); App.openExport(); return; }
      if (ctrl && k === 'i') { e.preventDefault(); App.library.importDialog(); return; }
      if (typing) return;
      const sel = App.selected();
      const frame = 1 / App.project.settings.fps;
      if (ctrl && k === 'z' && !e.shiftKey) { e.preventDefault(); App.undo(); return; }
      if ((ctrl && k === 'y') || (ctrl && k === 'z' && e.shiftKey)) { e.preventDefault(); App.redo(); return; }
      if (ctrl && k === 'c') { if (sel) { e.preventDefault(); App.copyClip(sel.id); } return; }
      if (ctrl && k === 'x') { if (sel) { e.preventDefault(); App.copyClip(sel.id); App.deleteSelected(); } return; }
      if (ctrl && k === 'v') { e.preventDefault(); App.pasteClip(); return; }
      if (ctrl && k === 'd') { e.preventDefault(); if (sel) App.duplicateClip(sel.id); return; }
      if (ctrl && k === 'a') { e.preventDefault(); App.selectMany(App.project.clips.map((c) => c.id)); return; }
      if (ctrl && k === 'b') { e.preventDefault(); App.splitAtPlayhead(); return; }
      if (ctrl) return;
      switch (e.key) {
        case ' ': e.preventDefault(); App.play(); break;
        case 's': case 'S': App.splitAtPlayhead(); break;
        case 'Delete': case 'Backspace': if (sel) { e.preventDefault(); App.deleteSelected(e.shiftKey); } break;
        case 'm': case 'M': App.addMarker(App.time); UI.toast('Marcador adicionado (vira capítulo do YouTube)'); break;
        case 'i': case 'I': App.setRange('in'); break;
        case 'o': case 'O': App.setRange('out'); break;
        case 'x': case 'X': App.setRange('clear'); break;
        case 'ArrowLeft': e.preventDefault(); App.play(false); App.seek(App.time - (e.shiftKey ? 1 : frame)); break;
        case 'ArrowRight': e.preventDefault(); App.play(false); App.seek(App.time + (e.shiftKey ? 1 : frame)); break;
        case 'Home': App.seek(0); App.timeline.scrollToTime(0); break;
        case 'End': App.seek(App.duration()); break;
        case '+': case '=': App.timeline.zoomIn(); break;
        case '-': case '_': App.timeline.zoomOut(); break;
        case 'Escape': App.select(null); break;
        case 'k': case 'K': App.play(false); break;
        case 'l': case 'L': App.play(true); break;
        case 'j': case 'J': App.play(false); App.seek(App.time - 2); break;
      }
    });
  }

  // ---------- Arrastar arquivos para a janela ----------
  function initDrop() {
    const overlay = $('#drop-overlay');
    let depth = 0;
    const isFiles = (e) => [...(e.dataTransfer.types || [])].includes('Files');
    window.addEventListener('dragenter', (e) => { if (isFiles(e)) { depth++; overlay.classList.add('show'); } });
    window.addEventListener('dragleave', (e) => { if (isFiles(e)) { depth = Math.max(0, depth - 1); if (!depth) overlay.classList.remove('show'); } });
    window.addEventListener('dragover', (e) => { e.preventDefault(); });
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      depth = 0;
      overlay.classList.remove('show');
      if (!e.dataTransfer.files.length) return;
      const paths = [...e.dataTransfer.files].map((f) => window.api.getPathForFile(f)).filter(Boolean);
      const proj = paths.find((p) => /\.vedproj$/i.test(p));
      if (proj) {
        confirmDiscard().then(async (ok) => {
          if (!ok) return;
          try { App.loadProject(JSON.parse(await window.api.readFile(proj)), proj); App.processAllMedia(); } catch (err) { UI.toast('Projeto inválido', 'error'); }
        });
        return;
      }
      App.importFiles(paths);
    });
    // O soltar na linha do tempo já é tratado lá; isso garante que o aviso suma.
    document.addEventListener('drop', () => { depth = 0; overlay.classList.remove('show'); }, true);
  }

  // ---------- Divisória para redimensionar a linha do tempo ----------
  function initResizer() {
    const rz = $('#resizer');
    const saved = +localStorage.getItem('tl-height');
    if (saved) document.documentElement.style.setProperty('--tl-h', saved + 'px');
    rz.addEventListener('pointerdown', (e) => {
      rz.setPointerCapture(e.pointerId);
      const y0 = e.clientY;
      const h0 = $('#timeline').getBoundingClientRect().height;
      const move = (ev) => {
        const hgt = Math.max(160, Math.min(window.innerHeight - 300, h0 - (ev.clientY - y0)));
        document.documentElement.style.setProperty('--tl-h', hgt + 'px');
      };
      const up = () => {
        rz.removeEventListener('pointermove', move);
        rz.removeEventListener('pointerup', up);
        localStorage.setItem('tl-height', parseInt(getComputedStyle(document.documentElement).getPropertyValue('--tl-h'), 10));
      };
      rz.addEventListener('pointermove', move);
      rz.addEventListener('pointerup', up);
    });
  }

  function showHelp() {
    const steps = [
      ['upload', 'Importe', 'Clique em <b>Importar mídia</b> (ou arraste arquivos para a janela) para trazer vídeos, fotos e músicas.'],
      ['plus', 'Monte', 'Clique no <b>+</b> de um arquivo ou arraste-o para a <b>linha do tempo</b>, embaixo. Arraste os clipes para reorganizar.'],
      ['scissors', 'Corte', 'Arraste as <b>bordas</b> de um clipe para aparar. Para dividir, posicione a linha vermelha e aperte <b>S</b>.'],
      ['type', 'Enfeite', 'Na aba <b>Texto</b>, adicione títulos e legendas. Na aba <b>Efeitos</b>, filtros e transições. Ajuste tudo no painel da direita.'],
      ['music', 'Som', 'Coloque músicas nas faixas de áudio. Ajuste o volume e o "aumentar/diminuir aos poucos" no painel da direita.'],
      ['download', 'Exporte', 'Clique em <b>Exportar</b>, escolha a qualidade e pronto! Use <b>Salvar</b> para continuar editando depois.'],
    ];
    const body = UI.h('div', { class: 'help-steps' });
    steps.forEach(([ic, t, d], i) => body.append(UI.h('div', { class: 'help-step', html: `<span class="hs-n">${i + 1}</span><span class="hs-ic">${I(ic, 20)}</span><div><b>${t}</b><p>${d}</p></div>` })));
    UI.modal({ title: 'Como usar o editor', body, width: 560, buttons: [{ label: 'Sobre o editor', value: 'about' }, { label: 'Entendi', value: true, primary: true }] }).then((v) => { if (v === 'about') showAbout(); });
  }

  // ---------- Sobre e atualizações ----------
  const newer = (a, b) => { const x = a.split('.').map(Number); const y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
  let latest = null;
  async function checkUpdate() {
    const [info, rel] = await Promise.all([window.api.appInfo(), window.api.checkUpdate()]);
    latest = rel && newer(rel.version, info.version) ? rel : null;
    document.body.classList.toggle('has-update', !!latest);
    return { info, rel, latest };
  }
  App.checkUpdate = checkUpdate;

  async function showAbout() {
    const H = UI.h;
    const info = await window.api.appInfo();
    const status = H('div', { class: 'about-status', text: 'Procurando versão nova…' });
    const action = H('div', { class: 'about-action' });
    const row = (k, v) => H('div', { class: 'about-row' }, H('span', { text: k }), H('b', { text: v }));
    const body = H('div', { class: 'about' },
      H('div', { class: 'about-head' }, H('span', { class: 'brand-mark big' }),
        H('div', {}, H('h3', { text: 'Editor Felipe' }), H('p', { class: 'about-ver', text: 'Versão ' + info.version }))),
      H('p', { class: 'about-lead', text: 'Editor de vídeo para YouTube: React, legendas automáticas, corte de silêncios, Shorts e thumbnails.' }),
      H('div', { class: 'about-update' }, status, action),
      H('div', { class: 'about-rows' },
        row('Sistema', info.os),
        row('Electron', info.electron),
        row('Pasta de dados', info.dataDir)),
      H('div', { class: 'about-links' },
        H('button', { class: 'link', text: 'Todas as versões e novidades', onclick: () => window.api.openExternal(`https://github.com/${info.repo}/releases`) }),
        H('button', { class: 'link', text: 'Código no GitHub', onclick: () => window.api.openExternal(`https://github.com/${info.repo}`) })));
    UI.modal({ title: 'Sobre', body, width: 520, buttons: [{ label: 'Fechar', value: true, primary: true }] });
    const r = await checkUpdate();
    if (!r.rel) { status.textContent = 'Não consegui ver se há versão nova (sem internet?).'; return; }
    if (!r.latest) { status.textContent = 'Você está na versão mais recente.'; status.classList.add('ok'); return; }
    status.textContent = `Versão ${r.latest.version} disponível.`;
    status.classList.add('new');
    action.append(
      H('button', { class: 'btn btn-primary sm', html: I('download', 14) + `<span>Baixar a versão ${r.latest.version}</span>`, onclick: () => window.api.openExternal(r.latest.url) }),
      H('p', { class: 'hint', text: 'Depois de baixar, feche o editor e abra o instalador. Ele atualiza por cima e mantém suas configurações.' }));
  }

  // ---------- Salvamento automático para recuperação ----------
  function initAutosave() {
    setInterval(() => {
      if (App.dirty && App.project && (App.project.clips.length || App.project.media.length)) {
        window.api.autosaveWrite(JSON.stringify({ project: App.project, filePath: App.filePath, savedAt: Date.now() }));
      }
    }, 15000);
  }

  async function offerRecovery() {
    const txt = await window.api.autosaveRead();
    if (!txt) return false;
    try {
      const o = JSON.parse(txt);
      if (!o.project || !(o.project.clips || []).length) return false;
      const when = new Date(o.savedAt).toLocaleString('pt-BR');
      const ok = await UI.confirm('Recuperar projeto?', `Encontramos um projeto que não foi salvo ("${o.project.name}", de ${when}). Deseja recuperá-lo?`, 'Recuperar', false, 'Descartar');
      if (ok) {
        App.loadProject(o.project, o.filePath);
        App.processAllMedia();
        App.setDirty(true);
        return true;
      }
      window.api.autosaveClear();
    } catch (e) { /* ignora */ }
    return false;
  }

  // ---------- Início ----------
  // ---------- Modo linha de comando (sem janela) ----------
  async function runHeadless() {
    const a = await window.api.headlessArgs();
    const log = (m) => window.api.headlessLog(m);
    try {
      if (!a.render || !a.out) throw new Error('Uso: --render projeto.vedproj --out video.mp4');
      const obj = JSON.parse(await window.api.readFile(a.render));
      App.loadProject(obj, a.render);
      // completa dados de mídia que faltarem (projetos escritos à mão/por script)
      for (const m of App.project.media) {
        if (m.duration === undefined || m.hasAudio === undefined || (m.type !== 'audio' && !m.width)) {
          const info = await window.api.probe(m.path);
          Object.assign(m, { type: m.type || info.type, name: m.name || info.name, duration: info.duration, width: info.width, height: info.height, fps: info.fps, hasAudio: info.hasAudio });
        }
      }
      log('Projeto: ' + App.project.name + ' (' + UI.fmtTime(App.duration(), false) + ')');
      if (a['cortar-silencios']) {
        const p = App.tools.SIL_PRESETS[typeof a['cortar-silencios'] === 'string' ? a['cortar-silencios'] : 'normal'] || App.tools.SIL_PRESETS.normal;
        const targets = App.project.clips.filter((c) => { const m = App.media(c.mediaId); const tr = App.track(c.trackId); return m && m.hasAudio && tr && tr.role !== 'music' && (c.kind === 'video' || c.kind === 'audio'); });
        const ranges = await App.tools.silenceRanges(targets, p);
        App.cutRanges(ranges, App.tools.linkedClips(targets));
        log(ranges.length + ' silêncio(s) cortado(s). Nova duração: ' + UI.fmtTime(App.duration(), false));
      }
      if (a.legendas) {
        log('Transcrevendo…');
        await App.tools.transcribeClips(null, { silent: true, lang: typeof a.idioma === 'string' ? a.idioma : 'pt' });
        const n = App.tools.generateCaptions(typeof a.legendas === 'string' ? a.legendas : 'karaoke');
        log(n + ' legendas geradas.');
      }
      if (a.srt) {
        await window.api.writeFile(a.out.replace(/\.[^.\\/]+$/, '') + '.srt', App.tools.buildSrt());
        log('Legenda .srt salva.');
      }
      if (a.quadros) {
        // --quadros 0.5,2,4 --out pasta/quadro.png  →  quadro-0.5.png, quadro-2.png…
        const s = App.project.settings;
        App.processAllMedia();
        for (const tt of String(a.quadros).split(',').map(Number).filter((x) => x >= 0)) {
          const cv = await App.preview.frameAt(tt, s.width, s.height);
          const f = a.out.replace(/.png$/i, '') + '-' + tt + '.png';
          await window.api.headlessWritePng(f, cv.toDataURL('image/png').split(',')[1]);
          log('Quadro salvo: ' + f);
        }
        return window.api.headlessDone(0, 'Pronto.');
      }
      if (a.salvar) { await window.api.writeFile(a.render, App.serialize()); log('Projeto atualizado.'); }
      const fmt = typeof a.formato === 'string' ? a.formato : (a.out.split('.').pop() || 'mp4').toLowerCase();
      const o = { format: fmt, crf: +a.qualidade || 20, res: +a.resolucao || Math.min(App.project.settings.width, App.project.settings.height), gpu: !!a.gpu, loudnorm: !!a.loudnorm, onlyRange: false, keepDir: !!a['manter-temp'] };
      log('Exportando ' + a.out);
      const res = await App.exporter.exportHeadless(a.out, o);
      if (res.ok) window.api.headlessDone(0, '\nPronto: ' + res.path);
      else window.api.headlessDone(1, '\nErro: ' + (res.error || 'cancelado'));
    } catch (e) {
      window.api.headlessDone(1, 'Erro: ' + ((e && e.message) || e));
    }
  }

  window.addEventListener('DOMContentLoaded', async () => {
    App.headless = new URLSearchParams(location.search).get('headless') === '1';
    App.newProject();
    initTopbar();
    initTransport();
    App.preview.init();
    App.timeline.init();
    App.library.init();
    App.inspector.init();
    initKeys();
    initDrop();
    initResizer();
    initAutosave();
    App.emit('project');
    App.emit('change', { structural: true });
    App.emit('select');
    App.emit('time');
    if (App.headless) return runHeadless();
    // detecta a placa de vídeo em segundo plano (a janela Exportar abre na hora)
    setTimeout(() => window.api.gpuEncoders().catch(() => {}), 4000);
    // procura versão nova em segundo plano (mostra "Atualizar" na barra de cima)
    setTimeout(() => checkUpdate().catch(() => {}), 6000);
    const recovered = await offerRecovery();
    if (!recovered && !localStorage.getItem('seen-help')) {
      localStorage.setItem('seen-help', '1');
      showHelp();
    }
  });
})();
