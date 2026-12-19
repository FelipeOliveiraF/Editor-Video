'use strict';
// Linha do tempo: faixas, clipes, régua, marcadores, cursor, arrastar/aparar/dividir.
(function () {
  const G = window.Geometry;
  const HEADER_W = 168;
  const TRACK_H = { video: 66, audio: 50 };
  const TL = (App.timeline = {});
  let scroller, content, rowsEl, ruler, rctx, playhead, snapLine, zoomSlider, marquee;
  let renderQueued = false;
  let op = null; // operação de arrastar em andamento

  const tFromClientX = (clientX) => {
    const r = scroller.getBoundingClientRect();
    return (clientX - r.left + scroller.scrollLeft - HEADER_W) / App.zoom;
  };

  TL.init = () => {
    const root = document.getElementById('timeline');
    const I = UI.icon;
    root.innerHTML = `
      <div class="tl-toolbar">
        <div class="tb-group">
          <button class="tool-btn" data-act="split" title="Dividir no cursor (S)">${I('scissors')}<span>Dividir</span></button>
          <button class="tool-btn" data-act="delete" title="Excluir (Delete) — Shift+Delete fecha o espaço">${I('trash')}<span>Excluir</span></button>
          <button class="tool-btn" data-act="duplicate" title="Duplicar (Ctrl+D)">${I('copy')}<span>Duplicar</span></button>
          <button class="tool-btn" data-act="detach" title="Separar o áudio do vídeo">${I('unlink')}<span>Separar áudio</span></button>
        </div>
        <div class="tb-group">
          <button class="tool-btn" data-act="silence" title="Cortar os silêncios automaticamente">${I('wand')}<span>Cortar silêncios</span></button>
          <button class="tool-btn" data-act="marker" title="Adicionar marcador/capítulo no cursor (M)">${I('flag')}<span>Marcador</span></button>
        </div>
        <div class="tb-group">
          <button class="tool-btn" data-act="add-video-track" title="Adicionar faixa de vídeo">${I('plus')}<span>Faixa de vídeo</span></button>
          <button class="tool-btn" data-act="add-audio-track" title="Adicionar faixa de áudio">${I('plus')}<span>Faixa de áudio</span></button>
        </div>
        <div class="tb-spacer"></div>
        <div class="tb-group">
          <button class="tool-btn toggle" data-act="magnetic" title="Linha do tempo magnética: na faixa principal os clipes ficam sempre encostados, sem buracos">${I('rows')}<span>Magnética</span></button>
          <button class="tool-btn toggle" data-act="snap" title="Ímã: encaixar clipes uns nos outros">${I('magnet')}<span>Ímã</span></button>
          <button class="icon-btn" data-act="zoom-out" title="Diminuir zoom (-)">${I('zoomOut')}</button>
          <input type="range" class="zoom-slider" min="0" max="100" step="1" title="Zoom da linha do tempo">
          <button class="icon-btn" data-act="zoom-in" title="Aumentar zoom (+)">${I('zoomIn')}</button>
          <button class="icon-btn" data-act="zoom-fit" title="Ver o projeto inteiro">${I('fit')}</button>
        </div>
      </div>
      <div class="tl-scroll">
        <div class="tl-content">
          <div class="tl-ruler-row"><div class="tl-corner"></div><canvas class="tl-ruler"></canvas></div>
          <div class="tl-rows"></div>
          <div class="tl-playhead"><div class="tl-playhead-knob"></div></div>
          <div class="tl-snapline"></div>
          <div class="tl-marquee"></div>
        </div>
      </div>`;
    scroller = root.querySelector('.tl-scroll');
    content = root.querySelector('.tl-content');
    rowsEl = root.querySelector('.tl-rows');
    ruler = root.querySelector('.tl-ruler');
    rctx = ruler.getContext('2d');
    playhead = root.querySelector('.tl-playhead');
    snapLine = root.querySelector('.tl-snapline');
    marquee = root.querySelector('.tl-marquee');
    zoomSlider = root.querySelector('.zoom-slider');

    root.querySelector('.tl-toolbar').addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      TL.action(b.dataset.act);
    });
    zoomSlider.addEventListener('input', () => setZoom(sliderToZoom(+zoomSlider.value)));

    scroller.addEventListener('scroll', drawRuler);
    scroller.addEventListener('wheel', (e) => {
      if (e.ctrlKey) {
        e.preventDefault();
        const t = tFromClientX(e.clientX);
        const before = e.clientX - scroller.getBoundingClientRect().left;
        setZoom(App.zoom * Math.exp(-e.deltaY * 0.002), false);
        scroller.scrollLeft = t * App.zoom + HEADER_W - before;
      } else if (!e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX) && scroller.scrollHeight <= scroller.clientHeight + 2) {
        e.preventDefault();
        scroller.scrollLeft += e.deltaY;
      }
    }, { passive: false });
    new ResizeObserver(() => { layoutWidth(); drawRuler(); }).observe(scroller);

    content.addEventListener('pointerdown', onPointerDown);
    content.addEventListener('contextmenu', onContextMenu);
    content.addEventListener('dblclick', (e) => {
      const ce = e.target.closest('.clip');
      if (ce && App.clip(ce.dataset.id) && App.clip(ce.dataset.id).kind === 'text') {
        const ta = document.querySelector('#inspector textarea');
        if (ta) { ta.focus(); ta.select(); }
      }
      if (e.target.closest('.tl-ruler-row')) {
        const mk = markerAt(e.clientX);
        if (mk) renameMarker(mk);
      }
    });
    setupDrop();

    App.on('change', (d) => { if (!d || !d.light || d.from === 'preview-end' || d.from === 'markers' || d.from === 'range') TL.render(); });
    App.on('markers', () => drawRuler());
    App.on('media', () => TL.render());
    App.on('select', () => TL.render());
    App.on('time', updatePlayhead);
    App.on('project', () => { App.zoom = 60; syncZoomUI(); TL.render(); });
    App.on('project-settings', syncZoomUI);
    syncZoomUI();
  };

  // ---------- Zoom ----------
  const ZMIN = 2;
  const ZMAX = 600;
  const sliderToZoom = (v) => ZMIN * Math.pow(ZMAX / ZMIN, v / 100);
  const zoomToSlider = (z) => (100 * Math.log(z / ZMIN)) / Math.log(ZMAX / ZMIN);
  function syncZoomUI() {
    if (zoomSlider) zoomSlider.value = zoomToSlider(App.zoom);
    const sb = document.querySelector('.tool-btn[data-act="snap"]');
    if (sb) sb.classList.toggle('active', App.snap);
    const mb = document.querySelector('.tool-btn[data-act="magnetic"]');
    if (mb && App.project) mb.classList.toggle('active', !!App.project.settings.magnetic);
  }
  function setZoom(z, keepPlayhead = true) {
    const old = App.zoom;
    App.zoom = Math.max(ZMIN, Math.min(ZMAX, z));
    syncZoomUI();
    TL.render(true);
    if (keepPlayhead && old !== App.zoom) {
      const px = App.time * App.zoom + HEADER_W;
      scroller.scrollLeft = px - scroller.clientWidth / 2;
    }
  }
  TL.zoomIn = () => setZoom(App.zoom * 1.35);
  TL.zoomOut = () => setZoom(App.zoom / 1.35);
  TL.zoomFit = () => {
    const d = Math.max(5, App.duration());
    setZoom((scroller.clientWidth - HEADER_W - 40) / d, false);
    scroller.scrollLeft = 0;
  };

  TL.action = (act) => {
    const sel = App.selected();
    switch (act) {
      case 'split': App.splitAtPlayhead(); break;
      case 'delete': App.deleteSelected(false); break;
      case 'duplicate': if (sel) App.duplicateClip(sel.id); else UI.toast('Selecione um clipe para duplicar.', 'warn'); break;
      case 'detach': if (sel) App.detachAudio(sel.id); else UI.toast('Selecione um clipe de vídeo.', 'warn'); break;
      case 'silence': App.tools.silenceDialog(); break;
      case 'marker': App.addMarker(); UI.toast('Marcador adicionado — dê dois cliques nele para renomear'); break;
      case 'add-video-track': App.checkpoint(); App.addTrack('video'); App.emit('change', { structural: true }); break;
      case 'add-audio-track': App.checkpoint(); App.addTrack('audio'); App.emit('change', { structural: true }); break;
      case 'snap': App.snap = !App.snap; syncZoomUI(); UI.toast(App.snap ? 'Ímã ligado' : 'Ímã desligado'); break;
      case 'magnetic': {
        App.checkpoint();
        const s = App.project.settings;
        s.magnetic = !s.magnetic;
        App.magnetize();
        syncZoomUI();
        App.emit('change', { structural: true });
        UI.toast(s.magnetic ? 'Linha do tempo magnética ligada: a faixa principal não terá buracos' : 'Linha do tempo magnética desligada');
        break;
      }
      case 'zoom-in': TL.zoomIn(); break;
      case 'zoom-out': TL.zoomOut(); break;
      case 'zoom-fit': TL.zoomFit(); break;
    }
  };

  // ---------- Renderização ----------
  function totalSeconds() {
    return Math.max(App.duration() + 30, (scroller.clientWidth - HEADER_W) / App.zoom);
  }
  function layoutWidth() {
    content.style.width = HEADER_W + totalSeconds() * App.zoom + 'px';
  }

  TL.render = (now) => {
    if (now === true) return doRender();
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => { renderQueued = false; doRender(); });
  };

  function doRender() {
    if (!App.project || op) return;
    layoutWidth();
    const I = UI.icon;
    rowsEl.innerHTML = '';
    const base = App.baseTrack('video');
    for (const track of App.project.tracks) {
      const row = UI.h('div', { class: 'tl-row type-' + track.type + (track.hidden ? ' is-hidden' : '') + (track.muted ? ' is-muted' : '') + (track === base && App.project.settings.magnetic ? ' is-main' : ''), 'data-track': track.id, style: { height: TRACK_H[track.type] + 'px' } });
      const header = UI.h('div', { class: 'tl-header' });
      const isMusic = track.role === 'music';
      header.innerHTML = `<span class="th-icon">${I(track.type === 'video' ? 'film' : 'music', 15)}</span><span class="th-name"></span><span class="th-btns">${
        track.type === 'video' ? `<button class="icon-btn sm" data-tact="hide" title="${track.hidden ? 'Mostrar faixa' : 'Ocultar faixa'}">${I(track.hidden ? 'eyeOff' : 'eye', 15)}</button>` : `<button class="icon-btn sm${isMusic ? ' on' : ''}" data-tact="music" title="${isMusic ? 'Faixa de música: abaixa sozinha quando alguém fala (clique para desligar)' : 'Marcar como faixa de música (abaixa sozinha quando alguém fala)'}">${I('note', 15)}</button>`
      }<button class="icon-btn sm" data-tact="mute" title="${track.muted ? 'Ativar som da faixa' : 'Silenciar faixa'}">${I(track.muted ? 'volumeX' : 'volume', 15)}</button><button class="icon-btn sm th-del" data-tact="remove" title="Remover faixa">${I('x', 15)}</button></span>`;
      header.querySelector('.th-name').textContent = track.name + (track === base && App.project.settings.magnetic ? ' ★' : '');
      header.addEventListener('click', (e) => {
        const b = e.target.closest('[data-tact]');
        if (b) trackAction(track.id, b.dataset.tact);
      });
      header.addEventListener('dblclick', (e) => { if (!e.target.closest('[data-tact]')) renameTrack(track); });
      const lane = UI.h('div', { class: 'tl-lane' });
      for (const clip of App.project.clips) if (clip.trackId === track.id) lane.append(clipEl(clip));
      row.append(header, lane);
      rowsEl.append(row);
    }
    if (!App.project.clips.length) {
      rowsEl.append(UI.h('div', { class: 'tl-empty', html: `${I('upload', 22)}<div><b>Arraste vídeos, fotos ou músicas para cá</b><br>ou clique em <b>Importar mídia</b> e depois no <b>+</b> de cada arquivo</div>` }));
    }
    updatePlayhead();
    drawRuler();
  }

  function clipEl(clip) {
    const m = App.media(clip.mediaId);
    const mc = App.mc(m);
    const z = App.zoom;
    const el = UI.h('div', {
      class: 'clip kind-' + clip.kind + (App.isSelected(clip.id) ? ' selected' : '') + (clip.id === App.selectedId ? ' primary' : '') + (m && mc.missing ? ' missing' : '') + (clip.text && clip.text.caption ? ' caption' : ''),
      'data-id': clip.id,
      style: { left: clip.start * z + 'px', width: Math.max(2, clip.duration * z) + 'px' },
    });
    if ((clip.kind === 'video' || clip.kind === 'image') && mc.thumb) {
      el.append(UI.h('div', { class: 'clip-thumbs', style: { backgroundImage: `url("${App.fileUrl(mc.thumb)}")` } }));
    }
    if (clip.kind === 'color') el.style.setProperty('--clip-color', clip.color);
    const showWave = mc.wave && (clip.kind === 'audio' || (clip.kind === 'video' && m.hasAudio && !clip.muted));
    if (showWave && m.duration) {
      const fullW = (m.duration / (clip.speed || 1)) * z;
      const off = ((clip.in || 0) / (clip.speed || 1)) * z;
      el.append(UI.h('div', { class: 'clip-wave', style: { backgroundImage: `url("${App.fileUrl(mc.wave)}")`, backgroundSize: `${fullW}px 100%`, backgroundPosition: `${-off}px 0` } }));
    }
    const I = UI.icon;
    const icon = { video: 'film', image: 'image', audio: 'music', text: 'type', color: 'palette' }[clip.kind];
    const label = UI.h('div', { class: 'clip-label', html: I(icon, 13) + '<span></span>' });
    label.querySelector('span').textContent = App.clipLabel(clip);
    if ((clip.speed || 1) !== 1) label.append(UI.h('em', { class: 'badge', text: +clip.speed.toFixed(2) + 'x' }));
    if (clip.muted && clip.kind === 'video' && m && m.hasAudio) label.append(UI.h('em', { class: 'badge', html: I('volumeX', 11) }));
    if (clip.enhance) label.append(UI.h('em', { class: 'badge', title: 'Tratamento de voz ligado', html: I('mic', 11) }));
    if (clip.chroma && clip.chroma.enabled) label.append(UI.h('em', { class: 'badge', text: 'Chroma' }));
    if (clip.lut && clip.lut.path) label.append(UI.h('em', { class: 'badge', text: 'LUT' }));
    el.append(label);
    if (clip.fadeIn > 0) el.append(UI.h('div', { class: 'fade fade-in', style: { width: clip.fadeIn * z + 'px' } }));
    if (clip.fadeOut > 0) el.append(UI.h('div', { class: 'fade fade-out', style: { width: clip.fadeOut * z + 'px' } }));
    const trD = G.transDur(clip);
    if (trD > 0) {
      const tr = G.TRANSITIONS.find((x) => x.id === clip.transition.type);
      el.append(UI.h('div', { class: 'trans-badge', title: 'Transição: ' + (tr ? tr.name : '') + ` (${trD.toFixed(1)}s)`, style: { width: Math.max(8, trD * z) + 'px' }, html: I('blend', 11) }));
    }
    // Losangos dos keyframes (no clipe principal selecionado)
    if (clip.id === App.selectedId && clip.keyframes) {
      const times = new Set();
      for (const p of G.KF_PROPS) for (const k of clip.keyframes[p] || []) times.add(+k.t.toFixed(3));
      for (const t of times) el.append(UI.h('div', { class: 'kf-dot', title: 'Keyframe em ' + UI.fmtTime(clip.start + t), style: { left: t * z + 'px' } }));
    }
    el.append(UI.h('div', { class: 'clip-handle left', title: 'Arraste para aparar o início (Alt: rolar a emenda)' }), UI.h('div', { class: 'clip-handle right', title: 'Arraste para aparar o fim (Alt: rolar a emenda)' }));
    return el;
  }

  async function renameTrack(t) {
    const inp = UI.h('input', { type: 'text', class: 'text-input', value: t.name });
    const ok = await UI.modal({ title: 'Renomear faixa', body: inp, buttons: [{ label: 'Cancelar', value: false }, { label: 'Salvar', value: true, primary: true }], onMount: () => setTimeout(() => inp.select(), 50) });
    if (!ok || !inp.value.trim()) return;
    App.checkpoint();
    t.name = inp.value.trim();
    App.emit('change', {});
  }

  async function trackAction(id, act) {
    const t = App.track(id);
    if (!t) return;
    if (act === 'hide') { App.checkpoint(); t.hidden = !t.hidden; App.emit('change', {}); }
    if (act === 'mute') { App.checkpoint(); t.muted = !t.muted; App.emit('change', {}); }
    if (act === 'music') {
      App.checkpoint();
      t.role = t.role === 'music' ? null : 'music';
      App.emit('change', {});
      UI.toast(t.role === 'music' ? 'Faixa de música: ela abaixa sozinha quando alguém fala (ajuste em Projeto → Áudio)' : 'Faixa voltou a ser comum');
      if (t.role === 'music') App.tools.ensureLevels();
    }
    if (act === 'remove') {
      const sameType = App.project.tracks.filter((x) => x.type === t.type).length;
      if (sameType <= 1) return UI.toast('É preciso ter pelo menos uma faixa de ' + (t.type === 'video' ? 'vídeo' : 'áudio') + '.', 'warn');
      const n = App.clipsOn(id).length;
      if (n && !(await UI.confirm('Remover faixa', `A faixa "${t.name}" tem ${n} clipe(s), que também serão removidos.`, 'Remover', true))) return;
      App.checkpoint();
      App.removeTrack(id);
      App.emit('change', { structural: true });
      App.emit('select');
    }
  }

  // ---------- Régua, marcadores e cursor ----------
  function drawRuler() {
    if (!ruler || !App.project) return;
    const w = Math.max(10, scroller.clientWidth - HEADER_W);
    const h = 28;
    const dpr = window.devicePixelRatio || 1;
    if (ruler.width !== Math.round(w * dpr) || ruler.height !== h * dpr) {
      ruler.width = Math.round(w * dpr);
      ruler.height = h * dpr;
      ruler.style.width = w + 'px';
      ruler.style.height = h + 'px';
    }
    rctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    rctx.clearRect(0, 0, w, h);
    const z = App.zoom;
    const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200];
    const major = steps.find((s) => s * z >= 90) || 1200;
    const minor = major / (major >= 60 && major % 60 === 0 ? 6 : 5);
    const t0 = scroller.scrollLeft / z;
    const t1 = t0 + w / z;
    // trecho In/Out
    const rg = App.project.range;
    if (rg) {
      rctx.fillStyle = 'rgba(56,189,248,0.18)';
      rctx.fillRect((rg.in - t0) * z, 0, (rg.out - rg.in) * z, h);
      rctx.fillStyle = '#38bdf8';
      rctx.fillRect((rg.in - t0) * z - 1, 0, 2, h);
      rctx.fillRect((rg.out - t0) * z - 1, 0, 2, h);
    }
    rctx.strokeStyle = '#3a4150';
    rctx.fillStyle = '#8a93a6';
    rctx.font = '11px Bahnschrift, "Segoe UI", sans-serif';
    rctx.textBaseline = 'top';
    rctx.beginPath();
    const perMajor = Math.round(major / minor);
    for (let i = Math.floor(t0 / minor); i * minor <= t1; i++) {
      const t = Math.round(i * minor * 1000) / 1000;
      const x = Math.round((t - t0) * z) + 0.5;
      const isMajor = i % perMajor === 0;
      rctx.moveTo(x, isMajor ? 14 : 21);
      rctx.lineTo(x, h);
      if (isMajor) rctx.fillText(major < 1 ? UI.fmtTime(t + 1e-6).replace(/^00:/, '') : UI.fmtTime(t + 1e-6, false), x + 4, 3);
    }
    rctx.stroke();
    const d = App.duration();
    if (d > 0 && d >= t0 && d <= t1) {
      const x = (d - t0) * z;
      rctx.fillStyle = '#e9a23b';
      rctx.fillRect(x - 1, 0, 2, h);
    }
    // marcadores
    for (const mk of App.project.markers || []) {
      if (mk.t < t0 - 5 || mk.t > t1) continue;
      const x = (mk.t - t0) * z;
      rctx.fillStyle = '#f59e0b';
      rctx.beginPath();
      rctx.moveTo(x, h);
      rctx.lineTo(x, 2);
      rctx.lineTo(x + 9, 6);
      rctx.lineTo(x, 10);
      rctx.closePath();
      rctx.fill();
      rctx.fillRect(x - 0.5, 0, 1.5, h);
      rctx.fillStyle = '#fbbf24';
      rctx.font = 'bold 10px "Segoe UI", sans-serif';
      rctx.fillText(mk.label, x + 11, 15);
    }
  }

  function markerAt(clientX) {
    const t = tFromClientX(clientX);
    const th = 7 / App.zoom;
    return (App.project.markers || []).find((m) => t >= m.t - th && t <= m.t + th * 2);
  }

  async function renameMarker(mk) {
    const inp = UI.h('input', { type: 'text', class: 'text-input', value: mk.label });
    const v = await UI.modal({ title: 'Marcador em ' + UI.fmtTime(mk.t, false), body: UI.h('div', {}, UI.h('label', { class: 'hint', text: 'Nome (aparece como capítulo do YouTube):' }), inp), buttons: [{ label: 'Excluir', value: 'del', danger: true }, { label: 'Cancelar', value: false }, { label: 'Salvar', value: true, primary: true }], onMount: () => setTimeout(() => inp.select(), 50) });
    if (v === 'del') return App.removeMarker(mk.id);
    if (!v) return;
    App.checkpoint();
    mk.label = inp.value.trim() || mk.label;
    App.emit('markers');
    App.emit('change', { light: true, from: 'markers' });
  }

  function updatePlayhead() {
    if (!playhead) return;
    const x = HEADER_W + App.time * App.zoom;
    playhead.style.transform = `translateX(${x}px)`;
    if (App.playing) {
      const vis0 = scroller.scrollLeft + HEADER_W;
      const vis1 = scroller.scrollLeft + scroller.clientWidth;
      if (x > vis1 - 40 || x < vis0) scroller.scrollLeft = x - HEADER_W - 40;
    }
  }

  // ---------- Interação ----------
  function snapPoints(excludeIds) {
    const ex = excludeIds instanceof Set ? excludeIds : new Set([excludeIds]);
    const pts = [0, App.time];
    for (const c of App.project.clips) if (!ex.has(c.id)) pts.push(c.start, c.start + c.duration);
    for (const m of App.project.markers || []) pts.push(m.t);
    return pts;
  }
  function snapValue(v, pts) {
    if (!App.snap) return { v, snapped: null };
    const th = 9 / App.zoom;
    let best = null;
    for (const p of pts) if (Math.abs(p - v) < th && (best === null || Math.abs(p - v) < Math.abs(best - v))) best = p;
    return best === null ? { v, snapped: null } : { v: best, snapped: best };
  }
  function showSnap(t) {
    if (t === null || t === undefined) { snapLine.style.display = 'none'; return; }
    snapLine.style.display = 'block';
    snapLine.style.transform = `translateX(${HEADER_W + t * App.zoom}px)`;
  }
  function rowAt(clientX, clientY) {
    const el = document.elementFromPoint(clientX, clientY);
    const row = el && el.closest('.tl-row');
    return row ? App.track(row.dataset.track) : null;
  }
  function autoScroll(e) {
    const r = scroller.getBoundingClientRect();
    if (e.clientX > r.right - 30) scroller.scrollLeft += 15;
    else if (e.clientX < r.left + HEADER_W + 20) scroller.scrollLeft -= 15;
  }

  function listen() {
    content.addEventListener('pointermove', onPointerMove);
    content.addEventListener('pointerup', onPointerUp);
    content.addEventListener('pointercancel', onPointerUp);
  }

  function onPointerDown(e) {
    if (e.button !== 0) return;
    if (e.target.closest('.tl-header') || e.target.closest('.tl-corner')) return;
    const clipNode = e.target.closest('.clip');
    if (clipNode) {
      const clip = App.clip(clipNode.dataset.id);
      if (!clip) return;
      const additive = e.ctrlKey || e.shiftKey || e.metaKey;
      if (additive) { App.select(clip.id, true); return; }
      const handle = e.target.closest('.clip-handle');
      const multi = App.isSelected(clip.id) && App.selectedClips().length > 1 && !handle;
      if (!multi) App.select(clip.id);
      else { App.selectedId = clip.id; }
      let type = handle ? (handle.classList.contains('left') ? 'trim-left' : 'trim-right') : 'move';
      let partner = null;
      if (e.altKey && handle) {
        // Rolar a emenda: mexe no fim de um clipe e no começo do vizinho ao mesmo tempo
        partner = type === 'trim-right'
          ? App.project.clips.find((x) => x.trackId === clip.trackId && x.id !== clip.id && Math.abs(x.start - (clip.start + clip.duration)) < 0.02)
          : App.project.clips.find((x) => x.trackId === clip.trackId && x.id !== clip.id && Math.abs(x.start + x.duration - clip.start) < 0.02);
        if (partner) type = 'roll';
      }
      if (e.altKey && !handle && (clip.kind === 'video' || clip.kind === 'audio')) type = 'slip';
      const group = type === 'move' ? (multi ? App.selectedClips() : [clip]) : [clip];
      op = {
        type, clip, partner, el: clipNode, x0: e.clientX, y0: e.clientY, moved: false,
        side: handle ? (handle.classList.contains('left') ? 'left' : 'right') : null,
        orig: { start: clip.start, duration: clip.duration, in: clip.in || 0, trackId: clip.trackId },
        porig: partner ? { start: partner.start, duration: partner.duration, in: partner.in || 0 } : null,
        group: group.map((c) => ({ c, start: c.start, trackId: c.trackId, el: content.querySelector(`.clip[data-id="${c.id}"]`) })),
        offset: tFromClientX(e.clientX) - clip.start,
        pts: snapPoints(new Set(group.map((c) => c.id))),
        target: { start: clip.start, trackId: clip.trackId, valid: true },
      };
      content.querySelectorAll('.clip').forEach((n) => n.classList.toggle('selected', App.isSelected(n.dataset.id)));
    } else if (e.target.closest('.tl-ruler-row')) {
      const mk = markerAt(e.clientX);
      if (mk) { App.seek(mk.t); return; }
      op = { type: 'scrub' };
      App.seek(Math.max(0, tFromClientX(e.clientX)));
    } else if (e.target.closest('.tl-playhead')) {
      op = { type: 'scrub' };
    } else {
      // Área vazia: clique move o cursor; arrastar desenha uma caixa de seleção
      const r = content.getBoundingClientRect();
      op = { type: 'marquee', x0: e.clientX, y0: e.clientY, rx: r.left, ry: r.top, moved: false, additive: e.ctrlKey || e.shiftKey };
    }
    content.setPointerCapture(e.pointerId);
    listen();
  }

  function onPointerMove(e) {
    if (!op) return;
    if (op.type === 'scrub') {
      autoScroll(e);
      let t = Math.max(0, tFromClientX(e.clientX));
      if (App.snap && e.shiftKey) t = snapValue(t, snapPoints(null)).v;
      App.seek(t);
      return;
    }
    if (!op.moved && Math.abs(e.clientX - op.x0) < 3 && Math.abs(e.clientY - op.y0) < 3) return;
    op.moved = true;
    if (op.type === 'marquee') {
      const r = content.getBoundingClientRect();
      const x0 = Math.min(op.x0, e.clientX) - r.left;
      const y0 = Math.min(op.y0, e.clientY) - r.top;
      Object.assign(marquee.style, { display: 'block', left: x0 + 'px', top: y0 + 'px', width: Math.abs(e.clientX - op.x0) + 'px', height: Math.abs(e.clientY - op.y0) + 'px' });
      const box = { l: Math.min(op.x0, e.clientX), r: Math.max(op.x0, e.clientX), t: Math.min(op.y0, e.clientY), b: Math.max(op.y0, e.clientY) };
      op.hits = [];
      content.querySelectorAll('.clip').forEach((n) => {
        const cr = n.getBoundingClientRect();
        const hitIt = cr.right > box.l && cr.left < box.r && cr.bottom > box.t && cr.top < box.b;
        n.classList.toggle('selected', hitIt || (op.additive && App.isSelected(n.dataset.id)));
        if (hitIt) op.hits.push(n.dataset.id);
      });
      autoScroll(e);
      return;
    }
    autoScroll(e);
    const c = op.clip;
    const o = op.orig;
    const z = App.zoom;
    const speed = c.speed || 1;
    const m = App.media(c.mediaId);
    const hasLimit = m && (c.kind === 'video' || c.kind === 'audio') && m.duration;
    const neighbours = App.project.clips.filter((x) => x.trackId === o.trackId && x.id !== c.id);
    const t = tFromClientX(e.clientX);

    if (op.type === 'move') {
      let ns = Math.max(0, t - op.offset);
      const s1 = snapValue(ns, op.pts);
      const s2 = snapValue(ns + o.duration, op.pts);
      let snapped = null;
      if (s1.snapped !== null && (s2.snapped === null || Math.abs(s1.v - ns) <= Math.abs(s2.v - ns - o.duration))) { ns = s1.v; snapped = s1.snapped; }
      else if (s2.snapped !== null) { ns = s2.v - o.duration; snapped = s2.snapped; }
      const minStart = Math.min(...op.group.map((g) => g.start));
      let delta = ns - o.start;
      if (minStart + delta < 0) delta = -minStart;
      showSnap(snapped);
      let track = App.track(op.target.trackId);
      if (op.group.length === 1) {
        const tr = rowAt(e.clientX, e.clientY);
        if (App.trackAccepts(tr, c.kind)) track = tr;
      }
      const ids = new Set(op.group.map((g) => g.c.id));
      const magneticMain = App.project.settings.magnetic && op.group.length === 1 && track === App.baseTrack('video');
      let valid = true;
      for (const g of op.group) {
        const tid = op.group.length === 1 ? track.id : g.trackId;
        const st = g.start + delta;
        const free = !App.project.clips.some((x) => !ids.has(x.id) && x.trackId === tid && x.start < st + g.c.duration - 1e-3 && x.start + x.duration > st + 1e-3);
        if (!free && !magneticMain) valid = false;
      }
      op.target = { start: o.start + delta, delta, trackId: track.id, valid, magneticMain };
      for (const g of op.group) {
        if (!g.el) continue;
        if (op.group.length === 1) {
          const lane = rowsEl.querySelector(`.tl-row[data-track="${track.id}"] .tl-lane`);
          if (lane && g.el.parentElement !== lane) lane.append(g.el);
        }
        g.el.style.left = (g.start + delta) * z + 'px';
        g.el.classList.toggle('invalid', !valid);
        g.el.classList.add('dragging');
      }
      return;
    }

    if (!op.checkpointed) {
      // salva o estado original para desfazer
      const cur = { start: c.start, duration: c.duration, in: c.in };
      Object.assign(c, { start: o.start, duration: o.duration, in: o.in });
      App.checkpoint();
      Object.assign(c, cur);
      op.checkpointed = true;
    }

    if (op.type === 'slip') {
      // Desliza o conteúdo dentro do clipe: posição e duração ficam iguais
      const d = (t - (o.start + op.offset)) * speed;
      const maxIn = hasLimit ? m.duration - o.duration * speed : Infinity;
      c.in = G.clamp(o.in - d, 0, Math.max(0, maxIn));
      const wave = op.el.querySelector('.clip-wave');
      if (wave) wave.style.backgroundPosition = `${-((c.in || 0) / speed) * z}px 0`;
      App.seek(c.start + Math.min(c.duration - 0.01, Math.max(0, t - c.start)));
      App.emit('change', { from: 'timeline', light: true });
      return;
    }

    if (op.type === 'roll') {
      const left = op.side === 'right' ? c : op.partner;
      const right = op.side === 'right' ? op.partner : c;
      const lo = op.side === 'right' ? o : op.porig;
      const ro = op.side === 'right' ? op.porig : o;
      const ml = App.media(left.mediaId);
      const mr = App.media(right.mediaId);
      let edit = snapValue(t, op.pts).v;
      let minE = lo.start + 0.1;
      let maxE = ro.start + ro.duration - 0.1;
      if (ml && ml.duration && (left.kind === 'video' || left.kind === 'audio')) maxE = Math.min(maxE, lo.start + (ml.duration - lo.in) / (left.speed || 1));
      if (mr && mr.duration && (right.kind === 'video' || right.kind === 'audio')) minE = Math.max(minE, ro.start - ro.in / (right.speed || 1));
      edit = G.clamp(edit, minE, maxE);
      left.duration = edit - lo.start;
      const d = edit - ro.start;
      right.start = edit;
      right.duration = ro.duration - d;
      right.in = Math.max(0, ro.in + d * (right.speed || 1));
      showSnap(edit);
      for (const x of [left, right]) {
        const n = content.querySelector(`.clip[data-id="${x.id}"]`);
        if (n) { n.style.left = x.start * z + 'px'; n.style.width = x.duration * z + 'px'; }
      }
      App.emit('change', { from: 'timeline', light: true });
      return;
    }

    // Aparar
    if (op.type === 'trim-left') {
      const prevEnd = neighbours.filter((x) => x.start + x.duration <= o.start + 1e-3).reduce((mx, x) => Math.max(mx, x.start + x.duration), 0);
      let minStart = Math.max(0, prevEnd);
      if (hasLimit) minStart = Math.max(minStart, o.start - o.in / speed);
      const maxStart = o.start + o.duration - 0.1;
      const s = snapValue(t, op.pts);
      const ns = Math.min(maxStart, Math.max(minStart, s.v));
      showSnap(s.snapped !== null && ns === s.v ? s.snapped : null);
      const d = ns - o.start;
      c.start = ns;
      c.duration = o.duration - d;
      c.in = Math.max(0, o.in + d * speed);
    } else {
      const nextStart = App.project.settings.magnetic && App.track(o.trackId) === App.baseTrack('video') ? Infinity : neighbours.filter((x) => x.start >= o.start + o.duration - 1e-3).reduce((mn, x) => Math.min(mn, x.start), Infinity);
      let maxEnd = nextStart;
      if (hasLimit) maxEnd = Math.min(maxEnd, o.start + (m.duration - o.in) / speed);
      const minEnd = o.start + 0.1;
      const s = snapValue(t, op.pts);
      const ne = Math.min(maxEnd, Math.max(minEnd, s.v));
      showSnap(s.snapped !== null && ne === s.v ? s.snapped : null);
      c.duration = ne - o.start;
    }
    c.fadeIn = Math.min(c.fadeIn, c.duration / 2);
    c.fadeOut = Math.min(c.fadeOut, c.duration / 2);
    op.el.style.left = c.start * z + 'px';
    op.el.style.width = c.duration * z + 'px';
    const wave = op.el.querySelector('.clip-wave');
    if (wave) wave.style.backgroundPosition = `${-((c.in || 0) / speed) * z}px 0`;
    App.emit('change', { from: 'timeline', light: true });
  }

  function onPointerUp(e) {
    content.removeEventListener('pointermove', onPointerMove);
    content.removeEventListener('pointerup', onPointerUp);
    content.removeEventListener('pointercancel', onPointerUp);
    showSnap(null);
    const cur = op;
    op = null;
    if (!cur || cur.type === 'scrub') return;
    if (cur.type === 'marquee') {
      marquee.style.display = 'none';
      if (!cur.moved) {
        App.select(null);
        App.seek(Math.max(0, tFromClientX(e.clientX)));
      } else {
        const ids = new Set(cur.additive ? App.selection : []);
        for (const id of cur.hits || []) ids.add(id);
        App.selectMany([...ids]);
      }
      return;
    }
    if (cur.type === 'move' && cur.moved) {
      const tg = cur.target;
      if (tg.magneticMain) {
        // Inserção na faixa principal magnética: o clipe entra na posição e os outros abrem espaço
        App.checkpoint();
        const base = App.baseTrack('video');
        const c = cur.clip;
        const attached = App.project.clips.filter((x) => x.trackId !== base.id && x.id !== c.id && x.start >= cur.orig.start - 1e-3 && x.start < cur.orig.start + cur.orig.duration - 1e-3 && cur.orig.trackId === base.id);
        const rel = attached.map((x) => [x, x.start - cur.orig.start]);
        const others = App.clipsOn(base.id).filter((x) => x.id !== c.id);
        const mid = tg.start + c.duration / 2;
        let idx = others.findIndex((x) => x.start + x.duration / 2 > mid);
        if (idx < 0) idx = others.length;
        others.splice(idx, 0, c);
        c.trackId = base.id;
        let cursor = 0;
        const s = App.project.settings.magnetic;
        App.project.settings.magnetic = false; // reposiciona manualmente
        for (const x of others) {
          const delta = cursor - x.start;
          if (x !== c && Math.abs(delta) > 1e-4) {
            for (const y of App.project.clips.filter((y) => y.trackId !== base.id && !attached.includes(y) && y.start >= x.start - 1e-3 && y.start < x.start + x.duration - 1e-3)) y.start += delta;
          }
          x.start = cursor;
          cursor += x.duration;
        }
        App.project.settings.magnetic = s;
        for (const [x, r] of rel) x.start = Math.max(0, c.start + r);
      } else if (tg.valid && (Math.abs(tg.delta || 0) > 1e-6 || tg.trackId !== cur.orig.trackId)) {
        App.checkpoint();
        for (const g of cur.group) {
          g.c.start = g.start + tg.delta;
          if (cur.group.length === 1) g.c.trackId = tg.trackId;
        }
        App.magnetize();
      } else if (!tg.valid) {
        UI.toast('Não cabe ali: já existe outro clipe nesse lugar.', 'warn');
      }
    } else if (cur.checkpointed) {
      App.magnetize();
    }
    App.emit('change', { structural: false });
  }

  function onContextMenu(e) {
    e.preventDefault();
    const clipNode = e.target.closest('.clip');
    const row = e.target.closest('.tl-row');
    const t = Math.max(0, tFromClientX(e.clientX));
    if (e.target.closest('.tl-ruler-row')) {
      const mk = markerAt(e.clientX);
      UI.contextMenu(e.clientX, e.clientY, [
        { label: 'Adicionar marcador aqui', icon: 'flag', action: () => App.addMarker(t) },
        mk ? { label: 'Renomear marcador', icon: 'type', action: () => renameMarker(mk) } : null,
        mk ? { label: 'Excluir marcador', icon: 'trash', danger: true, action: () => App.removeMarker(mk.id) } : null,
        '-',
        { label: 'Marcar início do trecho (I)', icon: 'skipBack', action: () => { App.seek(t); App.setRange('in'); } },
        { label: 'Marcar fim do trecho (O)', icon: 'skipForward', action: () => { App.seek(t); App.setRange('out'); } },
        { label: 'Limpar trecho', icon: 'x', action: () => App.setRange('clear'), disabled: !App.project.range },
      ].filter(Boolean));
      return;
    }
    if (clipNode) {
      const c = App.clip(clipNode.dataset.id);
      if (!c) return;
      if (!App.isSelected(c.id)) App.select(c.id);
      const many = App.selectedClips().length > 1;
      const m = App.media(c.mediaId);
      UI.contextMenu(e.clientX, e.clientY, [
        { label: 'Dividir no cursor', icon: 'scissors', shortcut: 'S', action: () => App.splitAtPlayhead(), disabled: !(App.time > c.start && App.time < c.start + c.duration) },
        { label: 'Duplicar', icon: 'copy', shortcut: 'Ctrl+D', action: () => App.duplicateClip(c.id), disabled: many },
        { label: many ? 'Copiar selecionados' : 'Copiar', icon: 'copy', shortcut: 'Ctrl+C', action: () => App.copyClip(c.id) },
        { label: 'Colar no cursor', icon: 'paste', shortcut: 'Ctrl+V', action: () => App.pasteClip(), disabled: !App.clipboard },
        '-',
        { label: 'Separar áudio', icon: 'unlink', action: () => App.detachAudio(c.id), disabled: !(c.kind === 'video' && m && m.hasAudio && !c.muted) },
        { label: 'Cortar silêncios deste clipe', icon: 'wand', action: () => App.tools.silenceDialog([c]), disabled: !(m && (c.kind === 'audio' || (c.kind === 'video' && m.hasAudio))) },
        { label: 'Transcrever / legendar', icon: 'captions', action: () => App.tools.transcribeClips([c]), disabled: !(m && (c.kind === 'audio' || (c.kind === 'video' && m.hasAudio))) },
        { label: 'Ir para o início do clipe', icon: 'skipBack', action: () => App.seek(c.start) },
        '-',
        { label: many ? 'Excluir selecionados' : 'Excluir', icon: 'trash', shortcut: 'Delete', danger: true, action: () => App.deleteSelected(false) },
        { label: 'Excluir e fechar espaço', icon: 'trash', shortcut: 'Shift+Del', danger: true, action: () => App.deleteSelected(true) },
      ]);
    } else if (row) {
      UI.contextMenu(e.clientX, e.clientY, [
        { label: 'Colar aqui', icon: 'paste', action: () => App.pasteClip(t, row.dataset.track), disabled: !App.clipboard },
        { label: 'Adicionar texto aqui', icon: 'type', action: () => { App.checkpoint(); App.addTextClip(App.TEXT_PRESETS[0], { start: t, trackId: row.dataset.track }); App.emit('change', { structural: true }); App.emit('select'); } },
        { label: 'Adicionar marcador aqui', icon: 'flag', action: () => App.addMarker(t) },
      ]);
    }
  }

  // ---------- Soltar itens da biblioteca / arquivos ----------
  function setupDrop() {
    const clearHi = () => rowsEl.querySelectorAll('.drop-target').forEach((r) => r.classList.remove('drop-target'));
    content.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      clearHi();
      const row = e.target.closest('.tl-row');
      if (row) row.classList.add('drop-target');
    });
    content.addEventListener('dragleave', (e) => { if (!content.contains(e.relatedTarget)) clearHi(); });
    content.addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      clearHi();
      const row = e.target.closest('.tl-row');
      const trackId = row ? row.dataset.track : undefined;
      let start = Math.max(0, tFromClientX(e.clientX));
      if (App.snap) start = snapValue(start, snapPoints(null)).v;
      const dt = e.dataTransfer;
      const mediaId = dt.getData('application/x-media-id');
      const textIdx = dt.getData('application/x-text-preset');
      const color = dt.getData('application/x-color');
      const tpl = dt.getData('application/x-template');
      const sound = dt.getData('application/x-sound');
      if (mediaId) {
        const m = App.media(mediaId);
        if (!m) return;
        await App.maybeMatchAspect(m);
        App.checkpoint();
        App.addMediaClip(m, { start, trackId });
        App.magnetize();
        App.emit('change', { structural: true });
        App.emit('select');
      } else if (textIdx !== '') {
        App.checkpoint();
        App.addTextClip(App.TEXT_PRESETS[+textIdx], { start, trackId });
        App.emit('change', { structural: true });
        App.emit('select');
      } else if (color) {
        App.checkpoint();
        App.addColorClip(color, { start, trackId });
        App.emit('change', { structural: true });
        App.emit('select');
      } else if (tpl) {
        App.templates.insert(tpl, start);
      } else if (sound) {
        App.importFiles([sound], { start, trackId: row && App.track(trackId) && App.track(trackId).type === 'audio' ? trackId : undefined });
      } else if (dt.files && dt.files.length) {
        const paths = [...dt.files].map((f) => window.api.getPathForFile(f)).filter(Boolean);
        App.importFiles(paths, { start, trackId });
      }
    });
  }

  TL.scrollToTime = (t) => { scroller.scrollLeft = t * App.zoom - 40; };
})();
