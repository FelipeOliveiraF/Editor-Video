// Cálculos compartilhados entre a prévia (canvas) e a exportação (FFmpeg),
// para que o resultado exportado seja igual ao que se vê na tela.
(function (root) {
  'use strict';
  const G = {};

  G.clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  G.defaultTransform = () => ({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, flipH: false, flipV: false, fit: 'contain' });
  G.defaultFilters = () => ({ brightness: 0, contrast: 1, saturation: 1, sepia: 0, hue: 0, blur: 0 });

  // Retângulo do clipe na tela (antes da rotação), em pixels do quadro W x H.
  G.layout = (clip, media, W, H) => {
    const t = clip.transform || G.defaultTransform();
    const sw = media && media.width ? media.width : W;
    const sh = media && media.height ? media.height : H;
    const r = t.fit === 'cover' ? Math.max(W / sw, H / sh) : Math.min(W / sw, H / sh);
    return {
      w: sw * r * t.scale,
      h: sh * r * t.scale,
      cx: W / 2 + t.x * W,
      cy: H / 2 + t.y * H,
      rotation: t.rotation || 0,
    };
  };

  // Opacidade extra causada por fade de entrada/saída, no tempo local do clipe.
  G.fadeAlpha = (clip, local) => {
    let a = 1;
    if (clip.fadeIn > 0) a *= G.clamp(local / clip.fadeIn, 0, 1);
    if (clip.fadeOut > 0) a *= G.clamp((clip.duration - local) / clip.fadeOut, 0, 1);
    return a;
  };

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

  const n = (v) => Number(v.toFixed(5));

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

  if (typeof module !== 'undefined' && module.exports) module.exports = G;
  else root.Geometry = G;
})(typeof window !== 'undefined' ? window : globalThis);
