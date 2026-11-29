'use strict';
// Linha do tempo: faixas, clipes, régua, cursor, arrastar/aparar/dividir.
(function () {
  const HEADER_W = 168;
  const TRACK_H = { video: 66, audio: 50 };
  const TL = (App.timeline = {});
  let scroller, content, rowsEl, ruler, rctx, playhead, snapLine, zoomSlider;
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
          <button class="tool-btn" data-act="delete" title="Excluir clipe (Delete)">${I('trash')}<span>Excluir</span></button>
          <button class="tool-btn" data-act="duplicate" title="Duplicar (Ctrl+D)">${I('copy')}<span>Duplicar</span></button>
          <button class="tool-btn" data-act="detach" title="Separar o áudio do vídeo">${I('unlink')}<span>Separar áudio</span></button>
        </div>
        <div class="tb-group">
          <button class="tool-btn" data-act="add-video-track" title="Adicionar faixa de vídeo">${I('plus')}<span>Faixa de vídeo</span></button>
          <button class="tool-btn" data-act="add-audio-track" title="Adicionar faixa de áudio">${I('plus')}<span>Faixa de áudio</span></button>
        </div>
        <div class="tb-spacer"></div>
        <div class="tb-group">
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
        </div>
      </div>`;
    scroller = root.querySelector('.tl-scroll');
    content = root.querySelector('.tl-content');
    rowsEl = root.querySelector('.tl-rows');
    ruler = root.querySelector('.tl-ruler');
    rctx = ruler.getContext('2d');
    playhead = root.querySelector('.tl-playhead');
    snapLine = root.querySelector('.tl-snapline');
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
    });
    setupDrop();

    App.on('change', (d) => { if (!d || !d.light || d.from === 'preview-end') TL.render(); });
    App.on('media', () => TL.render());
    App.on('select', () => TL.render());
    App.on('time', updatePlayhead);
    App.on('project', () => { App.zoom = 60; syncZoomUI(); TL.render(); });
    syncZoomUI();
  };

  // ---------- Zoom ----------
  const ZMIN = 4;
  const ZMAX = 600;
  const sliderToZoom = (v) => ZMIN * Math.pow(ZMAX / ZMIN, v / 100);
  const zoomToSlider = (z) => (100 * Math.log(z / ZMIN)) / Math.log(ZMAX / ZMIN);
  function syncZoomUI() {
    if (zoomSlider) zoomSlider.value = zoomToSlider(App.zoom);
    const sb = document.querySelector('.tool-btn[data-act="snap"]');
    if (sb) sb.classList.toggle('active', App.snap);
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
      case 'delete': if (sel) App.deleteClip(sel.id); else UI.toast('Selecione um clipe para excluir.', 'warn'); break;
      case 'duplicate': if (sel) App.duplicateClip(sel.id); else UI.toast('Selecione um clipe para duplicar.', 'warn'); break;
      case 'detach': if (sel) App.detachAudio(sel.id); else UI.toast('Selecione um clipe de vídeo.', 'warn'); break;
      case 'add-video-track': App.checkpoint(); App.addTrack('video'); App.emit('change', { structural: true }); break;
      case 'add-audio-track': App.checkpoint(); App.addTrack('audio'); App.emit('change', { structural: true }); break;
      case 'snap': App.snap = !App.snap; syncZoomUI(); UI.toast(App.snap ? 'Ímã ligado' : 'Ímã desligado'); break;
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
    for (const track of App.project.tracks) {
      const row = UI.h('div', { class: 'tl-row type-' + track.type + (track.hidden ? ' is-hidden' : '') + (track.muted ? ' is-muted' : ''), 'data-track': track.id, style: { height: TRACK_H[track.type] + 'px' } });
      const header = UI.h('div', { class: 'tl-header' });
      header.innerHTML = `<span class="th-icon">${I(track.type === 'video' ? 'film' : 'music', 15)}</span><span class="th-name"></span><span class="th-btns">${
        track.type === 'video' ? `<button class="icon-btn sm" data-tact="hide" title="${track.hidden ? 'Mostrar faixa' : 'Ocultar faixa'}">${I(track.hidden ? 'eyeOff' : 'eye', 15)}</button>` : ''
      }<button class="icon-btn sm" data-tact="mute" title="${track.muted ? 'Ativar som da faixa' : 'Silenciar faixa'}">${I(track.muted ? 'volumeX' : 'volume', 15)}</button><button class="icon-btn sm th-del" data-tact="remove" title="Remover faixa">${I('x', 15)}</button></span>`;
      header.querySelector('.th-name').textContent = track.name;
      header.addEventListener('click', (e) => {
        const b = e.target.closest('[data-tact]');
        if (b) trackAction(track.id, b.dataset.tact);
      });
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
      class: 'clip kind-' + clip.kind + (clip.id === App.selectedId ? ' selected' : '') + (m && mc.missing ? ' missing' : ''),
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
    el.append(label);
    if (clip.fadeIn > 0) el.append(UI.h('div', { class: 'fade fade-in', style: { width: clip.fadeIn * z + 'px' } }));
    if (clip.fadeOut > 0) el.append(UI.h('div', { class: 'fade fade-out', style: { width: clip.fadeOut * z + 'px' } }));
    el.append(UI.h('div', { class: 'clip-handle left', title: 'Arraste para aparar o início' }), UI.h('div', { class: 'clip-handle right', title: 'Arraste para aparar o fim' }));
    return el;
  }

  async function trackAction(id, act) {
    const t = App.track(id);
    if (!t) return;
    if (act === 'hide') { App.checkpoint(); t.hidden = !t.hidden; App.emit('change', {}); }
    if (act === 'mute') { App.checkpoint(); t.muted = !t.muted; App.emit('change', {}); }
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

  // ---------- Régua e cursor ----------
  function drawRuler() {
    if (!ruler) return;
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
    rctx.strokeStyle = '#3a4150';
    rctx.fillStyle = '#8a93a6';
    rctx.font = '11px "Segoe UI", sans-serif';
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
    // marcador do fim do projeto
    const d = App.duration();
    if (d > 0 && d >= t0 && d <= t1) {
      const x = (d - t0) * z;
      rctx.fillStyle = '#7c5cff';
      rctx.fillRect(x - 1, 0, 2, h);
    }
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
  function snapPoints(excludeId) {
    const pts = [0, App.time];
    for (const c of App.project.clips) if (c.id !== excludeId) pts.push(c.start, c.start + c.duration);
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

  function onPointerDown(e) {
    if (e.button !== 0) return;
    if (e.target.closest('.tl-header') || e.target.closest('.tl-corner')) return;
    const clipNode = e.target.closest('.clip');
    if (clipNode) {
      const clip = App.clip(clipNode.dataset.id);
      if (!clip) return;
      App.select(clip.id);
      const handle = e.target.closest('.clip-handle');
      // Precisamos do elemento novo (a seleção re-renderiza na próxima animação)
      op = {
        type: handle ? (handle.classList.contains('left') ? 'trim-left' : 'trim-right') : 'move',
        clip, el: clipNode, x0: e.clientX, y0: e.clientY, moved: false,
        orig: { start: clip.start, duration: clip.duration, in: clip.in || 0, trackId: clip.trackId },
        offset: tFromClientX(e.clientX) - clip.start,
        pts: snapPoints(clip.id),
        target: { start: clip.start, trackId: clip.trackId, valid: true },
      };
      clipNode.classList.add('selected');
      content.querySelectorAll('.clip.selected').forEach((n) => { if (n !== clipNode) n.classList.remove('selected'); });
    } else {
      // Clicar na régua ou em área vazia: move o cursor e permite arrastar
      if (!e.target.closest('.tl-ruler-row') && !e.target.closest('.tl-playhead')) App.select(null);
      op = { type: 'scrub' };
      App.seek(Math.max(0, tFromClientX(e.clientX)));
    }
    content.setPointerCapture(e.pointerId);
    content.addEventListener('pointermove', onPointerMove);
    content.addEventListener('pointerup', onPointerUp);
    content.addEventListener('pointercancel', onPointerUp);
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
      ns = Math.max(0, ns);
      showSnap(snapped);
      let track = rowAt(e.clientX, e.clientY);
      if (!App.trackAccepts(track, c.kind)) track = App.track(op.target.trackId);
      const valid = App.isFree(track.id, ns, o.duration, c.id);
      op.target = { start: ns, trackId: track.id, valid };
      const lane = rowsEl.querySelector(`.tl-row[data-track="${track.id}"] .tl-lane`);
      if (lane && op.el.parentElement !== lane) lane.append(op.el);
      op.el.style.left = ns * z + 'px';
      op.el.classList.toggle('invalid', !valid);
      op.el.classList.add('dragging');
      return;
    }

    // Aparar
    if (op.type === 'trim-left') {
      const prevEnd = neighbours.filter((x) => x.start + x.duration <= o.start + 1e-3).reduce((mx, x) => Math.max(mx, x.start + x.duration), 0);
      let minStart = Math.max(0, prevEnd);
      if (hasLimit) minStart = Math.max(minStart, o.start - o.in / speed);
      const maxStart = o.start + o.duration - 0.1;
      const s = snapValue(t, op.pts);
      let ns = Math.min(maxStart, Math.max(minStart, s.v));
      showSnap(s.snapped !== null && ns === s.v ? s.snapped : null);
      const d = ns - o.start;
      c.start = ns;
      c.duration = o.duration - d;
      c.in = Math.max(0, o.in + d * speed);
    } else {
      const nextStart = neighbours.filter((x) => x.start >= o.start + o.duration - 1e-3).reduce((mn, x) => Math.min(mn, x.start), Infinity);
      let maxEnd = nextStart;
      if (hasLimit) maxEnd = Math.min(maxEnd, o.start + (m.duration - o.in) / speed);
      const minEnd = o.start + 0.1;
      const s = snapValue(t, op.pts);
      const ne = Math.min(maxEnd, Math.max(minEnd, s.v));
      showSnap(s.snapped !== null && ne === s.v ? s.snapped : null);
      c.duration = ne - o.start;
    }
    if (!op.checkpointed) {
      // salva o estado original para desfazer
      const cur = { start: c.start, duration: c.duration, in: c.in };
      Object.assign(c, { start: o.start, duration: o.duration, in: o.in });
      App.checkpoint();
      Object.assign(c, cur);
      op.checkpointed = true;
    }
    c.fadeIn = Math.min(c.fadeIn, c.duration / 2);
    c.fadeOut = Math.min(c.fadeOut, c.duration / 2);
    op.el.style.left = c.start * z + 'px';
    op.el.style.width = c.duration * z + 'px';
    const wave = op.el.querySelector('.clip-wave');
    if (wave) wave.style.backgroundPosition = `${-((c.in || 0) / speed) * z}px 0`;
    App.emit('change', { from: 'timeline', light: true });
  }

  function onPointerUp() {
    content.removeEventListener('pointermove', onPointerMove);
    content.removeEventListener('pointerup', onPointerUp);
    content.removeEventListener('pointercancel', onPointerUp);
    showSnap(null);
    const cur = op;
    op = null;
    if (!cur || cur.type === 'scrub') return;
    if (cur.type === 'move' && cur.moved) {
      const tg = cur.target;
      if (tg.valid && (tg.start !== cur.orig.start || tg.trackId !== cur.orig.trackId)) {
        App.checkpoint();
        cur.clip.start = tg.start;
        cur.clip.trackId = tg.trackId;
      } else if (!tg.valid) {
        UI.toast('Não cabe ali: já existe outro clipe nesse lugar.', 'warn');
      }
    }
    App.emit('change', { structural: false });
  }

  function onContextMenu(e) {
    e.preventDefault();
    const clipNode = e.target.closest('.clip');
    const row = e.target.closest('.tl-row');
    const t = Math.max(0, tFromClientX(e.clientX));
    if (clipNode) {
      const c = App.clip(clipNode.dataset.id);
      if (!c) return;
      App.select(c.id);
      const m = App.media(c.mediaId);
      UI.contextMenu(e.clientX, e.clientY, [
        { label: 'Dividir no cursor', icon: 'scissors', shortcut: 'S', action: () => App.splitAtPlayhead(), disabled: !(App.time > c.start && App.time < c.start + c.duration) },
        { label: 'Duplicar', icon: 'copy', shortcut: 'Ctrl+D', action: () => App.duplicateClip(c.id) },
        { label: 'Copiar', icon: 'copy', shortcut: 'Ctrl+C', action: () => App.copyClip(c.id) },
        { label: 'Colar no cursor', icon: 'paste', shortcut: 'Ctrl+V', action: () => App.pasteClip(), disabled: !App.clipboard },
        '-',
        { label: 'Separar áudio', icon: 'unlink', action: () => App.detachAudio(c.id), disabled: !(c.kind === 'video' && m && m.hasAudio && !c.muted) },
        { label: 'Ir para o início do clipe', icon: 'skipBack', action: () => App.seek(c.start) },
        '-',
        { label: 'Excluir', icon: 'trash', shortcut: 'Delete', danger: true, action: () => App.deleteClip(c.id) },
        { label: 'Excluir e fechar espaço', icon: 'trash', shortcut: 'Shift+Del', danger: true, action: () => App.deleteClip(c.id, true) },
      ]);
    } else if (row) {
      UI.contextMenu(e.clientX, e.clientY, [
        { label: 'Colar aqui', icon: 'paste', action: () => App.pasteClip(t, row.dataset.track), disabled: !App.clipboard },
        { label: 'Adicionar texto aqui', icon: 'type', action: () => { App.checkpoint(); App.addTextClip(App.TEXT_PRESETS[0], { start: t, trackId: row.dataset.track }); App.emit('change', { structural: true }); App.emit('select'); } },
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
      App.seekGhost = tFromClientX(e.clientX);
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
      if (mediaId) {
        const m = App.media(mediaId);
        if (!m) return;
        await App.maybeMatchAspect(m);
        App.checkpoint();
        App.addMediaClip(m, { start, trackId });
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
      } else if (dt.files && dt.files.length) {
        const paths = [...dt.files].map((f) => window.api.getPathForFile(f)).filter(Boolean);
        App.importFiles(paths, { start, trackId });
      }
    });
  }

  TL.scrollToTime = (t) => { scroller.scrollLeft = t * App.zoom - 40; };
})();
