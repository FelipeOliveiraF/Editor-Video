'use strict';
// Desenho de um quadro do projeto. Usado pela prévia, pelo criador de thumbnail e para gerar
// as imagens de texto/legendas/modelos da exportação — assim o vídeo final fica igual à prévia.
(function () {
  const G = window.Geometry;
  const R = (App.render = {});
  const luts = {}; // caminho -> LUT carregada (ou promessa)

  // ---------- LUTs ----------
  R.lut = (path) => {
    if (!path) return null;
    const e = luts[path];
    if (e && e.data) return e;
    if (!e) {
      luts[path] = { loading: true };
      window.api.readFile(path).then((txt) => { luts[path] = G.parseCube(txt); App.emit('change', { light: true, from: 'lut' }); })
        .catch((err) => { luts[path] = { error: err.message }; UI.toast('Não foi possível ler a LUT: ' + err.message, 'error'); });
    }
    return null;
  };

  // ---------- Formas auxiliares ----------
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
  }
  R.cornerRadius = (clip, w, h) => ((clip.transform.radius || 0) * Math.min(w, h)) / 2;
  R.borderWidth = (clip, w, h) => (clip.transform.border || 0) * Math.min(w, h);

  // Máscara (branco = visível) e borda dos cantos arredondados, desenhadas no tamanho w x h.
  R.maskCanvas = (clip, w, h) => {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const c = cv.getContext('2d');
    c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#fff';
    rr(c, 0, 0, w, h, R.cornerRadius(clip, w, h));
    c.fill();
    return cv;
  };
  R.borderCanvas = (clip, w, h) => {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    drawBorder(cv.getContext('2d'), clip, 0, 0, w, h);
    return cv;
  };
  function drawBorder(c, clip, x, y, w, h) {
    const bw = R.borderWidth(clip, w, h);
    if (bw <= 0) return;
    c.save();
    c.strokeStyle = clip.transform.borderColor || '#ffffff';
    c.lineWidth = bw;
    rr(c, x + bw / 2, y + bw / 2, w - bw, h - bw, Math.max(0, R.cornerRadius(clip, w, h) - bw / 2));
    c.stroke();
    c.restore();
  }

  const scratch = [document.createElement('canvas'), document.createElement('canvas')];
  function layerCanvas(i, w, h) {
    const cv = scratch[i];
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const c = cv.getContext('2d', { willReadFrequently: i === 0 });
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.filter = 'none';
    c.clearRect(0, 0, w, h);
    return { cv, c };
  }

  // Retângulo de origem (com corte) de uma mídia desenhável.
  function srcRect(clip, src) {
    const sw = src.videoWidth || src.naturalWidth || src.width;
    const sh = src.videoHeight || src.naturalHeight || src.height;
    const c = clip.crop || G.defaultCrop();
    return { sx: sw * c.l, sy: sh * c.t, sw: Math.max(1, sw * (1 - c.l - c.r)), sh: Math.max(1, sh * (1 - c.t - c.b)) };
  }

  function applyMask(ctx, mask) {
    if (!mask) return;
    ctx.beginPath();
    if (mask.type === 'rect') ctx.rect(mask.x0, mask.y0, mask.x1 - mask.x0, mask.y1 - mask.y0);
    else ctx.arc(mask.cx, mask.cy, Math.max(0, mask.r), 0, Math.PI * 2);
    ctx.clip();
  }

  // Desenha um clipe de vídeo/foto no contexto, com todos os efeitos.
  function drawMedia(ctx, clip, m, src, W, H, local) {
    const L = G.layout(clip, m, W, H, local);
    const tr = G.transState(clip, local, W, H);
    const alpha = L.opacity * G.fadeAlpha(clip, local) * tr.alpha;
    const box = { clip, cx: L.cx + tr.dx, cy: L.cy + tr.dy, w: L.w * tr.scale, h: L.h * tr.scale, rot: (L.rotation * Math.PI) / 180 };
    if (!src || alpha <= 0.001) return box;
    const r = srcRect(clip, src);
    const tf = clip.transform;
    const css = G.cssFilter(clip.filters, H);

    // Fundo desfocado
    if (tf.fit === 'blur') {
      const cr = Math.max(W / r.sw, H / r.sh) * 1.08;
      const bw = r.sw * cr;
      const bh = r.sh * cr;
      ctx.save();
      applyMask(ctx, tr.mask);
      ctx.globalAlpha = G.fadeAlpha(clip, local) * tr.alpha;
      const sigma = Math.max(W, H) / 40;
      ctx.filter = (css === 'none' ? '' : css + ' ') + `blur(${sigma}px)`;
      ctx.drawImage(src, r.sx, r.sy, r.sw, r.sh, (W - bw) / 2, (H - bh) / 2, bw, bh);
      ctx.restore();
    }

    const w = box.w;
    const h = box.h;
    if (w < 0.5 || h < 0.5) return box;
    const chroma = clip.chroma && clip.chroma.enabled;
    const lut = clip.lut && clip.lut.path ? R.lut(clip.lut.path) : null;
    const needPixels = chroma || lut;
    let drawable = src;
    let dr = r;
    if (needPixels) {
      // Camada reduzida para processar os pixels (chroma key / LUT)
      const k = Math.min(1, 720 / Math.max(w, h));
      const lw = Math.max(2, Math.round(w * k));
      const lh = Math.max(2, Math.round(h * k));
      const { cv, c } = layerCanvas(0, lw, lh);
      c.drawImage(src, r.sx, r.sy, r.sw, r.sh, 0, 0, lw, lh);
      const img = c.getImageData(0, 0, lw, lh);
      if (chroma) G.chromaKeyPixels(img.data, clip.chroma);
      if (lut) G.applyLutPixels(img.data, lut);
      c.putImageData(img, 0, 0);
      drawable = cv;
      dr = { sx: 0, sy: 0, sw: lw, sh: lh };
    }
    if (tr.tint && tr.tintAmt > 0) {
      const lw = Math.max(2, Math.round(Math.min(w, 1280)));
      const lh = Math.max(2, Math.round((h * lw) / w));
      const { cv, c } = layerCanvas(1, lw, lh);
      c.filter = css;
      c.drawImage(drawable, dr.sx, dr.sy, dr.sw, dr.sh, 0, 0, lw, lh);
      c.filter = 'none';
      c.globalCompositeOperation = 'source-atop';
      c.globalAlpha = tr.tintAmt;
      c.fillStyle = tr.tint;
      c.fillRect(0, 0, lw, lh);
      drawable = cv;
      dr = { sx: 0, sy: 0, sw: lw, sh: lh, noFilter: true };
    }

    ctx.save();
    applyMask(ctx, tr.mask);
    ctx.globalAlpha = alpha;
    ctx.translate(box.cx, box.cy);
    ctx.rotate(box.rot);
    if (G.hasRound(clip) && tf.radius > 0) { rr(ctx, -w / 2, -h / 2, w, h, R.cornerRadius(clip, w, h)); ctx.clip(); }
    ctx.save();
    ctx.scale(tf.flipH ? -1 : 1, tf.flipV ? -1 : 1);
    ctx.filter = dr.noFilter ? 'none' : css;
    ctx.drawImage(drawable, dr.sx, dr.sy, dr.sw, dr.sh, -w / 2, -h / 2, w, h);
    ctx.restore();
    ctx.filter = 'none';
    drawBorder(ctx, clip, -w / 2, -h / 2, w, h);
    ctx.restore();
    return box;
  }

  function drawColor(ctx, clip, W, H, local) {
    const tr = G.transState(clip, local, W, H);
    const tf = clip.transform;
    const alpha = (tf.opacity === undefined ? 1 : G.kf(clip, 'opacity', local, tf.opacity)) * G.fadeAlpha(clip, local) * tr.alpha;
    ctx.save();
    applyMask(ctx, tr.mask);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = clip.color;
    ctx.fillRect(tr.dx, tr.dy, W, H);
    if (tr.tint && tr.tintAmt > 0) { ctx.globalAlpha = alpha * tr.tintAmt; ctx.fillStyle = tr.tint; ctx.fillRect(tr.dx, tr.dy, W, H); }
    ctx.restore();
    return { clip, cx: W / 2, cy: H / 2, w: W, h: H, rot: 0 };
  }

  // Desenha o quadro inteiro no instante t.
  // opts.source(clip, media) -> elemento desenhável (ou null); opts.boxes recebe as caixas para clique.
  R.drawFrame = (ctx, W, H, t, opts = {}) => {
    const proj = App.project;
    const clips = proj.clips;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    ctx.fillStyle = proj.settings.background || '#000';
    ctx.fillRect(0, 0, W, H);
    const boxes = opts.boxes || [];
    const visual = proj.tracks.filter((tr) => tr.type === 'video').reverse();
    for (const track of visual) {
      if (track.hidden) continue;
      const tc = clips.filter((c) => c.trackId === track.id && c.kind !== 'audio').sort((a, b) => a.start - b.start);
      for (const clip of tc) {
        if (clip.kind === 'text') continue;
        const local = t - clip.start;
        const ext = G.tailExt(clip, clips);
        if (local < 0 || local >= clip.duration + ext) continue;
        if (clip.kind === 'color') { const b = drawColor(ctx, clip, W, H, local); if (local < clip.duration) boxes.push(b); continue; }
        const m = App.media(clip.mediaId);
        if (!m) continue;
        const src = opts.source ? opts.source(clip, m) : null;
        const b = drawMedia(ctx, clip, m, src, W, H, local);
        if (local < clip.duration) boxes.push(b);
      }
      for (const clip of tc) {
        if (clip.kind !== 'text' || opts.noText) continue;
        const local = t - clip.start;
        if (local < 0 || local >= clip.duration) continue;
        const tf = clip.transform;
        const alpha = G.kf(clip, 'opacity', local, tf.opacity === undefined ? 1 : tf.opacity) * G.fadeAlpha(clip, local);
        const b = App.renderText(ctx, clip, W, H, alpha, local);
        boxes.push({ clip, ...b });
      }
    }
    return boxes;
  };

  // ---------- Texto ----------
  function setFont(ctx, t, size) {
    ctx.font = `${t.italic ? 'italic ' : ''}${t.bold ? 'bold ' : ''}${size}px "${t.font}", Arial, sans-serif`;
  }
  function shadowOf(t, k, size) {
    return t.shadow ? { c: t.shadowColor, b: t.shadowBlur * k, o: Math.max(1, size * 0.03) } : null;
  }
  function paintText(ctx, t, str, x, y, k, size, color) {
    const sh = shadowOf(t, k, size);
    if (t.stroke > 0) {
      ctx.save();
      if (sh) { ctx.shadowColor = sh.c; ctx.shadowBlur = sh.b; ctx.shadowOffsetY = sh.o; }
      ctx.lineWidth = t.stroke * k * 2;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = t.strokeColor;
      ctx.strokeText(str, x, y);
      ctx.restore();
    }
    ctx.save();
    if (sh && !(t.stroke > 0)) { ctx.shadowColor = sh.c; ctx.shadowBlur = sh.b; ctx.shadowOffsetY = sh.o; }
    ctx.fillStyle = color || t.color;
    ctx.fillText(str, x, y);
    ctx.restore();
  }

  // Índice da palavra falada no instante local (legendas).
  function currentWord(words, local) {
    let idx = -1;
    for (let i = 0; i < words.length; i++) if (words[i].s <= local + 1e-4) idx = i; else break;
    return idx;
  }
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  R.wordsValid = (t) => Array.isArray(t.words) && t.words.length > 0 && norm(t.words.map((w) => w.w).join(' ')) === norm(t.content);

  App.renderText = (ctx2, clip, CW, CH, alpha = 1, local = 0) => {
    const t = clip.text;
    if (t.style && t.style !== 'plain' && STYLES[t.style]) return STYLES[t.style](ctx2, clip, CW, CH, alpha, local);
    const k = CH / 1080;
    const an = G.textAnimState(clip, local);
    const size = Math.max(1, t.size * k);
    const words = R.wordsValid(t) ? t.words : null;
    const mode = words ? t.captionMode || 'karaoke' : null;
    const cur = words ? currentWord(words, local) : -1;
    let content = String(t.content || '');
    if (mode === 'word') content = cur >= 0 ? words[cur].w : '';
    const lines = content.split('\n');
    ctx2.save();
    ctx2.globalAlpha = alpha * an.alpha;
    setFont(ctx2, t, size);
    ctx2.textBaseline = 'middle';
    const lh = size * (t.lineHeight || 1.2);
    const widths = lines.map((l) => ctx2.measureText(l).width);
    const maxW = Math.max(size * 0.5, ...widths);
    const totalH = lh * lines.length;
    const cx = (t.x + an.dx) * CW;
    const cy = (t.y + an.dy) * CH;
    const rot = ((clip.transform && clip.transform.rotation) || 0) * Math.PI / 180;
    const padX = size * 0.35;
    const padY = size * 0.18;
    const box = { cx, cy, w: (maxW + padX * 2) * an.scale, h: (totalH + padY * 2) * an.scale, rot };
    if (!content.trim() && !t.bg) { ctx2.restore(); return box; }
    ctx2.translate(cx, cy);
    ctx2.rotate(rot);
    if (an.scale !== 1) ctx2.scale(an.scale, an.scale);
    if (mode === 'word' && t.wordPop !== false && cur >= 0) {
      // pequeno "pulo" a cada palavra nova
      const since = local - words[cur].s;
      const p = G.clamp(since / 0.12, 0, 1);
      const sc = 0.85 + 0.15 * G.ease(p);
      ctx2.scale(sc, sc);
    }
    if (t.bg) {
      ctx2.save();
      ctx2.globalAlpha = alpha * an.alpha * t.bgOpacity;
      ctx2.fillStyle = t.bgColor;
      const bw = maxW + padX * 2;
      const bh = totalH + padY * 2;
      rr(ctx2, -bw / 2, -bh / 2, bw, bh, Math.min(size * 0.2, bh / 2));
      ctx2.fill();
      ctx2.restore();
    }
    const left = -maxW / 2;
    // Quanto do texto aparece (máquina de escrever / palavra por palavra / legenda revelando)
    const totalChars = lines.reduce((s, l) => s + l.length, 0);
    let charLimit = Infinity;
    if (an.revealMode === 'chars') charLimit = Math.floor(an.reveal * totalChars + 1e-6);
    const tokCount = lines.reduce((s, l) => s + l.split(/\s+/).filter(Boolean).length, 0);
    let tokLimit = Infinity;
    if (an.revealMode === 'words') tokLimit = Math.ceil(an.reveal * tokCount - 1e-6);
    if (mode === 'reveal') tokLimit = Math.min(tokLimit, cur + 1);
    const perToken = mode === 'karaoke' || mode === 'reveal' || tokLimit !== Infinity;
    let chars = 0;
    let tokIdx = 0;
    lines.forEach((line, i) => {
      const y = -totalH / 2 + lh * (i + 0.5);
      const lw = widths[i];
      const x0 = t.align === 'left' ? left : t.align === 'right' ? left + maxW - lw : -lw / 2;
      if (!perToken) {
        let str = line;
        if (charLimit !== Infinity) { str = line.slice(0, Math.max(0, charLimit - chars)); chars += line.length; }
        ctx2.textAlign = 'left';
        if (str) paintText(ctx2, t, str, x0, y, k, size);
        return;
      }
      ctx2.textAlign = 'left';
      const toks = line.split(/(\s+)/);
      let x = x0;
      for (const tok of toks) {
        const tw = ctx2.measureText(tok).width;
        if (!tok.trim()) { x += tw; continue; }
        const idx = tokIdx++;
        if (idx >= tokLimit) break;
        const isCur = mode === 'karaoke' && idx === cur;
        if (isCur && t.hlBox) {
          ctx2.save();
          ctx2.fillStyle = t.hlBoxColor || '#7c5cff';
          rr(ctx2, x - size * 0.12, y - size * 0.62, tw + size * 0.24, size * 1.2, size * 0.18);
          ctx2.fill();
          ctx2.restore();
        }
        paintText(ctx2, t, tok, x, y, k, size, isCur ? t.hlColor || '#ffd400' : null);
        x += tw;
      }
    });
    ctx2.restore();
    return box;
  };

  // ---------- Modelos gráficos ----------
  const STYLES = {};

  // Faixa de nome (lower third): barra que desliza, nome e cargo.
  STYLES.lower = (ctx, clip, CW, CH, alpha, local) => {
    const t = clip.text;
    const k = CH / 1080;
    const size = t.size * k;
    const [l1 = '', l2 = ''] = String(t.content || '').split('\n');
    const pIn = G.ease(G.clamp(local / 0.6, 0, 1));
    const pOut = G.ease(G.clamp((clip.duration - local) / 0.5, 0, 1));
    const p = Math.min(pIn, pOut);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.textBaseline = 'middle';
    setFont(ctx, t, size);
    const w1 = ctx.measureText(l1).width;
    const s2 = size * 0.62;
    ctx.font = `${s2}px "${t.font}", Arial, sans-serif`;
    const w2 = l2 ? ctx.measureText(l2).width : 0;
    const pad = size * 0.45;
    const bw = Math.max(w1, w2) + pad * 2;
    const h1 = size * 1.35;
    const h2 = l2 ? s2 * 1.5 : 0;
    const x = t.x * CW;
    const y = t.y * CH - (h1 + h2) / 2;
    const bar = size * 0.16;
    ctx.fillStyle = t.strokeColor || '#7c5cff';
    ctx.fillRect(x, y, bar, (h1 + h2) * Math.min(1, p * 1.5));
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + bar, y, bw * p, h1 + h2);
    ctx.clip();
    ctx.globalAlpha = alpha * t.bgOpacity;
    ctx.fillStyle = t.bgColor;
    ctx.fillRect(x + bar, y, bw, h1);
    if (l2) { ctx.fillStyle = t.strokeColor || '#7c5cff'; ctx.globalAlpha = alpha * Math.max(0.85, t.bgOpacity); ctx.fillRect(x + bar, y + h1, Math.max(w2 + pad * 2, bw * 0.6), h2); }
    ctx.globalAlpha = alpha * G.clamp((p - 0.4) / 0.6, 0, 1);
    setFont(ctx, t, size);
    ctx.textAlign = 'left';
    ctx.fillStyle = t.color;
    ctx.fillText(l1, x + bar + pad, y + h1 / 2);
    if (l2) { ctx.font = `${s2}px "${t.font}", Arial, sans-serif`; ctx.fillStyle = t.color2 || '#ffffff'; ctx.fillText(l2, x + bar + pad, y + h1 + h2 / 2); }
    ctx.restore();
    ctx.restore();
    return { cx: x + (bar + bw) / 2, cy: y + (h1 + h2) / 2, w: bar + bw, h: h1 + h2, rot: 0 };
  };

  // Botão "Inscreva-se" com sininho e clique animado.
  STYLES.subscribe = (ctx, clip, CW, CH, alpha, local) => {
    const t = clip.text;
    const k = CH / 1080;
    const size = t.size * k;
    const d = clip.duration;
    const pIn = G.clamp(local / 0.45, 0, 1);
    const c1 = 1.70158; const c3 = c1 + 1;
    const popIn = pIn >= 1 ? 1 : Math.max(0, 1 + c3 * Math.pow(pIn - 1, 3) + c1 * Math.pow(pIn - 1, 2));
    const pOut = G.ease(G.clamp((d - local) / 0.35, 0, 1));
    const sc = popIn * pOut;
    const clickT = d * 0.45;
    const clicked = local >= clickT;
    const label = clicked ? (String(t.content || '').split('\n')[1] || 'INSCRITO') : (String(t.content || '').split('\n')[0] || 'INSCREVA-SE');
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(t.x * CW, t.y * CH);
    ctx.scale(Math.max(0.001, sc), Math.max(0.001, sc));
    ctx.textBaseline = 'middle';
    ctx.font = `bold ${size}px "${t.font}", Arial, sans-serif`;
    const tw = ctx.measureText(label).width;
    const bh = size * 1.9;
    const bw = tw + size * 1.6;
    const bellR = bh * 0.5;
    const gap = size * 0.5;
    const totalW = bw + gap + bellR * 2;
    const x0 = -totalW / 2;
    // apertar no clique
    const press = clicked && local - clickT < 0.15 ? 0.92 : 1;
    ctx.save();
    ctx.translate(x0 + bw / 2, 0);
    ctx.scale(press, press);
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = size * 0.4;
    ctx.shadowOffsetY = size * 0.08;
    ctx.fillStyle = clicked ? '#606060' : t.bgColor || '#e62117';
    rr(ctx, -bw / 2, -bh / 2, bw, bh, size * 0.3);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(label, 0, size * 0.04);
    ctx.restore();
    // sininho
    const bx = x0 + bw + gap + bellR;
    ctx.save();
    ctx.translate(bx, 0);
    if (clicked) { const w = local - clickT; ctx.rotate(Math.sin(w * 30) * 0.35 * Math.max(0, 1 - w / 0.9)); }
    ctx.fillStyle = clicked ? '#606060' : 'rgba(255,255,255,0.95)';
    ctx.beginPath(); ctx.arc(0, 0, bellR, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = clicked ? '#ffffff' : '#222';
    const b = bellR * 0.5;
    ctx.beginPath();
    ctx.moveTo(-b, b * 0.55);
    ctx.quadraticCurveTo(-b * 0.85, -b * 1.1, 0, -b * 1.05);
    ctx.quadraticCurveTo(b * 0.85, -b * 1.1, b, b * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath(); ctx.arc(0, b * 0.75, b * 0.25, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    // cursor que clica
    if (local > clickT - 0.6 && local < clickT + 0.6) {
      const mp = G.ease(G.clamp((local - (clickT - 0.6)) / 0.55, 0, 1));
      const tx = x0 + bw * 0.62;
      const ty = size * 0.35;
      const px = tx + (1 - mp) * size * 3;
      const py = ty + (1 - mp) * size * 2.2;
      ctx.save();
      ctx.translate(px, py);
      const s = size * 0.05;
      ctx.scale(s, s);
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(0, 22); ctx.lineTo(6, 17); ctx.lineTo(10, 26); ctx.lineTo(14, 24); ctx.lineTo(10, 15); ctx.lineTo(17, 15); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
    return { cx: t.x * CW, cy: t.y * CH, w: totalW * Math.max(0.001, sc), h: bh * Math.max(0.001, sc), rot: 0 };
  };

  // Tela final (últimos segundos): título, dois espaços para vídeos e um para "inscreva-se".
  STYLES.endcard = (ctx, clip, CW, CH, alpha, local) => {
    const t = clip.text;
    const k = CH / 1080;
    const p = G.ease(G.clamp(local / 1, 0, 1));
    const vertical = CH > CW;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    const size = t.size * k;
    setFont(ctx, t, size);
    ctx.globalAlpha = alpha * p;
    paintText(ctx, t, String(t.content || '').split('\n')[0], CW / 2, CH * (vertical ? 0.14 : 0.16) - (1 - p) * size, k, size);
    const label = (s, x, y, w, h, delay) => {
      const q = G.ease(G.clamp((local - delay) / 0.6, 0, 1));
      ctx.save();
      ctx.globalAlpha = alpha * q;
      ctx.translate(x + w / 2, y + h / 2 + (1 - q) * 40 * k);
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 4 * k;
      ctx.setLineDash([16 * k, 10 * k]);
      if (s === 'circle') { ctx.beginPath(); ctx.arc(0, 0, w / 2, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
      else { rr(ctx, -w / 2, -h / 2, w, h, 14 * k); ctx.fill(); ctx.stroke(); }
      ctx.setLineDash([]);
      ctx.fillStyle = '#fff';
      ctx.font = `bold ${30 * k}px "${t.font}", Arial, sans-serif`;
      ctx.fillText(s === 'circle' ? (t.color2Label || 'INSCREVA-SE') : 'ASSISTA TAMBÉM', 0, 0);
      ctx.restore();
    };
    if (!vertical) {
      const vw = CW * 0.30; const vh = (vw * 9) / 16;
      const y = CH * 0.5 - vh / 2 + CH * 0.04;
      label('video', CW * 0.08, y, vw, vh, 0.2);
      label('video', CW * 0.08 + vw + CW * 0.04, y, vw, vh, 0.35);
      const r = CH * 0.27;
      label('circle', CW * 0.92 - r, CH * 0.54 - r / 2, r, r, 0.5);
    } else {
      const vw = CW * 0.8; const vh = (vw * 9) / 16;
      label('video', CW * 0.1, CH * 0.26, vw, vh, 0.2);
      label('video', CW * 0.1, CH * 0.26 + vh + CH * 0.04, vw, vh, 0.35);
      const r = CW * 0.4;
      label('circle', CW / 2 - r / 2, CH * 0.26 + vh * 2 + CH * 0.08, r, r, 0.5);
    }
    ctx.restore();
    return { cx: CW / 2, cy: CH / 2, w: CW, h: CH, rot: 0 };
  };

  R.STYLES = STYLES;
})();
