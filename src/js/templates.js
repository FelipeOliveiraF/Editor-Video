'use strict';
// Modelos prontos: abertura, faixa de nome, inscreva-se, tela final, contagem regressiva etc.
(function () {
  const T = (App.templates = {});

  // Abre espaço na linha do tempo (empurra tudo que começa a partir de t).
  function insertGap(t, d) {
    for (const c of App.project.clips) if (c.start >= t - 1e-3) c.start += d;
    for (const m of App.project.markers || []) if (m.t >= t - 1e-3) m.t += d;
  }

  // Faixa acima de outra (para o texto ficar por cima do fundo do modelo).
  function trackAbove(bg, start, duration) {
    const tracks = App.project.tracks;
    const idx = tracks.findIndex((t) => t.id === bg.trackId);
    for (let i = idx - 1; i >= 0; i--) if (tracks[i].type === 'video' && App.isFree(tracks[i].id, start, duration)) return tracks[i].id;
    return App.addTrack('video').id;
  }

  function text(start, duration, props, opts = {}) {
    const trackId = opts.above ? trackAbove(opts.above, start, duration) : opts.trackId;
    const clip = App.addTextClip(null, { start, trackId });
    clip.duration = duration;
    clip.fadeIn = opts.fadeIn || 0;
    clip.fadeOut = opts.fadeOut || 0;
    Object.assign(clip.text, props);
    return clip;
  }

  function color(start, duration, col, trackId) {
    const c = App.addColorClip(col, { start, trackId });
    c.duration = duration;
    return c;
  }

  const vertical = () => App.project.settings.height > App.project.settings.width;

  T.list = [
    { id: 'intro', name: 'Abertura', desc: 'Título animado no começo do vídeo (4s)', icon: 'star' },
    { id: 'title', name: 'Título animado', desc: 'Título que salta na tela (3s)', icon: 'type' },
    { id: 'lower', name: 'Faixa de nome', desc: 'Nome e cargo deslizando no canto (5s)', icon: 'layout' },
    { id: 'subscribe', name: 'Inscreva-se', desc: 'Botão com sininho e clique (4s)', icon: 'zap' },
    { id: 'chapter', name: 'Cartela de capítulo', desc: 'Tela com o nome da próxima parte (3s)', icon: 'flag' },
    { id: 'countdown', name: 'Contagem 3-2-1', desc: 'Números grandes saltando (3s)', icon: 'gauge' },
    { id: 'quote', name: 'Citação / destaque', desc: 'Frase em caixa, palavra por palavra (5s)', icon: 'captions' },
    { id: 'outro', name: 'Encerramento', desc: '"Obrigado por assistir!" (5s)', icon: 'clapper' },
    { id: 'endcard', name: 'Tela final (20s)', desc: 'Espaço para os elementos de tela final do YouTube', icon: 'monitor' },
  ];

  T.insert = (id, at) => {
    App.checkpoint();
    const s = at === undefined ? App.time : at;
    const v = vertical();
    let first = null;
    switch (id) {
      case 'intro': {
        const d = 4;
        insertGap(0, d);
        const bgTrack = App.baseTrack('video');
        first = color(0, d, '#111827', bgTrack.id);
        first.fadeOut = 0.4;
        text(0.2, d - 0.4, { content: 'Título do vídeo', font: 'Arial Black', bold: false, size: v ? 130 : 150, y: 0.45, shadow: true, anim: { in: 'pop', inDur: 0.6, out: 'fade', outDur: 0.4 } });
        text(0.7, d - 0.9, { content: 'subtítulo ou nome do canal', font: 'Segoe UI', bold: false, size: 60, color: '#c4b5fd', y: 0.6, shadow: false, anim: { in: 'slideup', inDur: 0.6, out: 'fade', outDur: 0.4 } });
        App.seek(0);
        break;
      }
      case 'title':
        first = text(s, 3, { content: 'TÍTULO', font: 'Impact', bold: false, size: 170, color: '#ffffff', stroke: 6, strokeColor: '#000000', anim: { in: 'pop', inDur: 0.5, out: 'zoom', outDur: 0.35 } });
        break;
      case 'lower':
        first = text(s, 5, { style: 'lower', content: 'Seu Nome\nCargo ou descrição', font: 'Segoe UI', bold: true, size: v ? 56 : 62, color: '#ffffff', color2: '#ffffff', bgColor: '#111827', bgOpacity: 0.92, strokeColor: '#7c5cff', x: 0.06, y: v ? 0.72 : 0.8 });
        break;
      case 'subscribe':
        first = text(s, 4, { style: 'subscribe', content: 'INSCREVA-SE\nINSCRITO', font: 'Arial', size: v ? 52 : 44, bgColor: '#e62117', x: 0.5, y: v ? 0.75 : 0.84 });
        break;
      case 'chapter': {
        const tr = App.findTrack('color', s, 3, 'top');
        first = color(s, 3, '#0f172a', tr.id);
        first.transition = { type: 'fade', duration: 0.4 };
        first.fadeOut = 0.4;
        text(s + 0.1, 2.8, { content: 'Parte 1', font: 'Segoe UI', bold: false, size: 54, color: '#a78bfa', y: 0.4, shadow: false, anim: { in: 'slideup', inDur: 0.5, out: 'fade', outDur: 0.3 } }, { above: first });
        text(s + 0.3, 2.6, { content: 'Nome do capítulo', font: 'Arial Black', bold: false, size: v ? 100 : 120, y: 0.52, anim: { in: 'slideup', inDur: 0.6, out: 'fade', outDur: 0.3 } }, { above: first });
        App.project.markers.push({ id: App.uid(), t: s, label: 'Nome do capítulo' });
        App.project.markers.sort((a, b) => a.t - b.t);
        break;
      }
      case 'countdown': {
        const tr = App.findTrack('color', s, 3, 'top');
        first = color(s, 3, '#000000', tr.id);
        ['3', '2', '1'].forEach((n, i) => text(s + i, 1, { content: n, font: 'Arial Black', bold: false, size: 380, color: '#ffffff', shadow: true, shadowColor: '#7c5cff', shadowBlur: 40, anim: { in: 'pop', inDur: 0.35, out: 'fade', outDur: 0.2 } }, { above: first }));
        break;
      }
      case 'quote':
        first = text(s, 5, { content: 'Uma frase marcante\naparece aqui', font: 'Georgia', italic: true, bold: true, size: v ? 80 : 84, bg: true, bgColor: '#000000', bgOpacity: 0.7, shadow: false, anim: { in: 'words', inDur: 1.6, out: 'fade', outDur: 0.4 } });
        break;
      case 'outro':
        first = text(s, 5, { content: 'Obrigado por assistir!', font: 'Arial Black', bold: false, size: v ? 100 : 120, anim: { in: 'pop', inDur: 0.6, out: 'fade', outDur: 0.6 } });
        break;
      case 'endcard': {
        const end = App.duration();
        const d = 20;
        const base = App.baseTrack('video');
        first = color(end, d, '#0f172a', App.isFree(base.id, end, d) ? base.id : undefined);
        first.transition = { type: 'fade', duration: 0.8 };
        text(end, d, { style: 'endcard', content: 'Obrigado por assistir!', font: 'Arial Black', bold: false, size: 76, shadow: true }, { above: first });
        App.seek(end);
        App.timeline.scrollToTime(Math.max(0, end - 2));
        break;
      }
      default:
        return;
    }
    App.magnetize();
    if (first) { App.selectedId = first.id; App.selection = [first.id]; }
    App.emit('change', { structural: true });
    App.emit('select');
    const t = T.list.find((x) => x.id === id);
    UI.toast('"' + t.name + '" adicionado. Edite os textos no painel da direita.');
  };
})();
