'use strict';
// Painel esquerdo: biblioteca de mídia, textos prontos, efeitos e elementos.
(function () {
  const G = window.Geometry;
  const M = (App.library = {});
  let root, tab = 'media';

  // ---------- Importação ----------
  App.importFiles = async (paths, place) => {
    if (!paths || !paths.length) return;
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
        const clip = App.addMediaClip(m, { start: place.start + offset, trackId: place.trackId });
        offset = clip.start + clip.duration - place.start;
        App.emit('change', { structural: true });
        App.emit('select');
      }
    }
    if (added.length && !place) UI.toast(added.length === 1 ? 'Arquivo importado. Clique no + ou arraste para a linha do tempo.' : added.length + ' arquivos importados');
    if (tab !== 'media') M.setTab('media');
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
  M.init = () => {
    root = document.getElementById('left-panel');
    const I = UI.icon;
    root.innerHTML = `
      <div class="panel-tabs">
        <button data-tab="media">${I('film', 16)}<span>Mídia</span></button>
        <button data-tab="text">${I('type', 16)}<span>Texto</span></button>
        <button data-tab="effects">${I('wand', 16)}<span>Efeitos</span></button>
        <button data-tab="elements">${I('palette', 16)}<span>Cores</span></button>
      </div>
      <div class="panel-body"></div>`;
    root.querySelector('.panel-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('[data-tab]');
      if (b) M.setTab(b.dataset.tab);
    });
    App.on('media', () => { if (tab === 'media') render(); });
    App.on('project', () => render());
    App.on('select', () => { if (tab === 'effects') render(); });
    M.setTab('media');
  };

  M.setTab = (t) => {
    tab = t;
    root.querySelectorAll('.panel-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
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
  }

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

    body.append(UI.h('h4', { class: 'panel-sub', text: 'Transições' }));
    const tr = [
      { name: 'Surgir (fade de entrada)', fi: 1, fo: null },
      { name: 'Sumir (fade de saída)', fi: null, fo: 1 },
      { name: 'Surgir e sumir', fi: 1, fo: 1 },
      { name: 'Transição rápida', fi: 0.4, fo: 0.4 },
      { name: 'Transição lenta', fi: 2, fo: 2 },
      { name: 'Sem transição', fi: 0, fo: 0 },
    ];
    const list = UI.h('div', { class: 'tr-list' });
    for (const t of tr) {
      const b = UI.h('button', { class: 'tr-item', disabled: !sel, html: UI.icon('blend', 16) + '<span></span>' });
      b.querySelector('span').textContent = t.name;
      b.addEventListener('click', () => {
        const c = App.selected();
        if (!c) return;
        App.checkpoint();
        if (t.fi !== null) c.fadeIn = Math.min(t.fi, c.duration / 2);
        if (t.fo !== null) c.fadeOut = Math.min(t.fo, c.duration / 2);
        App.emit('change', {});
        UI.toast('Transição aplicada');
      });
      list.append(b);
    }
    body.append(list);
    body.append(UI.h('p', { class: 'panel-hint small', text: 'Dica: para uma transição suave entre dois vídeos, coloque o segundo numa faixa acima, sobrepondo um pouco o primeiro, e use "Surgir".' }));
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
