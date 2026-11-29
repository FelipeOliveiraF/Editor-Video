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
      <div class="brand">${I('clapper', 20)}<span>Editor de Vídeo</span></div>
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
      <button class="top-btn" data-act="help" title="Como usar">${I('help', 17)}<span>Ajuda</span></button>
      <button class="btn btn-primary btn-export" data-act="export" title="Exportar vídeo (Ctrl+E)">${I('download', 17)}<span>Exportar</span></button>`;
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      ({ new: newProject, open: openProject, save: () => saveProject(), undo: App.undo, redo: App.redo, export: App.openExport, help: showHelp })[b.dataset.act]();
    });
    const upd = () => {
      bar.querySelector('.pn-text').textContent = App.project.name;
      bar.querySelector('.pn-dirty').style.visibility = App.dirty ? 'visible' : 'hidden';
      bar.querySelector('[data-act="undo"]').disabled = !App.canUndo();
      bar.querySelector('[data-act="redo"]').disabled = !App.canRedo();
      document.title = (App.dirty ? '• ' : '') + App.project.name + ' — Editor de Vídeo';
    };
    App.on('dirty', upd);
    App.on('history', upd);
    App.on('project', upd);
    App.on('change', upd);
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
      if (ctrl && k === 'x') { if (sel) { e.preventDefault(); App.copyClip(sel.id); App.deleteClip(sel.id); } return; }
      if (ctrl && k === 'v') { e.preventDefault(); App.pasteClip(); return; }
      if (ctrl && k === 'd') { e.preventDefault(); if (sel) App.duplicateClip(sel.id); return; }
      if (ctrl && k === 'b') { e.preventDefault(); App.splitAtPlayhead(); return; }
      if (ctrl) return;
      switch (e.key) {
        case ' ': e.preventDefault(); App.play(); break;
        case 's': case 'S': App.splitAtPlayhead(); break;
        case 'Delete': case 'Backspace': if (sel) { e.preventDefault(); App.deleteClip(sel.id, e.shiftKey); } break;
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
    UI.modal({ title: 'Como usar o editor', body, width: 560, buttons: [{ label: 'Entendi', value: true, primary: true }] });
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
  window.addEventListener('DOMContentLoaded', async () => {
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
    const recovered = await offerRecovery();
    if (!recovered && !localStorage.getItem('seen-help')) {
      localStorage.setItem('seen-help', '1');
      showHelp();
    }
  });
})();
