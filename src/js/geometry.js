// Cálculos compartilhados entre a prévia (canvas) e a exportação (FFmpeg),
// para que o resultado exportado seja igual ao que se vê na tela.
(function (root) {
  'use strict';
  const G = {};

  G.clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const n = (v) => Number((+v).toFixed(5));
  G.num = n;

  G.defaultTransform = () => ({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, flipH: false, flipV: false, fit: 'contain', radius: 0, border: 0, borderColor: '#ffffff' });
  G.defaultFilters = () => ({ brightness: 0, contrast: 1, saturation: 1, sepia: 0, hue: 0, blur: 0 });
  G.defaultCrop = () => ({ l: 0, t: 0, r: 0, b: 0 });
  G.defaultChroma = () => ({ enabled: false, color: '#00ff00', similarity: 0.3, blend: 0.1 });

  // ---------- Tratamento de voz (níveis) ----------
  // clip.enhance: false | 'leve' | 'normal' | 'forte' (true = 'normal', de versões antigas)
  G.VOICE = {
    leve: { name: 'Leve', desc: 'Tira o chiado e dá um pouco de presença', hp: 70, thr: -18, ratio: 2, makeup: 1.3, eq: 2,
      ff: 'highpass=f=70,afftdn=nf=-20,acompressor=threshold=0.125:ratio=2:attack=15:release=250:makeup=1.3,equalizer=f=3000:t=q:w=1.2:g=2' },
    normal: { name: 'Padrão', desc: 'Voz limpa e no mesmo volume do começo ao fim', hp: 80, thr: -20, ratio: 3, makeup: 1.6, eq: 3,
      ff: 'highpass=f=80,afftdn=nf=-25,acompressor=threshold=0.1:ratio=3:attack=10:release=200:makeup=1.6,equalizer=f=3000:t=q:w=1.2:g=3' },
    forte: { name: 'Forte', desc: 'Para sala com barulho: corta ruído entre as falas e suaviza o "s"', hp: 100, thr: -22, ratio: 4, makeup: 2, eq: 4,
      ff: 'highpass=f=100,afftdn=nf=-30:tn=1,agate=threshold=0.02:ratio=3:attack=5:release=250,deesser=i=0.4,acompressor=threshold=0.08:ratio=4:attack=8:release=180:makeup=2,equalizer=f=3000:t=q:w=1.2:g=4,equalizer=f=200:t=q:w=1:g=-2' },
  };
  G.voiceLevel = (clip) => (!clip || !clip.enhance ? null : clip.enhance === true ? 'normal' : G.VOICE[clip.enhance] ? clip.enhance : 'normal');

  // ---------- Suavização (easing) ----------
  G.ease = (p, e) => (e === 'linear' ? p : p * p * (3 - 2 * p));
  const easeExpr = (P, e) => (e === 'linear' ? P : `(${P})*(${P})*(3-2*(${P}))`);

  // ---------- Keyframes (animação de propriedades) ----------
  // clip.keyframes = { scale: [{t, v, e}], x, y, rotation, opacity, volume }  (t = segundos desde o início do clipe)
  G.KF_PROPS = ['scale', 'x', 'y', 'rotation', 'opacity', 'volume'];
  G.kfList = (clip, prop) => {
    const k = clip && clip.keyframes && clip.keyframes[prop];
    return k && k.length ? k.slice().sort((a, b) => a.t - b.t) : null;
  };
  G.hasKf = (clip, prop) => !!G.kfList(clip, prop);
  G.hasAnyKf = (clip) => G.KF_PROPS.some((p) => G.hasKf(clip, p));

  G.kf = (clip, prop, local, base) => {
    const k = G.kfList(clip, prop);
    if (!k) return base;
    if (local <= k[0].t) return k[0].v;
    for (let i = 0; i < k.length - 1; i++) {
      const a = k[i];
      const b = k[i + 1];
      if (local < b.t) {
        const span = Math.max(1e-6, b.t - a.t);
        return a.v + (b.v - a.v) * G.ease((local - a.t) / span, b.e);
      }
    }
    return k[k.length - 1].v;
  };

  // A mesma curva como expressão do FFmpeg (T = variável de tempo local).
  G.kfExpr = (clip, prop, base, T) => {
    const k = G.kfList(clip, prop);
    if (!k) return String(n(base));
    let expr = String(n(k[k.length - 1].v));
    for (let i = k.length - 2; i >= 0; i--) {
      const a = k[i];
      const b = k[i + 1];
      const span = Math.max(1e-6, b.t - a.t);
      const P = `(${T}-${n(a.t)})/${n(span)}`;
      expr = `if(lt(${T},${n(b.t)}),${n(a.v)}+(${n(b.v - a.v)})*${easeExpr(P, b.e)},${expr})`;
    }
    return `if(lt(${T},${n(k[0].t)}),${n(k[0].v)},${expr})`;
  };

  G.kfMax = (clip, prop, base) => {
    const k = G.kfList(clip, prop);
    return k ? Math.max(...k.map((x) => x.v)) : base;
  };

  // Transformação efetiva num instante (com keyframes aplicados).
  G.xform = (clip, local) => {
    const t = clip.transform || G.defaultTransform();
    return {
      scale: G.kf(clip, 'scale', local, t.scale),
      x: G.kf(clip, 'x', local, t.x),
      y: G.kf(clip, 'y', local, t.y),
      rotation: G.kf(clip, 'rotation', local, t.rotation || 0),
      opacity: G.kf(clip, 'opacity', local, t.opacity === undefined ? 1 : t.opacity),
    };
  };

  // ---------- Corte das bordas ----------
  G.hasCrop = (c) => !!c && (c.l > 0 || c.t > 0 || c.r > 0 || c.b > 0);
  // Tamanho da mídia depois do corte.
  G.srcSize = (clip, media, W, H) => {
    const sw = media && media.width ? media.width : W;
    const sh = media && media.height ? media.height : H;
    const c = clip.crop || G.defaultCrop();
    return { sw, sh, cw: Math.max(2, sw * (1 - c.l - c.r)), ch: Math.max(2, sh * (1 - c.t - c.b)) };
  };

  // Tamanho "base" (escala 1) do clipe no quadro.
  G.baseSize = (clip, media, W, H) => {
    const t = clip.transform || G.defaultTransform();
    const { cw, ch } = G.srcSize(clip, media, W, H);
    const r = t.fit === 'cover' ? Math.max(W / cw, H / ch) : Math.min(W / cw, H / ch);
    return { w: cw * r, h: ch * r };
  };

  // Tamanho de referência usado na exportação (maior escala que o clipe atinge), sempre par.
  const even = (v) => Math.max(2, Math.round(v / 2) * 2);
  G.even = even;
  G.refSize = (clip, media, W, H) => {
    const b = G.baseSize(clip, media, W, H);
    const t = clip.transform || G.defaultTransform();
    const s = G.clamp(G.kfMax(clip, 'scale', t.scale), 0.01, 4);
    return { w: even(b.w * s), h: even(b.h * s), s };
  };
  G.hasRound = (clip) => { const t = clip.transform || {}; return (t.radius || 0) > 0 || (t.border || 0) > 0; };

  // Retângulo do clipe na tela (antes da rotação), em pixels do quadro W x H.
  G.layout = (clip, media, W, H, local = 0) => {
    const b = G.baseSize(clip, media, W, H);
    const x = G.xform(clip, local);
    return { w: b.w * x.scale, h: b.h * x.scale, cx: W / 2 + x.x * W, cy: H / 2 + x.y * H, rotation: x.rotation, opacity: x.opacity, scale: x.scale };
  };

  // Opacidade extra causada por fade de entrada/saída, no tempo local do clipe.
  G.fadeAlpha = (clip, local) => {
    let a = 1;
    if (clip.fadeIn > 0) a *= G.clamp(local / clip.fadeIn, 0, 1);
    if (clip.fadeOut > 0) a *= G.clamp((clip.duration - local) / clip.fadeOut, 0, 1);
    return a;
  };

  // ---------- Transições entre clipes ----------
  G.TRANSITIONS = [
    { id: 'none', name: 'Corte seco' },
    { id: 'fade', name: 'Dissolver' },
    { id: 'black', name: 'Passar pelo preto' },
    { id: 'white', name: 'Flash branco' },
    { id: 'slideleft', name: 'Deslizar para a esquerda' },
    { id: 'slideright', name: 'Deslizar para a direita' },
    { id: 'slideup', name: 'Deslizar para cima' },
    { id: 'slidedown', name: 'Deslizar para baixo' },
    { id: 'wipeleft', name: 'Cortina para a esquerda' },
    { id: 'wiperight', name: 'Cortina para a direita' },
    { id: 'wipeup', name: 'Cortina para cima' },
    { id: 'wipedown', name: 'Cortina para baixo' },
    { id: 'zoom', name: 'Zoom' },
    { id: 'circle', name: 'Círculo abrindo' },
  ];

  G.transDur = (clip) => {
    const tr = clip.transition;
    if (!tr || !tr.type || tr.type === 'none' || !(tr.duration > 0)) return 0;
    return Math.min(tr.duration, clip.duration * 0.9);
  };

  // Clipe imediatamente anterior na mesma faixa (encostado).
  G.prevAdjacent = (clip, clips) => clips.find((c) => c !== clip && c.id !== clip.id && c.trackId === clip.trackId && c.kind !== 'audio' && Math.abs(c.start + c.duration - clip.start) < 0.05);
  G.nextAdjacent = (clip, clips) => clips.find((c) => c !== clip && c.id !== clip.id && c.trackId === clip.trackId && c.kind !== 'audio' && Math.abs(clip.start + clip.duration - c.start) < 0.05);

  // Quanto o clipe precisa continuar aparecendo depois do fim por causa da transição do próximo.
  G.tailExt = (clip, clips) => {
    if (clip.kind === 'audio' || clip.kind === 'text') return 0;
    const nx = G.nextAdjacent(clip, clips);
    return nx && nx.kind !== 'text' ? G.transDur(nx) : 0;
  };

  // Estado da transição de entrada no tempo local.
  G.transState = (clip, local, W, H) => {
    const D = G.transDur(clip);
    const type = D > 0 ? clip.transition.type : 'none';
    const s = { active: false, alpha: 1, tint: null, tintAmt: 0, dx: 0, dy: 0, scale: 1, mask: null };
    if (type === 'none' || local >= D) return s;
    const p = G.clamp(local / D, 0, 1);
    const E = G.ease(p);
    s.active = true;
    switch (type) {
      case 'fade': s.alpha = p; break;
      case 'black': s.alpha = Math.min(1, 2 * p); s.tint = '#000000'; s.tintAmt = 1 - G.clamp(2 * p - 1, 0, 1); break;
      case 'white': s.tint = '#ffffff'; s.tintAmt = 1 - p; break;
      case 'slideleft': s.dx = W * (1 - E); break;
      case 'slideright': s.dx = -W * (1 - E); break;
      case 'slideup': s.dy = H * (1 - E); break;
      case 'slidedown': s.dy = -H * (1 - E); break;
      case 'wipeleft': s.mask = { type: 'rect', x0: W * (1 - E), y0: 0, x1: W, y1: H }; break;
      case 'wiperight': s.mask = { type: 'rect', x0: 0, y0: 0, x1: W * E, y1: H }; break;
      case 'wipeup': s.mask = { type: 'rect', x0: 0, y0: H * (1 - E), x1: W, y1: H }; break;
      case 'wipedown': s.mask = { type: 'rect', x0: 0, y0: 0, x1: W, y1: H * E }; break;
      case 'zoom': s.scale = 0.5 + 0.5 * E; s.alpha = p; break;
      case 'circle': s.mask = { type: 'circle', cx: W / 2, cy: H / 2, r: Math.hypot(W / 2, H / 2) * E }; break;
    }
    return s;
  };

  // Partes da transição em expressões do FFmpeg. T = tempo local.
  G.transFF = (clip, W, H, T) => {
    const D = G.transDur(clip);
    if (!D) return null;
    const type = clip.transition.type;
    const P = `clip(${T}/${n(D)},0,1)`;
    const E = easeExpr(P, 'ease');
    const r = { D, type, alphaFades: [], tintFade: null, dx: null, dy: null, scaleMul: null, maskA: null };
    switch (type) {
      case 'fade': r.alphaFades.push(`fade=t=in:st=0:d=${n(D)}:alpha=1`); break;
      case 'black':
        r.tintFade = `fade=t=in:st=${n(D / 2)}:d=${n(D / 2)}:color=black`;
        r.alphaFades.push(`fade=t=in:st=0:d=${n(D / 2)}:alpha=1`);
        break;
      case 'white': r.tintFade = `fade=t=in:st=0:d=${n(D)}:color=white`; break;
      case 'slideleft': r.dx = `if(lt(${T},${n(D)}),${W}*(1-${E}),0)`; break;
      case 'slideright': r.dx = `if(lt(${T},${n(D)}),-${W}*(1-${E}),0)`; break;
      case 'slideup': r.dy = `if(lt(${T},${n(D)}),${H}*(1-${E}),0)`; break;
      case 'slidedown': r.dy = `if(lt(${T},${n(D)}),-${H}*(1-${E}),0)`; break;
      case 'zoom': r.scaleMul = `if(lt(${T},${n(D)}),0.5+0.5*${E},1)`; r.alphaFades.push(`fade=t=in:st=0:d=${n(D)}:alpha=1`); break;
      // Máscaras: usam coordenadas do quadro (X+OX, Y+OY), OX/OY = posição do clipe
      case 'wipeleft': r.maskA = (OX, OY) => `gte(X+${OX},${W}*(1-${E}))`; break;
      case 'wiperight': r.maskA = (OX, OY) => `lte(X+${OX},${W}*${E})`; break;
      case 'wipeup': r.maskA = (OX, OY) => `gte(Y+${OY},${H}*(1-${E}))`; break;
      case 'wipedown': r.maskA = (OX, OY) => `lte(Y+${OY},${H}*${E})`; break;
      case 'circle': r.maskA = (OX, OY) => `lte(hypot(X+${OX}-${W / 2},Y+${OY}-${H / 2}),${n(Math.hypot(W / 2, H / 2))}*${E})`; break;
    }
    return r;
  };

  // ---------- Filtros de cor ----------
  G.hasFilters = (f) => f && (f.brightness !== 0 || f.contrast !== 1 || f.saturation !== 1 || f.sepia > 0 || f.hue !== 0 || f.blur > 0);

  // Filtro CSS usado no canvas da prévia. H = altura do quadro (desfoque é relativo a 1080p).
  G.cssFilter = (f, H) => {
    if (!G.hasFilters(f)) return 'none';
    const parts = [];
    if (f.brightness !== 0) parts.push(`brightness(${1 + f.brightness})`);
    if (f.contrast !== 1) parts.push(`contrast(${f.contrast})`);
    if (f.saturation !== 1) parts.push(`saturate(${f.saturation})`);
    if (f.sepia > 0) parts.push(`sepia(${f.sepia})`);
    if (f.hue !== 0) parts.push(`hue-rotate(${f.hue}deg)`);
    if (f.blur > 0) parts.push(`blur(${(f.blur * H) / 1080}px)`);
    return parts.join(' ');
  };

  // Os mesmos filtros, em sintaxe do FFmpeg.
  G.ffFilters = (f, H) => {
    if (!G.hasFilters(f)) return [];
    const parts = [];
    if (f.brightness !== 0) {
      const m = n(1 + f.brightness);
      parts.push(`colorchannelmixer=rr=${m}:gg=${m}:bb=${m}`);
    }
    if (f.contrast !== 1 || f.saturation !== 1) parts.push(`eq=contrast=${n(f.contrast)}:saturation=${n(f.saturation)}`);
    if (f.sepia > 0) {
      const a = 1 - f.sepia;
      const m = [
        0.393 + 0.607 * a, 0.769 - 0.769 * a, 0.189 - 0.189 * a,
        0.349 - 0.349 * a, 0.686 + 0.314 * a, 0.168 - 0.168 * a,
        0.272 - 0.272 * a, 0.534 - 0.534 * a, 0.131 + 0.869 * a,
      ].map(n);
      parts.push(`colorchannelmixer=rr=${m[0]}:rg=${m[1]}:rb=${m[2]}:gr=${m[3]}:gg=${m[4]}:gb=${m[5]}:br=${m[6]}:bg=${m[7]}:bb=${m[8]}`);
    }
    if (f.hue !== 0) parts.push(`hue=h=${n(f.hue)}`);
    if (f.blur > 0) parts.push(`gblur=sigma=${n((f.blur * H) / 1080)}`);
    return parts;
  };

  G.FILTER_PRESETS = [
    { id: 'normal', name: 'Normal', f: {} },
    { id: 'pb', name: 'P&B', f: { saturation: 0, contrast: 1.1 } },
    { id: 'vintage', name: 'Vintage', f: { sepia: 0.45, contrast: 0.9, saturation: 0.85, brightness: 0.05 } },
    { id: 'quente', name: 'Quente', f: { sepia: 0.2, saturation: 1.25, hue: -8 } },
    { id: 'frio', name: 'Frio', f: { saturation: 0.9, hue: 12, brightness: 0.02 } },
    { id: 'vivido', name: 'Vívido', f: { saturation: 1.6, contrast: 1.15 } },
    { id: 'drama', name: 'Dramático', f: { contrast: 1.45, saturation: 0.75, brightness: -0.08 } },
    { id: 'suave', name: 'Suave', f: { contrast: 0.85, brightness: 0.08, saturation: 0.9 } },
    { id: 'noir', name: 'Noir', f: { saturation: 0, contrast: 1.6, brightness: -0.1 } },
    { id: 'sonho', name: 'Sonho', f: { blur: 1.5, brightness: 0.1, saturation: 1.2 } },
  ];

  // ---------- Chroma key (mesma fórmula do filtro colorkey do FFmpeg) ----------
  G.hexRgb = (hex) => {
    const v = parseInt(String(hex || '#000000').replace('#', '').slice(0, 6), 16) || 0;
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  };
  G.chromaKeyPixels = (data, ch) => {
    const [kr, kg, kb] = G.hexRgb(ch.color);
    const sim = ch.similarity;
    const bl = ch.blend;
    const norm = 255 * 255 * 3;
    for (let i = 0; i < data.length; i += 4) {
      const dr = data[i] - kr;
      const dg = data[i + 1] - kg;
      const db = data[i + 2] - kb;
      const diff = Math.sqrt((dr * dr + dg * dg + db * db) / norm);
      let a;
      if (bl > 0.0001) a = G.clamp((diff - sim) / bl, 0, 1);
      else a = diff > sim ? 1 : 0;
      data[i + 3] = Math.round(data[i + 3] * a);
    }
  };

  // ---------- LUT 3D (.cube) ----------
  G.parseCube = (text) => {
    let size = 0;
    const vals = [];
    let dmin = [0, 0, 0];
    let dmax = [1, 1, 1];
    for (const raw of String(text).split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line[0] === '#') continue;
      const up = line.toUpperCase();
      if (up.startsWith('LUT_3D_SIZE')) { size = parseInt(line.split(/\s+/)[1], 10); continue; }
      if (up.startsWith('DOMAIN_MIN')) { dmin = line.split(/\s+/).slice(1).map(Number); continue; }
      if (up.startsWith('DOMAIN_MAX')) { dmax = line.split(/\s+/).slice(1).map(Number); continue; }
      if (/^[A-Z_]/.test(up)) continue;
      const p = line.split(/\s+/).map(Number);
      if (p.length >= 3 && p.every((x) => !Number.isNaN(x))) vals.push(p[0], p[1], p[2]);
    }
    if (!size || vals.length < size * size * size * 3) throw new Error('Arquivo LUT (.cube) inválido ou não suportado (só LUT 3D).');
    return { size, data: new Float32Array(vals), dmin, dmax };
  };
  // Aplica a LUT com interpolação trilinear (igual ao lut3d=interp=trilinear).
  G.applyLutPixels = (data, lut) => {
    const N = lut.size;
    const L = lut.data;
    const s = N - 1;
    const idx = (r, g, b) => (r + g * N + b * N * N) * 3;
    const sc = [s / (lut.dmax[0] - lut.dmin[0]), s / (lut.dmax[1] - lut.dmin[1]), s / (lut.dmax[2] - lut.dmin[2])];
    for (let i = 0; i < data.length; i += 4) {
      const r = G.clamp((data[i] / 255 - lut.dmin[0]) * sc[0], 0, s);
      const g = G.clamp((data[i + 1] / 255 - lut.dmin[1]) * sc[1], 0, s);
      const b = G.clamp((data[i + 2] / 255 - lut.dmin[2]) * sc[2], 0, s);
      const r0 = Math.floor(r); const g0 = Math.floor(g); const b0 = Math.floor(b);
      const r1 = Math.min(s, r0 + 1); const g1 = Math.min(s, g0 + 1); const b1 = Math.min(s, b0 + 1);
      const fr = r - r0; const fg = g - g0; const fb = b - b0;
      for (let c = 0; c < 3; c++) {
        const c000 = L[idx(r0, g0, b0) + c]; const c100 = L[idx(r1, g0, b0) + c];
        const c010 = L[idx(r0, g1, b0) + c]; const c110 = L[idx(r1, g1, b0) + c];
        const c001 = L[idx(r0, g0, b1) + c]; const c101 = L[idx(r1, g0, b1) + c];
        const c011 = L[idx(r0, g1, b1) + c]; const c111 = L[idx(r1, g1, b1) + c];
        const c00 = c000 + (c100 - c000) * fr; const c10 = c010 + (c110 - c010) * fr;
        const c01 = c001 + (c101 - c001) * fr; const c11 = c011 + (c111 - c011) * fr;
        const c0 = c00 + (c10 - c00) * fg; const c1 = c01 + (c11 - c01) * fg;
        data[i + c] = G.clamp(Math.round((c0 + (c1 - c0) * fb) * 255), 0, 255);
      }
    }
  };

  // ---------- Animações de texto ----------
  G.TEXT_ANIMS_IN = [
    { id: 'none', name: 'Nenhuma' }, { id: 'fade', name: 'Aparecer' }, { id: 'slideup', name: 'Subir' }, { id: 'slidedown', name: 'Descer' },
    { id: 'slideleft', name: 'Vir da direita' }, { id: 'slideright', name: 'Vir da esquerda' }, { id: 'pop', name: 'Pop (salto)' },
    { id: 'zoom', name: 'Zoom' }, { id: 'typewriter', name: 'Máquina de escrever' }, { id: 'words', name: 'Palavra por palavra' },
  ];
  G.TEXT_ANIMS_OUT = [
    { id: 'none', name: 'Nenhuma' }, { id: 'fade', name: 'Sumir' }, { id: 'slidedown', name: 'Descer' }, { id: 'slideup', name: 'Subir' },
    { id: 'pop', name: 'Encolher' }, { id: 'zoom', name: 'Zoom' },
  ];
  // Estado da animação de texto no tempo local: deslocamento (fração da altura), escala, alfa, fração revelada.
  G.textAnimState = (clip, local) => {
    const a = (clip.text && clip.text.anim) || {};
    const s = { dx: 0, dy: 0, scale: 1, alpha: 1, reveal: 1, revealMode: null };
    const din = Math.min(a.inDur || 0.5, clip.duration / 2);
    const dout = Math.min(a.outDur || 0.4, clip.duration / 2);
    if (a.in && a.in !== 'none' && local < din) {
      const p = G.clamp(local / din, 0, 1);
      const E = G.ease(p);
      switch (a.in) {
        case 'fade': s.alpha *= p; break;
        case 'slideup': s.dy += 0.08 * (1 - E); s.alpha *= p; break;
        case 'slidedown': s.dy -= 0.08 * (1 - E); s.alpha *= p; break;
        case 'slideleft': s.dx += 0.12 * (1 - E); s.alpha *= p; break;
        case 'slideright': s.dx -= 0.12 * (1 - E); s.alpha *= p; break;
        case 'pop': {
          // sobe além de 1 e assenta (back-out)
          const c1 = 1.70158; const c3 = c1 + 1;
          s.scale *= 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
          s.alpha *= Math.min(1, p * 3);
          break;
        }
        case 'zoom': s.scale *= 1.6 - 0.6 * E; s.alpha *= p; break;
        case 'typewriter': s.reveal = p; s.revealMode = 'chars'; break;
        case 'words': s.reveal = p; s.revealMode = 'words'; break;
      }
    }
    const rem = clip.duration - local;
    if (a.out && a.out !== 'none' && rem < dout) {
      const p = G.clamp(1 - rem / dout, 0, 1);
      const E = G.ease(p);
      switch (a.out) {
        case 'fade': s.alpha *= 1 - p; break;
        case 'slidedown': s.dy += 0.08 * E; s.alpha *= 1 - p; break;
        case 'slideup': s.dy -= 0.08 * E; s.alpha *= 1 - p; break;
        case 'pop': s.scale *= Math.max(0.001, 1 - E); break;
        case 'zoom': s.scale *= 1 + 0.6 * E; s.alpha *= 1 - p; break;
      }
    }
    s.scale = Math.max(0.001, s.scale);
    return s;
  };
  // Intervalos (tempo local) em que o texto muda a cada quadro — usados na exportação.
  G.textDynamicRanges = (clip) => {
    const a = (clip.text && clip.text.anim) || {};
    const r = [];
    const din = Math.min(a.inDur || 0.5, clip.duration / 2);
    const dout = Math.min(a.outDur || 0.4, clip.duration / 2);
    const inLen = Math.max(a.in && a.in !== 'none' ? din : 0, clip.fadeIn || 0);
    const outLen = Math.max(a.out && a.out !== 'none' ? dout : 0, clip.fadeOut || 0);
    if (inLen > 0) r.push([0, inLen]);
    if (outLen > 0) r.push([clip.duration - outLen, clip.duration]);
    if (clip.text && clip.text.style && clip.text.style !== 'plain') {
      const sd = G.styleDynamic(clip);
      if (sd) r.push(...sd);
    }
    return r;
  };
  // Modelos gráficos com animação própria.
  G.styleDynamic = (clip) => {
    const st = clip.text.style;
    if (st === 'lower') return [[0, Math.min(1, clip.duration)], [Math.max(0, clip.duration - 0.6), clip.duration]];
    if (st === 'subscribe') return [[0, clip.duration]];
    if (st === 'endcard') return [[0, Math.min(1.2, clip.duration)]];
    if (st === 'progress') return [[0, clip.duration]];
    return null;
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = G;
  else root.Geometry = G;
})(typeof window !== 'undefined' ? window : globalThis);
