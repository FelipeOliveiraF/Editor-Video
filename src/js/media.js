'use strict';
// Painel esquerdo: biblioteca de mídia, textos prontos, efeitos e elementos.
(function () {
  const G = window.Geometry;
  const M = (App.library = {});
  let root, tab = 'media';

  // ---------- Importação ----------
  App.importFiles = async (paths, place, opts = {}) => {
    if (!paths || !paths.length) return [];
    const added = [];
    let offset = 0;
    for (const p of paths) {
      let m = App.project.media.find((x) => x.path === p);
      if (!m) {
        let info;
        try {
          info = await window.api.probe(p);
        } catch (e) {
          UI.toast(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error', 4500);
          continue;
        }
        App.checkpoint();
        m = { id: App.uid(), path: info.path, name: info.name, type: info.type, duration: info.duration, width: info.width, height: info.height, fps: info.fps, hasAudio: info.hasAudio, size: info.size };
        App.project.media.push(m);
        App.emit('media');
        processMedia(m);
      }
      added.push(m);
      if (place) {
        if (added.length === 1) await App.maybeMatchAspect(m);
        App.checkpoint();
        let trackId = place.trackId;
        if (place.role === 'music' && !trackId) {
          let mt = App.project.tracks.find((t) => t.type === 'audio' && t.role === 'music');
          if (!mt) { mt = App.addTrack('audio'); mt.role = 'music'; mt.name = 'Música'; }
          trackId = mt.id;
        }
        const clip = App.addMediaClip(m, { start: place.start + offset, trackId });
        offset = clip.start + clip.duration - place.start;
        App.emit('change', { structural: true });
        App.emit('select');
      }
    }
    if (opts.quiet) return added;
    if (added.length && !place) UI.toast(added.length === 1 ? 'Arquivo importado. Clique no + ou arraste para a linha do tempo.' : added.length + ' arquivos importados');
    if (tab !== 'media') M.setTab('media');
    return added;
  };

  // Gera miniatura, forma de onda e (se o formato não tocar na prévia) uma cópia leve para a prévia.
  async function processMedia(m) {
    const mc = App.mc(m);
    if (mc.processing || mc.ready) return;
    mc.processing = true;
    try {
      if (!(await window.api.fileExists(m.path))) { mc.missing = true; App.emit('media'); return; }
      mc.missing = false;
      if (m.type === 'image') mc.thumb = m.path;
      else if (m.type === 'video') mc.thumb = await window.api.thumbnail(m.path, m.duration).catch(() => null);
      App.emit('media');
      if (m.hasAudio) { mc.wave = await window.api.waveform(m.path).catch(() => null); App.emit('media'); }
      if (m.hasAudio && !mc.levels) window.api.levels(m.path).then((lv) => { mc.levels = lv; }).catch(() => {});
      if (m.type !== 'image' && !(await canPlay(m))) {
        mc.status = 'proxy';
        App.emit('media');
        try {
          mc.previewPath = await window.api.makeProxy(m.path, m.type);
        } catch (e) {
          UI.toast('Não foi possível preparar a prévia de "' + m.name + '". A exportação ainda deve funcionar.', 'warn', 5000);
        }
      }
      mc.status = 'ready';
      mc.ready = true;
    } finally {
      mc.processing = false;
      App.emit('media');
    }
  }
  App.processAllMedia = () => App.project.media.forEach(processMedia);

  function canPlay(m) {
    return new Promise((resolve) => {
      const el = document.createElement(m.type === 'video' ? 'video' : 'audio');
      let done = false;
      const finish = (v) => { if (done) return; done = true; el.removeAttribute('src'); el.load(); resolve(v); };
      el.preload = 'auto';
      el.muted = true;
      el.addEventListener('loadeddata', () => finish(m.type !== 'video' || el.videoWidth > 0));
      el.addEventListener('error', () => finish(false));
      setTimeout(() => finish(el.readyState >= 1 && (m.type !== 'video' || el.videoWidth > 0)), 8000);
      el.src = App.fileUrl(m.path);
    });
  }

  // Ao adicionar o primeiro vídeo, oferece ajustar o formato do projeto (ex.: vídeo vertical).
  App.maybeMatchAspect = async (m) => {
    if (App.project.clips.length || m.type !== 'video' || !m.width || !m.height) return;
    const s = App.project.settings;
    const mr = m.width / m.height;
    const pr = s.width / s.height;
    if (Math.abs(mr - pr) < 0.05) return;
    const best = App.ASPECTS.reduce((b, a) => (Math.abs(a.w / a.h - mr) < Math.abs(b.w / b.h - mr) ? a : b));
    if (best.id === s.aspect) return;
    const ok = await UI.confirm('Ajustar formato do projeto?', `Este vídeo é ${best.name.toLowerCase()} (${best.id}), mas o projeto está em ${s.aspect}. Quer mudar o projeto para ${best.id}? Você pode mudar depois em "Projeto".`, 'Mudar para ' + best.id, false, 'Manter ' + s.aspect);
    if (ok) {
      App.checkpoint();
      Object.assign(s, { aspect: best.id, width: best.w, height: best.h });
      App.emit('project-settings');
    }
  };

  M.importDialog = async () => {
    const paths = await window.api.openMediaDialog();
    App.importFiles(paths);
  };

  async function removeMedia(m) {
    const n = App.project.clips.filter((c) => c.mediaId === m.id).length;
    if (n && !(await UI.confirm('Remover do projeto', `"${m.name}" está sendo usado em ${n} clipe(s) na linha do tempo, que também serão removidos.`, 'Remover', true))) return;
    App.checkpoint();
    App.project.clips = App.project.clips.filter((c) => c.mediaId !== m.id);
    App.project.media = App.project.media.filter((x) => x.id !== m.id);
    if (App.selectedId && !App.clip(App.selectedId)) App.selectedId = null;
    App.emit('media');
    App.emit('change', { structural: true });
    App.emit('select');
  }

  async function addToTimeline(m) {
    await App.maybeMatchAspect(m);
    App.checkpoint();
    const c = App.addMediaClip(m);
    App.emit('change', { structural: true });
    App.emit('select');
    App.seek(c.start);
    App.timeline.scrollToTime(c.start);
  }

  // ---------- Renderização ----------
  // [id, ícone, nome curto na barra lateral, título do painel]
  const TABS = [
    ['media', 'film', 'Mídia', 'Mídia do projeto'],
    ['templates', 'layout', 'Modelos', 'React e modelos'],
    ['text', 'type', 'Texto', 'Textos e títulos'],
    ['effects', 'wand', 'Efeitos', 'Efeitos e transições'],
    ['sounds', 'note', 'Sons', 'Músicas e efeitos sonoros'],
    ['speech', 'captions', 'Falas', 'Falas e legendas'],
    ['elements', 'palette', 'Cores', 'Fundos de cor'],
  ];
  M.init = () => {
    root = document.getElementById('left-panel');
    const I = UI.icon;
    const rail = document.getElementById('rail');
    rail.innerHTML = TABS.map(([id, ic, name]) => `<button data-tab="${id}" title="${name}">${I(ic, 20)}<span>${name}</span></button>`).join('');
    rail.addEventListener('click', (e) => {
      const b = e.target.closest('[data-tab]');
      if (!b) return;
      // clicar na aba aberta recolhe o painel; clicar de novo abre
      if (b.dataset.tab === tab && !document.body.classList.contains('left-collapsed')) M.collapse(true);
      else { M.collapse(false); M.setTab(b.dataset.tab); }
    });
    root.innerHTML = `
      <div class="lp-head"><h2 class="lp-title"></h2><button class="icon-btn sm lp-close" title="Recolher painel">${I('chevronLeft', 16)}</button></div>
      <div class="panel-body"></div>`;
    root.querySelector('.lp-close').addEventListener('click', () => M.collapse(true));
    M.collapse(localStorage.getItem('left-collapsed') === '1');
    App.on('media', () => { if (tab === 'media') render(); });
    App.on('project', () => render());
    App.on('select', () => { if (tab === 'effects') render(); });
    App.on('transcripts', () => { if (tab === 'speech') render(); });
    App.on('change', (d) => { if ((tab === 'speech' || tab === 'templates') && d && d.structural) render(); });
    M.setTab('media');
  };

  M.collapse = (on) => {
    document.body.classList.toggle('left-collapsed', on);
    localStorage.setItem('left-collapsed', on ? '1' : '0');
    if (App.preview && App.preview.fit) requestAnimationFrame(() => App.preview.fit());
  };
  M.setTab = (t) => {
    tab = t;
    document.querySelectorAll('#rail button').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
    const def = TABS.find((x) => x[0] === t);
    root.querySelector('.lp-title').textContent = def ? def[3] : '';
    render();
  };

  function render() {
    if (!App.project) return;
    const body = root.querySelector('.panel-body');
    body.innerHTML = '';
    if (tab === 'media') renderMedia(body);
    if (tab === 'text') renderText(body);
    if (tab === 'effects') renderEffects(body);
    if (tab === 'elements') renderElements(body);
    if (tab === 'templates') renderTemplates(body);
    if (tab === 'sounds') renderSounds(body);
    if (tab === 'speech') App.tools.renderSpeechPanel(body);
  }
  M.render = () => render();
  M.tab = () => tab;

  function renderMedia(body) {
    const I = UI.icon;
    const imp = UI.h('button', { class: 'import-zone', html: `${I('upload', 26)}<b>Importar mídia</b><small>Vídeos, fotos e músicas — ou arraste os arquivos para a janela</small>`, onclick: M.importDialog });
    body.append(imp);
    const list = App.project.media;
    if (!list.length) return;
    const grid = UI.h('div', { class: 'media-grid' });
    for (const m of list) {
      const mc = App.mc(m);
      const used = App.project.clips.some((c) => c.mediaId === m.id);
      const card = UI.h('div', { class: 'media-card' + (mc.missing ? ' missing' : ''), draggable: 'true', title: m.name + (mc.missing ? '\n(arquivo não encontrado)' : '') });
      const thumb = UI.h('div', { class: 'mc-thumb type-' + m.type });
      if (mc.thumb) thumb.style.backgroundImage = `url("${App.fileUrl(mc.thumb)}")`;
      else if (m.type === 'audio' && mc.wave) thumb.append(UI.h('img', { class: 'mc-wave', src: App.fileUrl(mc.wave) }));
      else thumb.innerHTML = I(m.type === 'audio' ? 'music' : m.type === 'image' ? 'image' : 'film', 28);
      if (m.type === 'audio' && mc.wave) thumb.prepend(UI.h('span', { class: 'mc-audio-ic', html: I('music', 16) }));
      if (m.type !== 'image') thumb.append(UI.h('span', { class: 'mc-dur', text: UI.fmtDuration(m.duration) }));
      if (mc.missing) thumb.append(UI.h('span', { class: 'mc-status error', text: 'Arquivo não encontrado' }));
      else if (mc.status === 'proxy') thumb.append(UI.h('span', { class: 'mc-status', text: 'Preparando prévia…' }));
      if (used) thumb.append(UI.h('span', { class: 'mc-used', title: 'Em uso na linha do tempo', html: I('check', 12) }));
      const add = UI.h('button', { class: 'mc-add', title: 'Adicionar ao final da linha do tempo', html: I('plus', 18), onclick: (e) => { e.stopPropagation(); addToTimeline(m); } });
      thumb.append(add);
      card.append(thumb, UI.h('div', { class: 'mc-name', text: m.name }));
      card.addEventListener('dblclick', () => addToTimeline(m));
      card.addEventListener('dragstart', (e) => { e.dataTransfer.setData('application/x-media-id', m.id); e.dataTransfer.effectAllowed = 'copy'; });
      card.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        UI.contextMenu(e.clientX, e.clientY, [
          { label: 'Adicionar à linha do tempo', icon: 'plus', action: () => addToTimeline(m) },
          { label: 'Mostrar na pasta', icon: 'folder', action: () => window.api.showInFolder(m.path) },
          '-',
          { label: 'Remover do projeto', icon: 'trash', danger: true, action: () => removeMedia(m) },
        ]);
      });
      grid.append(card);
    }
    body.append(grid);
  }

  function textStyleCss(t) {
    const shadow = t.shadow ? `0 2px ${Math.max(2, t.shadowBlur / 3)}px ${t.shadowColor}` : 'none';
    return `font-family:"${t.font}",Arial;font-weight:${t.bold ? 700 : 400};font-style:${t.italic ? 'italic' : 'normal'};color:${t.color};text-shadow:${shadow};${t.stroke ? `-webkit-text-stroke:${Math.min(2, t.stroke / 3)}px ${t.strokeColor};paint-order:stroke fill;` : ''}${t.bg ? `background:${hexA(t.bgColor, t.bgOpacity)};padding:2px 8px;border-radius:4px;` : ''}`;
  }
  function hexA(hex, a) {
    const v = parseInt(hex.slice(1), 16);
    return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a})`;
  }

  function renderText(body) {
    body.append(UI.h('p', { class: 'panel-hint', text: 'Clique para adicionar no ponto do cursor, ou arraste para a linha do tempo. Depois edite o texto no painel da direita.' }));
    const grid = UI.h('div', { class: 'text-grid' });
    App.TEXT_PRESETS.forEach((p, i) => {
      const t = Object.assign(App.defaultText(), p.text);
      const card = UI.h('button', { class: 'text-card', draggable: 'true', title: 'Adicionar "' + p.name + '"' });
      const sample = UI.h('span', { class: 'tc-sample' });
      sample.style.cssText = textStyleCss(t) + `font-size:${Math.max(13, Math.min(26, t.size / 5))}px`;
      sample.textContent = p.text.content.split('\n')[0];
      card.append(sample, UI.h('small', { text: p.name }));
      card.addEventListener('click', () => {
        App.checkpoint();
        App.addTextClip(p);
        App.emit('change', { structural: true });
        App.emit('select');
      });
      card.addEventListener('dragstart', (e) => { e.dataTransfer.setData('application/x-text-preset', String(i)); });
      grid.append(card);
    });
    body.append(grid);
  }

  function renderEffects(body) {
    const sel = App.selected();
    const visual = sel && (sel.kind === 'video' || sel.kind === 'image');
    const hint = sel ? (visual ? 'Aplicando em: ' + App.clipLabel(sel) : 'Filtros só funcionam em vídeos e fotos. Transições funcionam em qualquer clipe.') : 'Selecione um clipe na linha do tempo e clique num efeito para aplicar.';
    body.append(UI.h('p', { class: 'panel-hint' + (sel ? ' ok' : ''), text: hint }));

    body.append(UI.h('h4', { class: 'panel-sub', text: 'Filtros de cor' }));
    const grid = UI.h('div', { class: 'fx-grid' });
    for (const p of G.FILTER_PRESETS) {
      const f = Object.assign(G.defaultFilters(), p.f);
      const card = UI.h('button', { class: 'fx-card', disabled: !visual });
      const sw = UI.h('span', { class: 'fx-swatch' });
      sw.style.filter = G.cssFilter(f, 108);
      card.append(sw, UI.h('small', { text: p.name }));
      card.addEventListener('click', () => {
        const c = App.selected();
        if (!c) return;
        App.checkpoint();
        c.filters = Object.assign(G.defaultFilters(), p.f);
        App.emit('change', {});
        UI.toast('Filtro "' + p.name + '" aplicado');
      });
      grid.append(card);
    }
    body.append(grid);

    body.append(UI.h('h4', { class: 'panel-sub', text: 'Transições entre clipes' }));
    const canTr = sel && sel.kind !== 'audio' && sel.kind !== 'text';
    const tl = UI.h('div', { class: 'tr-grid' });
    for (const t of G.TRANSITIONS) {
      const b = UI.h('button', { class: 'tr-card tr-' + t.id, disabled: !canTr, title: t.name, html: '<span class="tr-ico"></span><small></small>' });
      b.querySelector('small').textContent = t.name;
      b.addEventListener('click', () => {
        const c = App.selected();
        if (!c) return;
        App.checkpoint();
        c.transition = t.id === 'none' ? null : { type: t.id, duration: Math.min(c.duration * 0.9, (c.transition && c.transition.duration) || 0.6) };
        App.emit('change', {});
        UI.toast(t.id === 'none' ? 'Transição removida' : 'Transição "' + t.name + '" na entrada do clipe');
      });
      tl.append(b);
    }
    body.append(tl);
    body.append(UI.h('p', { class: 'panel-hint small', text: 'A transição fica no começo do clipe selecionado e mistura com o clipe encostado antes dele na mesma faixa.' }));

    body.append(UI.h('h4', { class: 'panel-sub', text: 'Movimento (vídeos e fotos)' }));
    const mv = UI.h('div', { class: 'chip-row' });
    for (const p of App.MOTION_PRESETS) {
      mv.append(UI.h('button', { class: 'chip', disabled: !visual, text: p.name, onclick: () => {
        const c = App.selected();
        if (!c) return;
        App.checkpoint();
        c.keyframes = c.keyframes || {};
        for (const k of ['scale', 'x', 'y', 'rotation']) delete c.keyframes[k];
        Object.assign(c.keyframes, p.apply(c));
        App.emit('change', {});
        UI.toast('Movimento "' + p.name + '" aplicado');
      } }));
    }
    body.append(mv);

    body.append(UI.h('h4', { class: 'panel-sub', text: 'Surgir e sumir' }));
    const tr = [
      { name: 'Surgir', fi: 1, fo: null }, { name: 'Sumir', fi: null, fo: 1 }, { name: 'Surgir e sumir', fi: 1, fo: 1 }, { name: 'Sem fades', fi: 0, fo: 0 },
    ];
    const list = UI.h('div', { class: 'chip-row' });
    for (const t of tr) {
      list.append(UI.h('button', { class: 'chip', disabled: !sel, text: t.name, onclick: () => {
        const c = App.selected();
        if (!c) return;
        App.checkpoint();
        if (t.fi !== null) c.fadeIn = Math.min(t.fi, c.duration / 2);
        if (t.fo !== null) c.fadeOut = Math.min(t.fo, c.duration / 2);
        App.emit('change', {});
      } }));
    }
    body.append(list);
  }

  function renderTemplates(body) {
    App.react.renderPanel(body);
    body.append(UI.h('div', { class: 'panel-sub', text: 'Elementos animados' }));
    body.append(UI.h('p', { class: 'panel-hint', text: 'Elementos prontos e animados. Clique para colocar no cursor (a abertura vai para o início e a tela final para o fim) ou arraste para a linha do tempo.' }));
    const grid = UI.h('div', { class: 'tpl-grid' });
    for (const t of App.templates.list) {
      const card = UI.h('button', { class: 'tpl-card', draggable: 'true', html: `<span class="tpl-ic">${UI.icon(t.icon, 22)}</span><b></b><small></small>` });
      card.querySelector('b').textContent = t.name;
      card.querySelector('small').textContent = t.desc;
      card.addEventListener('click', () => App.templates.insert(t.id));
      card.addEventListener('dragstart', (e) => e.dataTransfer.setData('application/x-template', t.id));
      grid.append(card);
    }
    body.append(grid);
  }

  let soundCache = null;
  let player = null;
  function previewSound(p, btn) {
    if (player) { player.pause(); if (player.btn) player.btn.innerHTML = UI.icon('play', 14); }
    if (player && player.src === App.fileUrl(p)) { player = null; return; }
    player = new Audio(App.fileUrl(p));
    player.btn = btn;
    btn.innerHTML = UI.icon('pause', 14);
    player.onended = () => { btn.innerHTML = UI.icon('play', 14); player = null; };
    player.play().catch(() => {});
  }
  function soundRow(item) {
    const row = UI.h('div', { class: 'snd-row', draggable: 'true', title: item.path });
    const play = UI.h('button', { class: 'icon-btn sm', title: 'Ouvir', html: UI.icon('play', 14) });
    play.addEventListener('click', () => previewSound(item.path, play));
    const add = UI.h('button', { class: 'icon-btn sm', title: 'Colocar no cursor', html: UI.icon('plus', 15) });
    add.addEventListener('click', () => App.importFiles([item.path], { start: App.time, trackId: item.kind === 'music' ? (App.project.tracks.find((t) => t.role === 'music') || {}).id : undefined, role: item.kind === 'music' ? 'music' : null }));
    row.append(play, UI.h('span', { class: 'snd-name', text: item.name }), add);
    row.addEventListener('dragstart', (e) => e.dataTransfer.setData('application/x-sound', item.path));
    return row;
  }
  async function renderSounds(body) {
    body.append(UI.h('p', { class: 'panel-hint', text: 'Efeitos sonoros e trilhas criados pelo próprio editor — livres de direitos autorais. Clique em ▶ para ouvir e em + para colocar no cursor.' }));
    const box = UI.h('div', { class: 'snd-list', html: '<p class="hint">Preparando os sons…</p>' });
    body.append(box);
    if (!soundCache) soundCache = await window.api.soundLibrary().catch(() => []);
    if (tab !== 'sounds') return;
    box.innerHTML = '';
    box.append(UI.h('h4', { class: 'panel-sub', text: 'Efeitos sonoros' }));
    soundCache.filter((x) => x.kind === 'sfx').forEach((x) => box.append(soundRow(x)));
    box.append(UI.h('h4', { class: 'panel-sub', text: 'Trilhas de fundo' }));
    soundCache.filter((x) => x.kind === 'music').forEach((x) => box.append(soundRow(x)));

    body.append(UI.h('h4', { class: 'panel-sub', text: 'Minha pasta de músicas' }));
    const folder = localStorage.getItem('music-folder');
    const pick = UI.h('button', { class: 'btn sm', html: UI.icon('folder', 15) + '<span>' + (folder ? 'Trocar pasta' : 'Escolher pasta com músicas') + '</span>' });
    pick.addEventListener('click', async () => {
      const d = await window.api.openFileDialog({ title: 'Pasta com suas músicas', folder: true });
      if (d) { localStorage.setItem('music-folder', d); render(); }
    });
    body.append(pick);
    if (folder) {
      body.append(UI.h('p', { class: 'hint', text: folder }));
      const search = UI.h('input', { type: 'search', class: 'text-input', placeholder: 'Buscar música…' });
      const list = UI.h('div', { class: 'snd-list' });
      body.append(search, list);
      const files = await window.api.scanAudioFolder(folder).catch(() => []);
      const draw = () => {
        list.innerHTML = '';
        const q = search.value.trim().toLowerCase();
        const f = files.filter((x) => !q || x.name.toLowerCase().includes(q) || x.folder.toLowerCase().includes(q)).slice(0, 300);
        if (!f.length) list.append(UI.h('p', { class: 'hint', text: files.length ? 'Nada encontrado.' : 'Nenhum arquivo de áudio nessa pasta.' }));
        f.forEach((x) => list.append(soundRow({ name: (x.folder ? x.folder + ' / ' : '') + x.name.replace(/\.[^.]+$/, ''), path: x.path, kind: 'music' })));
      };
      search.addEventListener('input', draw);
      draw();
    }
    const yt = UI.h('button', { class: 'btn sm ghost', html: UI.icon('globe', 15) + '<span>Músicas grátis: Biblioteca de áudio do YouTube</span>' });
    yt.addEventListener('click', () => window.api.openExternal('https://studio.youtube.com/channel/UC/music'));
    body.append(yt, UI.h('p', { class: 'panel-hint small', text: 'Baixe músicas da biblioteca do YouTube (ou de onde preferir) para a sua pasta, e elas aparecem aqui.' }));
  }

  function renderElements(body) {
    body.append(UI.h('p', { class: 'panel-hint', text: 'Fundos de cor sólida. Úteis para telas de abertura, encerramento e atrás de textos.' }));
    const grid = UI.h('div', { class: 'color-grid' });
    const add = (color) => {
      App.checkpoint();
      App.addColorClip(color);
      App.emit('change', { structural: true });
      App.emit('select');
    };
    for (const c of App.COLORS) {
      const b = UI.h('button', { class: 'color-chip', draggable: 'true', title: c, style: { background: c } });
      b.addEventListener('click', () => add(c));
      b.addEventListener('dragstart', (e) => e.dataTransfer.setData('application/x-color', c));
      grid.append(b);
    }
    body.append(grid);
    const custom = UI.h('label', { class: 'btn custom-color', html: UI.icon('palette', 16) + '<span>Cor personalizada…</span>' });
    const inp = UI.h('input', { type: 'color', value: '#7c5cff' });
    inp.addEventListener('change', () => add(inp.value));
    custom.append(inp);
    body.append(custom);
  }
})();
