'use strict';
// Prévia: compõe as faixas num canvas em tempo real e toca o áudio dos clipes.
(function () {
  const G = window.Geometry;
  const P = (App.preview = {});
  let canvas, ctx, stage, W = 1280, H = 720;
  const els = new Map(); // clipId -> <video>/<audio>
  const imgs = new Map(); // caminho -> Image
  let boxes = [];
  let lastTs = 0;
  let drag = null;
  let guides = { x: false, y: false };

  // ---------- Texto (usado também para gerar as imagens de texto na exportação) ----------
  App.renderText = (ctx2, clip, CW, CH, alpha = 1) => {
    const t = clip.text;
    const k = CH / 1080;
    const size = Math.max(1, t.size * k);
    const lines = String(t.content || '').split('\n');
    ctx2.save();
    ctx2.globalAlpha = alpha;
    ctx2.font = `${t.italic ? 'italic ' : ''}${t.bold ? 'bold ' : ''}${size}px "${t.font}", Arial, sans-serif`;
    ctx2.textBaseline = 'middle';
    const lh = size * (t.lineHeight || 1.2);
    const widths = lines.map((l) => ctx2.measureText(l).width);
    const maxW = Math.max(size * 0.5, ...widths);
    const totalH = lh * lines.length;
    const cx = t.x * CW;
    const cy = t.y * CH;
    const rot = ((clip.transform && clip.transform.rotation) || 0) * Math.PI / 180;
    ctx2.translate(cx, cy);
    ctx2.rotate(rot);
    const padX = size * 0.35;
    const padY = size * 0.18;
    if (t.bg) {
      ctx2.save();
      ctx2.globalAlpha = alpha * t.bgOpacity;
      ctx2.fillStyle = t.bgColor;
      const bw = maxW + padX * 2;
      const bh = totalH + padY * 2;
      const r = Math.min(size * 0.2, bh / 2);
      ctx2.beginPath();
      ctx2.roundRect(-bw / 2, -bh / 2, bw, bh, r);
      ctx2.fill();
      ctx2.restore();
    }
    const left = -maxW / 2;
    ctx2.textAlign = t.align;
    const lx = t.align === 'left' ? left : t.align === 'right' ? left + maxW : 0;
    lines.forEach((line, i) => {
      const y = -totalH / 2 + lh * (i + 0.5);
      const sh = t.shadow ? { c: t.shadowColor, b: t.shadowBlur * k, o: Math.max(1, size * 0.03) } : null;
      if (t.stroke > 0) {
        ctx2.save();
        if (sh) { ctx2.shadowColor = sh.c; ctx2.shadowBlur = sh.b; ctx2.shadowOffsetY = sh.o; }
        ctx2.lineWidth = t.stroke * k * 2;
        ctx2.lineJoin = 'round';
        ctx2.strokeStyle = t.strokeColor;
        ctx2.strokeText(line, lx, y);
        ctx2.restore();
      }
      ctx2.save();
      if (sh && !(t.stroke > 0)) { ctx2.shadowColor = sh.c; ctx2.shadowBlur = sh.b; ctx2.shadowOffsetY = sh.o; }
      ctx2.fillStyle = t.color;
      ctx2.fillText(line, lx, y);
      ctx2.restore();
    });
    ctx2.restore();
    return { cx, cy, w: maxW + padX * 2, h: totalH + padY * 2, rot };
  };

  // ---------- Elementos de mídia ----------
  function mediaEl(clip, m) {
    const url = App.fileUrl(App.mc(m).previewPath || m.path);
    let el = els.get(clip.id);
    if (el && el.dataset.src === url) return el;
    if (el) { el.pause(); el.removeAttribute('src'); el.load(); }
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
    if (!im) { im = new Image(); im.src = url; imgs.set(url, im); }
    return im;
  }

  P.cleanup = () => {
    for (const [id, el] of els) {
      const c = App.clip(id);
      if (!c || (c.kind !== 'video' && c.kind !== 'audio')) {
        el.pause(); el.removeAttribute('src'); el.load();
        els.delete(id);
      }
    }
  };

  P.stopAll = () => { for (const el of els.values()) if (!el.paused) el.pause(); };

  // ---------- Sincronização ----------
  function sync() {
    const t = App.time;
    for (const clip of App.project.clips) {
      if (clip.kind !== 'video' && clip.kind !== 'audio') continue;
      const m = App.media(clip.mediaId);
      if (!m || App.mc(m).missing) continue;
      const track = App.track(clip.trackId);
      const local = t - clip.start;
      const active = local >= 0 && local < clip.duration;
      const el = mediaEl(clip, m);
      if (active) {
        const target = (clip.in || 0) + local * (clip.speed || 1);
        const audible = !(track && track.muted) && !clip.muted && (clip.kind === 'audio' || m.hasAudio);
        el.muted = !audible || App.masterMuted;
        el.volume = G.clamp((clip.volume === undefined ? 1 : clip.volume) * G.fadeAlpha(clip, local) * App.masterVolume, 0, 1);
        if (el.playbackRate !== (clip.speed || 1)) el.playbackRate = clip.speed || 1;
        if (App.playing) {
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

  // ---------- Desenho ----------
  function draw() {
    const proj = App.project;
    const t = App.time;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    ctx.fillStyle = proj.settings.background || '#000';
    ctx.fillRect(0, 0, W, H);
    boxes = [];
    const visual = proj.tracks.filter((tr) => tr.type === 'video').reverse();
    for (const track of visual) {
      if (track.hidden) continue;
      for (const clip of proj.clips) {
        if (clip.trackId !== track.id || clip.kind === 'audio') continue;
        const local = t - clip.start;
        if (local < 0 || local >= clip.duration) continue;
        const tr = clip.transform;
        const alpha = (tr.opacity === undefined ? 1 : tr.opacity) * G.fadeAlpha(clip, local);
        if (clip.kind === 'color') {
          ctx.globalAlpha = alpha;
          ctx.fillStyle = clip.color;
          ctx.fillRect(0, 0, W, H);
          ctx.globalAlpha = 1;
          boxes.push({ clip, cx: W / 2, cy: H / 2, w: W, h: H, rot: 0 });
        } else if (clip.kind === 'text') {
          const b = App.renderText(ctx, clip, W, H, alpha);
          boxes.push({ clip, ...b });
        } else {
          const m = App.media(clip.mediaId);
          if (!m) continue;
          const L = G.layout(clip, m, W, H);
          const rot = (L.rotation * Math.PI) / 180;
          boxes.push({ clip, cx: L.cx, cy: L.cy, w: L.w, h: L.h, rot });
          let src = null;
          if (clip.kind === 'image') {
            const im = imageEl(m);
            if (im.complete && im.naturalWidth) src = im;
          } else {
            const el = els.get(clip.id);
            if (el && el.readyState >= 2) src = el;
          }
          if (!src || alpha <= 0) continue;
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.translate(L.cx, L.cy);
          ctx.rotate(rot);
          ctx.scale(tr.flipH ? -1 : 1, tr.flipV ? -1 : 1);
          ctx.filter = G.cssFilter(clip.filters, H);
          ctx.drawImage(src, -L.w / 2, -L.h / 2, L.w, L.h);
          ctx.restore();
        }
      }
    }
    // Contorno do elemento selecionado
    const sel = boxes.find((b) => b.clip.id === App.selectedId);
    if (sel && !App.playing && sel.clip.kind !== 'color') {
      ctx.save();
      ctx.translate(sel.cx, sel.cy);
      ctx.rotate(sel.rot);
      ctx.strokeStyle = '#a78bfa';
      ctx.lineWidth = Math.max(1.5, W / 600);
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(-sel.w / 2, -sel.h / 2, sel.w, sel.h);
      ctx.setLineDash([]);
      ctx.fillStyle = '#a78bfa';
      const s = Math.max(5, W / 220);
      for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) ctx.fillRect((x * sel.w) / 2 - s / 2, (y * sel.h) / 2 - s / 2, s, s);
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
        const dur = App.duration();
        App.time += dt;
        if (App.time >= dur) { App.time = dur; App.play(false); }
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

  P.snapshot = async () => {
    try {
      const prevSel = App.selectedId;
      App.selectedId = null;
      draw();
      const url = canvas.toDataURL('image/png');
      App.selectedId = prevSel;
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

  function onDown(e) {
    if (e.button !== 0) return;
    const p = toCanvas(e);
    // Pega o elemento que está mais à frente sob o mouse
    let found = null;
    for (let i = boxes.length - 1; i >= 0; i--) if (boxes[i].clip.kind !== 'color' && hit(boxes[i], p)) { found = boxes[i]; break; }
    if (!found) { App.select(null); return; }
    App.select(found.clip.id);
    const c = found.clip;
    drag = { id: c.id, p0: p, moved: false, orig: c.kind === 'text' ? { x: c.text.x, y: c.text.y } : { x: c.transform.x, y: c.transform.y }, box: found, key: 'pdrag' + Date.now() };
    canvas.setPointerCapture(e.pointerId);
  }

  function onMove(e) {
    if (!drag) {
      const p = toCanvas(e);
      canvas.style.cursor = boxes.some((b) => b.clip.kind !== 'color' && hit(b, p)) ? 'move' : 'default';
      return;
    }
    const c = App.clip(drag.id);
    if (!c) return;
    const p = toCanvas(e);
    let dx = (p.x - drag.p0.x) / W;
    let dy = (p.y - drag.p0.y) / H;
    if (!drag.moved && Math.hypot(p.x - drag.p0.x, p.y - drag.p0.y) < 3) return;
    if (!drag.moved) { App.checkpoint(drag.key); drag.moved = true; }
    // Ímã no centro
    const isText = c.kind === 'text';
    const baseCx = isText ? drag.orig.x : 0.5 + drag.orig.x;
    const baseCy = isText ? drag.orig.y : 0.5 + drag.orig.y;
    const th = 8 / W;
    guides = { x: false, y: false };
    if (!e.altKey) {
      if (Math.abs(baseCx + dx - 0.5) < th) { dx = 0.5 - baseCx; guides.x = true; }
      if (Math.abs(baseCy + dy - 0.5) < (8 / H)) { dy = 0.5 - baseCy; guides.y = true; }
    }
    if (isText) { c.text.x = drag.orig.x + dx; c.text.y = drag.orig.y + dy; }
    else { c.transform.x = drag.orig.x + dx; c.transform.y = drag.orig.y + dy; }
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
    else c.transform.scale = G.clamp(c.transform.scale * f, 0.05, 10);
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
