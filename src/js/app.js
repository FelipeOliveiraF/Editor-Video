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
    App.home.hide();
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
      addRecent(p);
      App.home.hide();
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
      addRecent(p);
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
      <nav class="tb-menus">
        <button class="menu-btn" data-act="menu-file">Arquivo</button>
        <button class="menu-btn" data-act="menu-create">Criar</button>
        <button class="menu-btn" data-act="menu-view">Exibir</button>
        <button class="menu-btn" data-act="help">Ajuda</button>
      </nav>
      <div class="tb-spacer"></div>
      <div class="tb-center">
        <button class="icon-btn" data-act="undo" title="Desfazer (Ctrl+Z)">${I('undo', 17)}</button>
        <div class="project-name" title="Clique para renomear o projeto"><span class="pn-text"></span><span class="pn-dirty" title="Alterações não salvas">●</span></div>
        <button class="icon-btn" data-act="redo" title="Refazer (Ctrl+Y)">${I('redo', 17)}</button>
      </div>
      <div class="tb-spacer"></div>
      <div class="tb-right">
        <button class="top-btn upd-pill" data-act="about" title="Tem versão nova do editor">${I('download', 15)}<span>Atualizar</span></button>
        <button class="icon-btn q-btn" data-act="queue" title="Fila de exportação">${I('list', 18)}<span class="q-badge"></span></button>
        <button class="icon-btn" data-act="toggle-right" title="Mostrar ou esconder o painel de ajustes">${I('sliders', 18)}</button>
        <button class="btn btn-rec" data-act="record" title="Gravar tela, webcam, React ou narração"><span class="rec-dot-ic"></span><span class="rec-label">Gravar</span></button>
        <button class="btn btn-primary btn-export" data-act="export" title="Exportar vídeo (Ctrl+E)">${I('download', 16)}<span>Exportar</span></button>
      </div>`;
    const menuAt = (btn, items) => { const r = btn.getBoundingClientRect(); UI.contextMenu(r.left, r.bottom + 4, items); };
    const menus = {
      'menu-file': () => [
        { label: 'Início', icon: 'star', action: () => App.home.show() },
        '-',
        { label: 'Novo projeto', icon: 'plus', shortcut: 'Ctrl+N', action: newProject },
        { label: 'Abrir projeto…', icon: 'folder', shortcut: 'Ctrl+O', action: openProject },
        ...recentItems(),
        '-',
        { label: 'Salvar', icon: 'save', shortcut: 'Ctrl+S', action: () => saveProject() },
        { label: 'Salvar como…', icon: 'save', action: () => saveProject(true) },
        '-',
        { label: 'Exportar vídeo…', icon: 'download', shortcut: 'Ctrl+E', action: App.openExport },
        { label: 'Fila de exportação', icon: 'list', action: App.exporter.showQueue },
      ],
      'menu-create': () => [
        { label: 'Gravar React', icon: 'record', action: () => App.tools.recordDialog('react') },
        { label: 'Montar React com vídeos prontos', icon: 'film', action: () => App.react.dialog() },
        { label: 'Gravar tela, webcam ou narração', icon: 'mic', action: () => App.tools.recordDialog() },
        '-',
        { label: 'Legendas automáticas', icon: 'captions', action: () => App.tools.captionsDialog() },
        { label: 'Cortar silêncios', icon: 'wand', action: () => App.tools.silenceDialog() },
        '-',
        { label: 'Thumbnail', icon: 'image', action: App.tools.thumbnail },
        { label: 'Short a partir do trecho marcado', icon: 'smartphone', action: App.tools.makeShort },
        { label: 'Capítulos para a descrição', icon: 'flag', action: App.tools.copyChapters },
      ],
      'menu-view': () => [
        { label: (document.body.classList.contains('left-collapsed') ? 'Mostrar' : 'Esconder') + ' o painel da esquerda', icon: 'layout', action: () => App.library.collapse(!document.body.classList.contains('left-collapsed')) },
        { label: (document.body.classList.contains('right-collapsed') ? 'Mostrar' : 'Esconder') + ' o painel de ajustes', icon: 'sliders', action: () => setRight(!document.body.classList.contains('right-collapsed')) },
        { label: 'Tela cheia da prévia', icon: 'maximize', action: () => document.querySelector('#transport [data-act="full"]').click() },
        '-',
        { label: 'Voltar ao tamanho padrão dos painéis', icon: 'reset', action: resetLayout },
      ],
    };
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      if (menus[b.dataset.act]) return menuAt(b, menus[b.dataset.act]());
      ({ new: newProject, open: openProject, save: () => saveProject(), undo: App.undo, redo: App.redo, export: App.openExport, help: showHelp, about: showAbout, record: App.tools.recordDialog, queue: App.exporter.showQueue, 'toggle-right': () => setRight(!document.body.classList.contains('right-collapsed')) })[b.dataset.act]();
    });
    // renomear o projeto clicando no nome
    const pn = bar.querySelector('.project-name');
    pn.addEventListener('click', () => {
      if (pn.querySelector('input')) return;
      const txt = pn.querySelector('.pn-text');
      const inp = UI.h('input', { class: 'pn-input', value: App.project.name, maxlength: '80' });
      txt.style.display = 'none';
      pn.prepend(inp);
      inp.focus(); inp.select();
      const done = (ok) => {
        const v = inp.value.trim();
        inp.remove(); txt.style.display = '';
        if (ok && v && v !== App.project.name) { App.checkpoint(); App.project.name = v; App.setDirty(true); App.emit('dirty'); }
      };
      inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); });
      inp.addEventListener('blur', () => done(true));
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

  // ---------- Projetos recentes ----------
  const recents = () => { try { return JSON.parse(localStorage.getItem('recent-projects') || '[]'); } catch (e) { return []; } };
  function addRecent(path) {
    if (!path) return;
    const list = recents().filter((r) => r.path !== path);
    list.unshift({ path, name: App.project.name, t: Date.now() });
    localStorage.setItem('recent-projects', JSON.stringify(list.slice(0, 12)));
  }
  App.recents = recents;
  function recentItems() {
    const list = recents().slice(0, 5);
    if (!list.length) return [];
    return ['-', ...list.map((r) => ({ label: r.name, icon: 'film', action: () => openPath(r.path) }))];
  }
  async function openPath(p) {
    if (!(await confirmDiscard())) return false;
    try {
      const obj = JSON.parse(await window.api.readFile(p));
      App.loadProject(obj, p);
      App.processAllMedia();
      window.api.autosaveClear();
      addRecent(p);
      App.home.hide();
      UI.toast('Projeto aberto');
      return true;
    } catch (e) {
      UI.toast('Não foi possível abrir este projeto. O arquivo foi movido ou apagado?', 'error', 5000);
      localStorage.setItem('recent-projects', JSON.stringify(recents().filter((r) => r.path !== p)));
      return false;
    }
  }
  App.openPath = openPath;

  // ---------- Tela inicial ----------
  function ago(t) {
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return 'agora';
    if (m < 60) return 'há ' + m + ' min';
    const h = Math.round(m / 60);
    if (h < 24) return 'há ' + h + ' h';
    const d = Math.round(h / 24);
    if (d === 1) return 'ontem';
    if (d < 30) return 'há ' + d + ' dias';
    return new Date(t).toLocaleDateString('pt-BR');
  }
  const home = {
    show() {
      const el = $('#home');
      const list = recents();
      el.innerHTML = `
        <div class="home-wrap">
          <div class="home-top">
            <div class="home-brand"><span class="brand-mark big"></span><div>Editor Felipe<small class="home-ver"></small></div></div>
            ${App.project && (App.project.clips || []).length ? `<button class="btn" data-h="back">${I('chevronLeft', 15)}<span>Voltar ao projeto aberto</span></button>` : ''}
          </div>
          <h2 class="home-h">Começar</h2>
          <div class="home-start">
            <button class="hs-card main" data-h="new"><div class="hs-ill">${I('plus', 30)}</div><div><b>Novo projeto</b><span>Comece do zero e arraste seus vídeos para dentro.</span></div></button>
            <button class="hs-card" data-h="rec-react"><div class="hs-ill">${I('record', 26)}</div><div><b>Gravar React</b><span>Tela e webcam juntas, já no layout.</span></div></button>
            <button class="hs-card" data-h="build-react"><div class="hs-ill">${I('film', 26)}</div><div><b>Montar React</b><span>Junte um vídeo e uma gravação sua que já existem.</span></div></button>
            <button class="hs-card" data-h="open"><div class="hs-ill">${I('folder', 26)}</div><div><b>Abrir projeto</b><span>Um arquivo .vedproj salvo antes.</span></div></button>
          </div>
          <div class="home-cols">
            <section>
              <h2 class="home-h">Projetos recentes</h2>
              ${list.length ? '<div class="recent-list"></div>' : '<p class="recent-empty">Nenhum projeto salvo ainda. Quando você salvar um projeto, ele aparece aqui para abrir com um clique.</p>'}
            </section>
            <aside class="home-side">
              <h2 class="home-h">Atalhos que poupam tempo</h2>
              <div class="tip"><b>Cortar no ponto</b>Pare a agulha onde quer cortar e aperte <kbd>S</kbd>.</div>
              <div class="tip"><b>Tirar os silêncios</b>Em Criar › Cortar silêncios, as pausas somem sozinhas.</div>
              <div class="tip"><b>Mudar o React na hora</b>Na prévia, arraste a câmera e puxe um canto para aumentar.</div>
            </aside>
          </div>
          <div class="home-foot"><span class="home-ver2"></span><button data-h="about">Sobre e atualizações</button><button data-h="help">Como usar</button></div>
        </div>`;
      const rl = el.querySelector('.recent-list');
      if (rl) for (const r of list) {
        const row = UI.h('button', { class: 'recent-row', title: r.path });
        row.innerHTML = `${I('film', 18)}<div style="min-width:0"><div class="rr-name"></div><div class="rr-path"></div></div><span class="rr-when">${ago(r.t)}</span>`;
        row.querySelector('.rr-name').textContent = r.name;
        row.querySelector('.rr-path').textContent = r.path;
        row.addEventListener('click', () => openPath(r.path));
        rl.append(row);
      }
      window.api.appInfo().then((i) => { el.querySelector('.home-ver').textContent = 'Versão ' + i.version; }).catch(() => {});
      el.onclick = async (e) => {
        const b = e.target.closest('[data-h]');
        if (!b) return;
        const a = b.dataset.h;
        if (a === 'back') return home.hide();
        if (a === 'new') { if (await confirmDiscard()) { App.newProject(); window.api.autosaveClear(); home.hide(); } return; }
        if (a === 'open') return openProject();
        if (a === 'rec-react') { home.hide(); return App.tools.recordDialog('react'); }
        if (a === 'build-react') { home.hide(); return App.react.dialog(); }
        if (a === 'about') return showAbout();
        if (a === 'help') return showHelp();
      };
      document.body.classList.add('show-home');
    },
    hide() { document.body.classList.remove('show-home'); },
    visible: () => document.body.classList.contains('show-home'),
  };
  App.home = home;

  // ---------- Painéis: larguras e recolher ----------
  function setRight(on) {
    document.body.classList.toggle('right-collapsed', on);
    localStorage.setItem('right-collapsed', on ? '1' : '0');
    requestAnimationFrame(() => App.preview.fit());
  }
  App.setRightCollapsed = setRight;
  function resetLayout() {
    for (const k of ['lp-w', 'ins-w', 'tl-h']) { localStorage.removeItem(k === 'tl-h' ? 'tl-height' : k); document.documentElement.style.removeProperty('--' + k); }
    App.library.collapse(false);
    setRight(false);
  }
  function initSplits() {
    const root = document.documentElement;
    for (const k of ['lp-w', 'ins-w']) { const v = +localStorage.getItem(k); if (v) root.style.setProperty('--' + k, v + 'px'); }
    if (localStorage.getItem('right-collapsed') === '1') document.body.classList.add('right-collapsed');
    document.querySelectorAll('.vsplit').forEach((sp) => {
      const left = sp.dataset.side === 'left';
      const panel = left ? $('#left-panel') : $('#inspector');
      const key = left ? 'lp-w' : 'ins-w';
      sp.addEventListener('dblclick', () => { root.style.removeProperty('--' + key); localStorage.removeItem(key); App.preview.fit(); });
      sp.addEventListener('pointerdown', (e) => {
        sp.setPointerCapture(e.pointerId);
        sp.classList.add('dragging');
        const x0 = e.clientX;
        const w0 = panel.getBoundingClientRect().width;
        const move = (ev) => {
          const d = left ? ev.clientX - x0 : x0 - ev.clientX;
          const w = Math.max(240, Math.min(560, w0 + d));
          root.style.setProperty('--' + key, w + 'px');
          App.preview.fit();
        };
        const up = () => {
          sp.classList.remove('dragging');
          sp.removeEventListener('pointermove', move);
          sp.removeEventListener('pointerup', up);
          localStorage.setItem(key, Math.round(panel.getBoundingClientRect().width));
        };
        sp.addEventListener('pointermove', move);
        sp.addEventListener('pointerup', up);
      });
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
      if (home.visible()) { if (e.key === 'Escape' && (App.project.clips || []).length) home.hide(); if (!((e.ctrlKey || e.metaKey) && 'no'.includes(e.key.toLowerCase()))) return; }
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
    initSplits();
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
    // ao trazer vídeos para dentro (arrastar, gravar, montar React), a tela inicial sai da frente
    App.on('media', () => { if ((App.project.media || []).length) home.hide(); });
    const recovered = await offerRecovery();
    if (!recovered) home.show();
    if (!recovered && !localStorage.getItem('seen-help')) {
      localStorage.setItem('seen-help', '1');
      showHelp();
    }
  });
})();
