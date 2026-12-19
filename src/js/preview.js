'use strict';
// Prévia: compõe as faixas num canvas em tempo real e toca o áudio dos clipes.
(function () {
  const G = window.Geometry;
  const P = (App.preview = {});
  let canvas, ctx, stage, W = 1280, H = 720;
  const els = new Map(); // clipId -> <video>/<audio>
  const imgs = new Map(); // caminho -> Image
  const audioNodes = new Map(); // clipId -> { src, gain, hp, comp, eq, enhanced }
  let actx = null;
  let boxes = [];
  let lastTs = 0;
  let drag = null;
  let guides = { x: false, y: false };
  const duckGain = new Map(); // clipId -> ganho atual do "abaixar música"

  // ---------- Elementos de mídia ----------
  function mediaEl(clip, m) {
    const url = App.fileUrl(App.mc(m).previewPath || m.path);
    let el = els.get(clip.id);
    if (el && el.dataset.src === url) return el;
    if (el) { el.pause(); el.removeAttribute('src'); el.load(); dropAudio(clip.id); }
    el = document.createElement(clip.kind === 'video' ? 'video' : 'audio');
    el.preload = 'auto';
    el.playsInline = true;
    el.dataset.src = url;
    el.src = url;
    els.set(clip.id, el);
    return el;
  }

  function imageEl(m) {
    const url = App.fileUrl(m.path);
    let im = imgs.get(url);
    if (!im) { im = new Image(); im.src = url; im.onload = () => App.emit('change', { light: true, from: 'img' }); imgs.set(url, im); }
    return im;
  }

  // ---------- Áudio da prévia (WebAudio: volume acima de 100%, melhorar voz, abaixar música) ----------
  function audioCtx() {
    if (!actx) {
      try { actx = new AudioContext(); } catch (e) { actx = null; }
    }
    return actx;
  }
  function routeAudio(clip, el) {
    let a = audioNodes.get(clip.id);
    if (a && a.el === el) return a;
    const ac = audioCtx();
    if (!ac) return null;
    try {
      const src = ac.createMediaElementSource(el);
      const gain = ac.createGain();
      const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 80;
      const comp = ac.createDynamicsCompressor(); comp.threshold.value = -20; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.2;
      const eq = ac.createBiquadFilter(); eq.type = 'peaking'; eq.frequency.value = 3000; eq.Q.value = 1.2; eq.gain.value = 3;
      const makeup = ac.createGain(); makeup.gain.value = 1.6;
      a = { el, src, gain, hp, comp, eq, makeup, enhanced: null };
      audioNodes.set(clip.id, a);
      wire(a, G.voiceLevel(clip));
      return a;
    } catch (e) {
      return null;
    }
  }
  function wire(a, enhance) {
    if (a.enhanced === enhance) return;
    const lv = enhance && G.VOICE[enhance];
    if (lv) { a.hp.frequency.value = lv.hp; a.comp.threshold.value = lv.thr; a.comp.ratio.value = lv.ratio; a.makeup.gain.value = lv.makeup; a.eq.gain.value = lv.eq; }
    try { a.src.disconnect(); a.hp.disconnect(); a.comp.disconnect(); a.eq.disconnect(); a.makeup.disconnect(); a.gain.disconnect(); } catch (e) { /* ignora */ }
    if (enhance) { a.src.connect(a.hp); a.hp.connect(a.comp); a.comp.connect(a.makeup); a.makeup.connect(a.eq); a.eq.connect(a.gain); }
    else a.src.connect(a.gain);
    a.gain.connect(actx.destination);
    a.enhanced = enhance;
  }
  function dropAudio(id) {
    const a = audioNodes.get(id);
    if (!a) return;
    try { a.src.disconnect(); a.gain.disconnect(); } catch (e) { /* ignora */ }
    audioNodes.delete(id);
  }

  P.cleanup = () => {
    for (const [id, el] of els) {
      const c = App.clip(id);
      if (!c || (c.kind !== 'video' && c.kind !== 'audio')) {
        el.pause(); el.removeAttribute('src'); el.load();
        els.delete(id);
        dropAudio(id);
      }
    }
  };

  P.stopAll = () => { for (const el of els.values()) if (!el.paused) el.pause(); };

  // Nível de voz (0..1) num instante, a partir da análise de volume das mídias (para "abaixar música").
  function voiceActive(t) {
    for (const c of App.project.clips) {
      if (c.muted) continue;
      const tr = App.track(c.trackId);
      if (!tr || tr.muted || tr.role === 'music') continue;
      if (!(c.kind === 'audio' || c.kind === 'video')) continue;
      const local = t - c.start;
      if (local < 0 || local >= c.duration) continue;
      const m = App.media(c.mediaId);
      const lv = m && App.mc(m).levels;
      if (!lv) continue;
      const mt = (c.in || 0) + local * (c.speed || 1);
      const i = Math.floor(mt * 30);
      let peak = 0;
      for (let j = i - 3; j <= i + 3; j++) if (j >= 0 && j < lv.length) peak = Math.max(peak, lv[j]);
      if (peak * (c.volume === undefined ? 1 : c.volume) > 0.06) return true;
    }
    return false;
  }

  // ---------- Sincronização ----------
  let lastSync = 0;
  function sync() {
    const t = App.time;
    const clips = App.project.clips;
    const settings = App.project.audio || {};
    const now = performance.now();
    const dt = Math.min(0.1, (now - lastSync) / 1000);
    lastSync = now;
    const duckOn = settings.duck && App.playing ? voiceActive(t) : false;
    for (const clip of clips) {
      if (clip.kind !== 'video' && clip.kind !== 'audio') continue;
      const m = App.media(clip.mediaId);
      if (!m || App.mc(m).missing) continue;
      const track = App.track(clip.trackId);
      const local = t - clip.start;
      const ext = clip.kind === 'video' ? G.tailExt(clip, clips) : 0;
      const active = local >= 0 && local < clip.duration + ext;
      const el = mediaEl(clip, m);
      if (active) {
        // não passa do último quadro (na extensão da transição o vídeo fica parado no fim)
        const target = Math.min((clip.in || 0) + local * (clip.speed || 1), m.duration ? m.duration - 0.04 : Infinity);
        const audible = !(track && track.muted) && !clip.muted && (clip.kind === 'audio' || m.hasAudio);
        // volume: keyframes, fades, transição (o anterior some enquanto o próximo entra)
        let v = G.kf(clip, 'volume', local, clip.volume === undefined ? 1 : clip.volume);
        v *= G.fadeAlpha(clip, Math.min(local, clip.duration));
        if (local >= clip.duration && ext > 0) v *= G.clamp(1 - (local - clip.duration) / ext, 0, 1);
        const trD = clip.kind === 'video' ? G.transDur(clip) : 0;
        if (trD && local < trD && G.prevAdjacent(clip, clips)) v *= G.clamp(local / trD, 0, 1);
        if (track && track.role === 'music') {
          const target2 = duckOn ? settings.duckLevel || 0.3 : 1;
          let g = duckGain.has(clip.id) ? duckGain.get(clip.id) : 1;
          const rate = target2 < g ? 6 : 1.5; // desce rápido, sobe devagar
          g += (target2 - g) * Math.min(1, rate * dt);
          duckGain.set(clip.id, g);
          v *= g;
        }
        v *= App.masterVolume;
        if (!audible || App.masterMuted) v = 0;
        const a = audible ? routeAudio(clip, el) : null;
        if (a) {
          wire(a, G.voiceLevel(clip));
          el.muted = false;
          el.volume = 1;
          a.gain.gain.value = Math.max(0, v);
        } else {
          el.muted = v <= 0;
          el.volume = G.clamp(v, 0, 1);
        }
        if (el.playbackRate !== (clip.speed || 1)) el.playbackRate = clip.speed || 1;
        if (App.playing) {
          if (actx && actx.state === 'suspended') actx.resume();
          if (Math.abs(el.currentTime - target) > 0.3 && !el.seeking) el.currentTime = target;
          if (el.paused) el.play().catch(() => {});
        } else {
          if (!el.paused) el.pause();
          if (Math.abs(el.currentTime - target) > 0.02 && !el.seeking) el.currentTime = target;
        }
      } else {
        if (!el.paused) el.pause();
        if (local < 0 && local > -2 && Math.abs(el.currentTime - (clip.in || 0)) > 0.05 && !el.seeking) el.currentTime = clip.in || 0;
      }
    }
  }

  // Fonte desenhável de um clipe (vídeo pronto ou imagem carregada).
  P.source = (clip, m) => {
    if (clip.kind === 'image') {
      const im = imageEl(m);
      return im.complete && im.naturalWidth ? im : null;
    }
    const el = els.get(clip.id);
    return el && el.readyState >= 2 ? el : null;
  };

  // ---------- Desenho ----------
  function draw() {
    boxes = App.render.drawFrame(ctx, W, H, App.time, { source: P.source });
    // Contorno dos elementos selecionados
    if (!App.playing && !P.hideSelection) {
      for (const sel of boxes) {
        if (!App.isSelected(sel.clip.id) || sel.clip.kind === 'color') continue;
        ctx.save();
        ctx.translate(sel.cx, sel.cy);
        ctx.rotate(sel.rot);
        ctx.strokeStyle = sel.clip.id === App.selectedId ? '#e9a23b' : 'rgba(233,162,59,0.6)';
        ctx.lineWidth = Math.max(1.5, W / 600);
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(-sel.w / 2, -sel.h / 2, sel.w, sel.h);
        ctx.setLineDash([]);
        if (sel.clip.id === App.selectedId) {
          ctx.fillStyle = '#e9a23b';
          const s = Math.max(5, W / 220);
          for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) ctx.fillRect((x * sel.w) / 2 - s / 2, (y * sel.h) / 2 - s / 2, s, s);
        }
        ctx.restore();
      }
    }
    // Área segura para Shorts/Reels (interface do app cobre as bordas)
    if (App.showSafe && !App.playing) {
      ctx.save();
      ctx.strokeStyle = 'rgba(56,189,248,0.7)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      if (H > W) ctx.strokeRect(W * 0.06, H * 0.12, W * 0.76, H * 0.66);
      else ctx.strokeRect(W * 0.05, H * 0.05, W * 0.9, H * 0.9);
      ctx.restore();
    }
    if (drag && drag.moved) {
      ctx.save();
      ctx.strokeStyle = '#f472b6';
      ctx.lineWidth = 1;
      if (guides.x) { ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); ctx.stroke(); }
      if (guides.y) { ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke(); }
      ctx.restore();
    }
  }

  function loop(ts) {
    const dt = lastTs ? Math.min(0.1, (ts - lastTs) / 1000) : 0;
    lastTs = ts;
    if (App.project) {
      if (App.playing) {
        const end = App.playEnd ? App.playEnd() : App.duration();
        App.time += dt;
        if (App.time >= end) { App.time = end; App.play(false); }
        App.emit('time');
      }
      try { sync(); draw(); } catch (e) { console.error(e); }
    }
    requestAnimationFrame(loop);
  }

  // ---------- Tamanho ----------
  P.setup = () => {
    const s = App.project.settings;
    const k = Math.min(1, 1600 / s.width, 900 / s.height);
    W = Math.round(s.width * k);
    H = Math.round(s.height * k);
    canvas.width = W;
    canvas.height = H;
    P.fit();
  };

  P.fit = () => {
    const r = stage.getBoundingClientRect();
    const ar = W / H;
    let cw = r.width - 24;
    let ch = cw / ar;
    if (ch > r.height - 24) { ch = r.height - 24; cw = ch * ar; }
    canvas.style.width = Math.max(10, cw) + 'px';
    canvas.style.height = Math.max(10, ch) + 'px';
  };

  // Quadro atual em alta resolução (para foto do quadro e thumbnail).
  P.renderFrame = (w, h, t = App.time) => {
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    App.render.drawFrame(cv.getContext('2d'), w, h, t, { source: P.source });
    return cv;
  };

  // Quadro no instante t, esperando os vídeos chegarem nesse ponto (modo linha de comando).
  P.frameAt = async (t, w, h) => {
    App.play(false);
    App.time = Math.max(0, t);
    const t0 = performance.now();
    for (;;) {
      sync();
      let ready = true;
      for (const clip of App.project.clips) {
        const local = t - clip.start;
        if (local < 0 || local >= clip.duration + G.tailExt(clip, App.project.clips)) continue;
        const m = App.media(clip.mediaId);
        if (!m) continue;
        if (clip.kind === 'image') { const im = imageEl(m); if (!(im.complete && im.naturalWidth)) ready = false; }
        if (clip.kind === 'video') { const el = mediaEl(clip, m); const target = Math.min((clip.in || 0) + local * (clip.speed || 1), m.duration ? m.duration - 0.04 : Infinity); if (el.seeking || el.readyState < 2 || Math.abs(el.currentTime - target) > 0.05) ready = false; }
      }
      if (clip0Lut()) ready = false;
      if (ready || performance.now() - t0 > 8000) break;
      await new Promise((r) => setTimeout(r, 30));
    }
    return P.renderFrame(w, h, t);
  };
  const clip0Lut = () => App.project.clips.some((c) => c.lut && c.lut.path && !App.render.lut(c.lut.path));

  P.snapshot = async () => {
    try {
      const s = App.project.settings;
      const url = P.renderFrame(s.width, s.height).toDataURL('image/png');
      const p = await window.api.savePng(url, (App.project.name || 'quadro') + ' ' + UI.fmtTime(App.time, false).replace(/:/g, '-'));
      if (p) UI.toast('Imagem salva');
    } catch (e) {
      UI.toast('Não foi possível capturar o quadro: ' + e.message, 'error');
    }
  };

  // ---------- Interação: arrastar e redimensionar na tela ----------
  function toCanvas(e) {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  }

  function hit(b, p) {
    const dx = p.x - b.cx;
    const dy = p.y - b.cy;
    const c = Math.cos(-b.rot);
    const s = Math.sin(-b.rot);
    const x = dx * c - dy * s;
    const y = dx * s + dy * c;
    return Math.abs(x) <= b.w / 2 && Math.abs(y) <= b.h / 2;
  }

  // Valor atual de uma propriedade animável (respeita keyframes).
  function propNow(c, prop) {
    const local = App.time - c.start;
    return G.kf(c, prop, local, c.transform[prop]);
  }

  // Canto (alça) do clipe selecionado sob o ponteiro: [sx, sy] ou null.
  function cornerAt(p) {
    const c = App.selected();
    if (!c || c.kind === 'text' || c.kind === 'audio' || c.kind === 'color') return null;
    const b = boxes.find((x) => x.clip.id === c.id);
    if (!b) return null;
    const dx = p.x - b.cx;
    const dy = p.y - b.cy;
    const co = Math.cos(-b.rot);
    const si = Math.sin(-b.rot);
    const x = dx * co - dy * si;
    const y = dx * si + dy * co;
    const tol = Math.max(10, W / 90);
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) if (Math.abs(x - (sx * b.w) / 2) <= tol && Math.abs(y - (sy * b.h) / 2) <= tol) return { b, sx, sy };
    return null;
  }

  function onDown(e) {
    if (e.button !== 0) return;
    const p = toCanvas(e);
    // Redimensionar pelo canto
    const corner = cornerAt(p);
    if (corner) {
      const c = corner.b.clip;
      drag = { id: c.id, p0: p, moved: false, resize: corner, orig: { scale: propNow(c, 'scale'), x: propNow(c, 'x'), y: propNow(c, 'y') }, key: 'presize' + Date.now() };
      canvas.setPointerCapture(e.pointerId);
      return;
    }
    let found = null;
    for (let i = boxes.length - 1; i >= 0; i--) if (boxes[i].clip.kind !== 'color' && hit(boxes[i], p)) { found = boxes[i]; break; }
    if (!found) { App.select(null); return; }
    App.select(found.clip.id);
    const c = found.clip;
    const isText = c.kind === 'text';
    drag = { id: c.id, p0: p, moved: false, orig: isText ? { x: c.text.x, y: c.text.y } : { x: propNow(c, 'x'), y: propNow(c, 'y') }, box: found, key: 'pdrag' + Date.now() };
    canvas.setPointerCapture(e.pointerId);
  }

  function onMove(e) {
    if (!drag) {
      const p = toCanvas(e);
      const corner = cornerAt(p);
      canvas.style.cursor = corner ? (corner.sx === corner.sy ? 'nwse-resize' : 'nesw-resize') : boxes.some((b) => b.clip.kind !== 'color' && hit(b, p)) ? 'move' : 'default';
      return;
    }
    const c = App.clip(drag.id);
    if (!c) return;
    const p = toCanvas(e);
    if (drag.resize) {
      if (!drag.moved && Math.hypot(p.x - drag.p0.x, p.y - drag.p0.y) < 3) return;
      if (!drag.moved) { App.checkpoint(drag.key); drag.moved = true; }
      const { b, sx, sy } = drag.resize;
      const co = Math.cos(b.rot);
      const si = Math.sin(b.rot);
      const rot = (x, y) => ({ x: x * co - y * si, y: x * si + y * co });
      // canto oposto fica parado
      const off = rot((-sx * b.w) / 2, (-sy * b.h) / 2);
      const ax = b.cx + off.x;
      const ay = b.cy + off.y;
      const v = { x: p.x - ax, y: p.y - ay };
      const lx = v.x * co + v.y * si;
      const ly = -v.x * si + v.y * co;
      const f = G.clamp(Math.max((lx * sx) / b.w, (ly * sy) / b.h), 0.05, 20);
      const half = rot((sx * b.w * f) / 2, (sy * b.h * f) / 2);
      App.setAnimProp(c, 'scale', G.clamp(drag.orig.scale * f, 0.02, 10));
      App.setAnimProp(c, 'x', (ax + half.x) / W - 0.5);
      App.setAnimProp(c, 'y', (ay + half.y) / H - 0.5);
      App.emit('change', { from: 'preview', light: true });
      return;
    }
    let dx = (p.x - drag.p0.x) / W;
    let dy = (p.y - drag.p0.y) / H;
    if (!drag.moved && Math.hypot(p.x - drag.p0.x, p.y - drag.p0.y) < 3) return;
    if (!drag.moved) { App.checkpoint(drag.key); drag.moved = true; }
    const isText = c.kind === 'text';
    const baseCx = isText ? drag.orig.x : 0.5 + drag.orig.x;
    const baseCy = isText ? drag.orig.y : 0.5 + drag.orig.y;
    guides = { x: false, y: false };
    if (!e.altKey) {
      if (Math.abs(baseCx + dx - 0.5) < 8 / W) { dx = 0.5 - baseCx; guides.x = true; }
      if (Math.abs(baseCy + dy - 0.5) < 8 / H) { dy = 0.5 - baseCy; guides.y = true; }
    }
    if (isText) { c.text.x = drag.orig.x + dx; c.text.y = drag.orig.y + dy; }
    else {
      App.setAnimProp(c, 'x', drag.orig.x + dx);
      App.setAnimProp(c, 'y', drag.orig.y + dy);
    }
    App.emit('change', { from: 'preview', light: true });
  }

  function onUp() {
    if (drag && drag.moved) App.emit('change', { from: 'preview-end', light: true });
    drag = null;
    guides = { x: false, y: false };
  }

  function onWheel(e) {
    const c = App.selected();
    if (!c || c.kind === 'audio' || c.kind === 'color') return;
    const p = toCanvas(e);
    const b = boxes.find((x) => x.clip.id === c.id);
    if (!b || !hit(b, p)) return;
    e.preventDefault();
    App.checkpoint('pwheel' + c.id);
    const f = Math.exp(-e.deltaY * 0.0015);
    if (c.kind === 'text') c.text.size = G.clamp(c.text.size * f, 8, 600);
    else App.setAnimProp(c, 'scale', G.clamp(propNow(c, 'scale') * f, 0.05, 10));
    App.emit('change', { from: 'preview-end', light: true });
  }

  P.init = () => {
    stage = document.getElementById('preview-stage');
    canvas = document.getElementById('preview-canvas');
    ctx = canvas.getContext('2d');
    App.masterVolume = 1;
    App.masterMuted = false;
    new ResizeObserver(() => P.fit()).observe(stage);
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('dblclick', () => {
      const c = App.selected();
      if (c && c.kind === 'text') { const ta = document.querySelector('#inspector textarea'); if (ta) { ta.focus(); ta.select(); } }
    });
    App.on('project', P.setup);
    App.on('project-settings', P.setup);
    App.on('change', (d) => { if (d && d.structural) P.cleanup(); });
    App.on('play', () => { if (!App.playing) P.stopAll(); });
    requestAnimationFrame(loop);
  };
})();
