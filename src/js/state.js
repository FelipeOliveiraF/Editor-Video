'use strict';
// Estado do projeto, histórico (desfazer/refazer) e operações de edição.
(function () {
  const G = window.Geometry;
  const App = (window.App = {
    project: null,
    filePath: null,
    dirty: false,
    selectedId: null,
    time: 0,
    playing: false,
    zoom: 60, // pixels por segundo na linha do tempo
    snap: true,
    clipboard: null,
    mcache: {}, // dados de mídia gerados em tempo de execução (miniaturas, ondas, prévias), por caminho
    _l: {},
  });

  App.uid = () => Math.random().toString(36).slice(2, 10);
  App.on = (ev, fn) => (App._l[ev] = App._l[ev] || []).push(fn);
  App.emit = (ev, data) => (App._l[ev] || []).forEach((fn) => { try { fn(data); } catch (e) { console.error(e); } });

  App.fileUrl = (p) => {
    if (!p) return '';
    const parts = p.replace(/\\/g, '/').split('/');
    return 'file:///' + parts.map((s, i) => (i === 0 && /^[a-zA-Z]:$/.test(s) ? s : encodeURIComponent(s))).join('/');
  };

  App.ASPECTS = [
    { id: '16:9', name: 'Paisagem', hint: 'YouTube, TV', w: 1920, h: 1080 },
    { id: '9:16', name: 'Vertical', hint: 'Reels, TikTok, Shorts', w: 1080, h: 1920 },
    { id: '1:1', name: 'Quadrado', hint: 'Feed do Instagram', w: 1080, h: 1080 },
    { id: '4:5', name: 'Retrato', hint: 'Instagram retrato', w: 1080, h: 1350 },
    { id: '4:3', name: 'Clássico', hint: 'TV antiga', w: 1440, h: 1080 },
    { id: '21:9', name: 'Cinema', hint: 'Tela larga', w: 2560, h: 1080 },
  ];

  App.FONTS = ['Arial', 'Arial Black', 'Bahnschrift', 'Calibri', 'Cambria', 'Candara', 'Comic Sans MS', 'Consolas', 'Constantia', 'Corbel', 'Courier New', 'Franklin Gothic Medium', 'Georgia', 'Impact', 'Lucida Console', 'Palatino Linotype', 'Segoe Print', 'Segoe Script', 'Segoe UI', 'Segoe UI Black', 'Segoe UI Light', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];

  App.defaultText = () => ({
    content: 'Seu texto aqui', font: 'Arial', size: 90, color: '#ffffff', bold: true, italic: false, align: 'center',
    stroke: 0, strokeColor: '#000000', bg: false, bgColor: '#000000', bgOpacity: 0.6,
    shadow: true, shadowColor: '#000000', shadowBlur: 10, x: 0.5, y: 0.5, lineHeight: 1.2,
  });

  App.TEXT_PRESETS = [
    { name: 'Título', text: { content: 'Título', size: 150, font: 'Arial Black', bold: false } },
    { name: 'Subtítulo', text: { content: 'Subtítulo', size: 70, bold: false, y: 0.62 } },
    { name: 'Legenda', text: { content: 'Legenda do vídeo', size: 56, bold: false, bg: true, bgOpacity: 0.65, shadow: false, y: 0.86 } },
    { name: 'Destaque', text: { content: 'DESTAQUE!', font: 'Impact', size: 130, bold: false, color: '#ffd400', stroke: 7, shadow: true } },
    { name: 'Manchete', text: { content: 'Manchete', font: 'Georgia', italic: true, size: 90, bg: true, bgColor: '#e11d48', bgOpacity: 1, shadow: false } },
    { name: 'Neon', text: { content: 'NEON', font: 'Bahnschrift', size: 140, color: '#a5f3fc', shadowColor: '#06b6d4', shadowBlur: 40 } },
    { name: 'Minimalista', text: { content: 'minimalista', font: 'Segoe UI Light', size: 80, bold: false, shadow: false } },
    { name: 'Crédito', text: { content: 'Nome Sobrenome\nCargo', font: 'Segoe UI', size: 48, align: 'left', bold: false, x: 0.2, y: 0.82, bg: true, bgColor: '#111827', bgOpacity: 0.8, shadow: false } },
  ];

  App.COLORS = ['#000000', '#ffffff', '#111827', '#374151', '#ef4444', '#f97316', '#f59e0b', '#eab308', '#22c55e', '#10b981', '#06b6d4', '#3b82f6', '#6366f1', '#8b5cf6', '#ec4899', '#f43f5e'];

  // ---------- Projeto ----------
  App.newProject = () => {
    App.project = {
      version: 1,
      name: 'Meu projeto',
      settings: { width: 1920, height: 1080, fps: 30, background: '#000000', aspect: '16:9' },
      media: [],
      tracks: [
        { id: App.uid(), type: 'video', name: 'Vídeo 2', muted: false, hidden: false },
        { id: App.uid(), type: 'video', name: 'Vídeo 1', muted: false, hidden: false },
        { id: App.uid(), type: 'audio', name: 'Áudio 1', muted: false, hidden: false },
        { id: App.uid(), type: 'audio', name: 'Áudio 2', muted: false, hidden: false },
      ],
      clips: [],
    };
    resetSession(null);
  };

  App.loadProject = (obj, filePath) => {
    if (!obj || !obj.settings || !Array.isArray(obj.clips) || !Array.isArray(obj.tracks)) throw new Error('Arquivo de projeto inválido.');
    obj.media = obj.media || [];
    for (const c of obj.clips) {
      c.transform = Object.assign(G.defaultTransform(), c.transform || {});
      c.filters = Object.assign(G.defaultFilters(), c.filters || {});
      if (c.kind === 'text') c.text = Object.assign(App.defaultText(), c.text || {});
    }
    App.project = obj;
    resetSession(filePath);
  };

  function resetSession(filePath) {
    App.filePath = filePath || null;
    App.selectedId = null;
    App.time = 0;
    App.playing = false;
    undoStack.length = 0;
    redoStack.length = 0;
    App.setDirty(false);
    App.emit('project');
    App.emit('change', { structural: true });
    App.emit('select');
    App.emit('time');
  }

  App.serialize = () => JSON.stringify(App.project, null, 1);

  App.setDirty = (v) => {
    if (App.dirty === v) return;
    App.dirty = v;
    window.api.setDirty(v);
    App.emit('dirty');
  };

  // ---------- Histórico ----------
  const undoStack = [];
  const redoStack = [];
  let lastKey = null;
  let lastTime = 0;
  const snapshot = () => JSON.stringify({ project: App.project, selectedId: App.selectedId });

  // Chame ANTES de alterar o projeto. Alterações seguidas com a mesma chave (ex.: arrastar um controle) viram um só passo.
  App.checkpoint = (key) => {
    const now = Date.now();
    if (key && key === lastKey && now - lastTime < 1500) { lastTime = now; App.setDirty(true); return; }
    lastKey = key || null;
    lastTime = now;
    undoStack.push(snapshot());
    if (undoStack.length > 300) undoStack.shift();
    redoStack.length = 0;
    App.setDirty(true);
    App.emit('history');
  };

  function restore(s) {
    const o = JSON.parse(s);
    App.project = o.project;
    App.selectedId = o.selectedId && o.project.clips.some((c) => c.id === o.selectedId) ? o.selectedId : null;
    lastKey = null;
    App.setDirty(true);
    App.emit('project-settings');
    App.emit('media');
    App.emit('change', { structural: true });
    App.emit('select');
    App.emit('history');
  }

  App.canUndo = () => undoStack.length > 0;
  App.canRedo = () => redoStack.length > 0;
  App.undo = () => {
    if (!undoStack.length) return UI.toast('Nada para desfazer');
    redoStack.push(snapshot());
    restore(undoStack.pop());
  };
  App.redo = () => {
    if (!redoStack.length) return UI.toast('Nada para refazer');
    undoStack.push(snapshot());
    restore(redoStack.pop());
  };

  // ---------- Consultas ----------
  App.media = (id) => App.project.media.find((m) => m.id === id);
  App.track = (id) => App.project.tracks.find((t) => t.id === id);
  App.clip = (id) => App.project.clips.find((c) => c.id === id);
  App.selected = () => (App.selectedId ? App.clip(App.selectedId) : null);
  App.duration = () => App.project.clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
  App.mc = (m) => (m ? App.mcache[m.path] || (App.mcache[m.path] = {}) : {});

  App.trackAccepts = (track, kind) => !!track && track.type === (kind === 'audio' ? 'audio' : 'video');
  App.clipsOn = (trackId) => App.project.clips.filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start);
  App.isFree = (trackId, start, dur, excludeId) =>
    !App.project.clips.some((c) => c.trackId === trackId && c.id !== excludeId && c.start < start + dur - 1e-3 && c.start + c.duration > start + 1e-3);
  App.trackEnd = (trackId) => App.project.clips.filter((c) => c.trackId === trackId).reduce((m, c) => Math.max(m, c.start + c.duration), 0);
  App.baseTrack = (type) => {
    const ts = App.project.tracks.filter((t) => t.type === type);
    return type === 'video' ? ts[ts.length - 1] : ts[0];
  };

  // Encontra uma faixa livre para o clipe (ou cria uma nova).
  App.findTrack = (kind, start, dur, prefer = 'bottom') => {
    const type = kind === 'audio' ? 'audio' : 'video';
    let ts = App.project.tracks.filter((t) => t.type === type);
    if (type === 'video' && prefer === 'bottom') ts = ts.slice().reverse();
    for (const t of ts) if (App.isFree(t.id, start, dur)) return t;
    return App.addTrack(type);
  };

  App.addTrack = (type) => {
    const count = App.project.tracks.filter((t) => t.type === type).length + 1;
    const t = { id: App.uid(), type, name: (type === 'video' ? 'Vídeo ' : 'Áudio ') + count, muted: false, hidden: false };
    if (type === 'video') App.project.tracks.unshift(t);
    else App.project.tracks.push(t);
    return t;
  };

  App.removeTrack = (id) => {
    App.project.clips = App.project.clips.filter((c) => c.trackId !== id);
    App.project.tracks = App.project.tracks.filter((t) => t.id !== id);
    if (App.selectedId && !App.clip(App.selectedId)) App.selectedId = null;
  };

  // ---------- Clipes ----------
  App.makeClip = (kind, props) => ({
    id: App.uid(), kind, trackId: null, mediaId: null, start: 0, duration: 5, in: 0, speed: 1, volume: 1, muted: false,
    fadeIn: 0, fadeOut: 0, transform: G.defaultTransform(), filters: G.defaultFilters(), ...props,
  });

  // Duração máxima que o clipe pode ter a partir do ponto de entrada (limite do arquivo).
  App.maxDuration = (clip) => {
    const m = App.media(clip.mediaId);
    if (!m || !(clip.kind === 'video' || clip.kind === 'audio') || !m.duration) return Infinity;
    return (m.duration - clip.in) / (clip.speed || 1);
  };

  App.addMediaClip = (media, opts = {}) => {
    const kind = media.type;
    const duration = kind === 'image' ? 5 : Math.max(0.1, media.duration);
    let start = opts.start;
    let track = opts.trackId ? App.track(opts.trackId) : null;
    if (track && !App.trackAccepts(track, kind)) track = null;
    if (start === undefined) {
      track = track || App.baseTrack(kind === 'audio' ? 'audio' : 'video');
      start = App.trackEnd(track.id);
    }
    start = Math.max(0, start);
    if (!track || !App.isFree(track.id, start, duration)) track = App.findTrack(kind, start, duration, 'bottom');
    const clip = App.makeClip(kind, { trackId: track.id, mediaId: media.id, start, duration });
    App.project.clips.push(clip);
    App.selectedId = clip.id;
    return clip;
  };

  App.addTextClip = (preset, opts = {}) => {
    const start = opts.start !== undefined ? opts.start : App.time;
    const duration = 4;
    let track = opts.trackId ? App.track(opts.trackId) : null;
    if (!track || track.type !== 'video' || !App.isFree(track.id, start, duration)) track = App.findTrack('text', start, duration, 'top');
    const clip = App.makeClip('text', { trackId: track.id, start, duration, fadeIn: 0.3, fadeOut: 0.3, text: Object.assign(App.defaultText(), preset ? JSON.parse(JSON.stringify(preset.text)) : {}) });
    App.project.clips.push(clip);
    App.selectedId = clip.id;
    return clip;
  };

  App.addColorClip = (color, opts = {}) => {
    const start = opts.start !== undefined ? opts.start : App.time;
    const duration = 5;
    let track = opts.trackId ? App.track(opts.trackId) : null;
    if (!track || track.type !== 'video' || !App.isFree(track.id, start, duration)) track = App.findTrack('color', start, duration, 'bottom');
    const clip = App.makeClip('color', { trackId: track.id, start, duration, color });
    App.project.clips.push(clip);
    App.selectedId = clip.id;
    return clip;
  };

  App.splitClip = (clip, t) => {
    if (t <= clip.start + 0.03 || t >= clip.start + clip.duration - 0.03) return null;
    const right = JSON.parse(JSON.stringify(clip));
    right.id = App.uid();
    const d = t - clip.start;
    right.start = t;
    right.duration = clip.duration - d;
    right.in = (clip.in || 0) + d * (clip.speed || 1);
    right.fadeIn = 0;
    clip.duration = d;
    clip.fadeOut = 0;
    App.project.clips.push(right);
    return right;
  };

  // Divide o clipe selecionado no cursor; se nenhum estiver selecionado (ou sob o cursor), divide todos sob o cursor.
  App.splitAtPlayhead = () => {
    const t = App.time;
    const sel = App.selected();
    let targets = sel && t > sel.start && t < sel.start + sel.duration ? [sel] : App.project.clips.filter((c) => t > c.start + 0.03 && t < c.start + c.duration - 0.03);
    if (!targets.length) return UI.toast('Posicione o cursor (linha vermelha) sobre um clipe para dividir.', 'warn');
    App.checkpoint();
    let last = null;
    for (const c of targets) last = App.splitClip(c, t) || last;
    if (last && sel) App.selectedId = last.id;
    App.emit('change', { structural: true });
    App.emit('select');
  };

  App.deleteClip = (id, ripple = false) => {
    const c = App.clip(id);
    if (!c) return;
    App.checkpoint();
    App.project.clips = App.project.clips.filter((x) => x.id !== id);
    if (ripple) {
      for (const x of App.project.clips) if (x.trackId === c.trackId && x.start >= c.start + c.duration - 1e-3) x.start -= c.duration;
    }
    if (App.selectedId === id) App.selectedId = null;
    App.emit('change', { structural: true });
    App.emit('select');
  };

  function placeCopy(copy, preferTrackId, start) {
    copy.id = App.uid();
    copy.start = Math.max(0, start);
    const t = App.track(preferTrackId);
    if (t && App.trackAccepts(t, copy.kind) && App.isFree(t.id, copy.start, copy.duration)) copy.trackId = t.id;
    else copy.trackId = App.findTrack(copy.kind, copy.start, copy.duration, copy.kind === 'text' ? 'top' : 'bottom').id;
    App.project.clips.push(copy);
    App.selectedId = copy.id;
  }

  App.duplicateClip = (id) => {
    const c = App.clip(id);
    if (!c) return;
    App.checkpoint();
    const copy = JSON.parse(JSON.stringify(c));
    let start = c.start + c.duration;
    if (!App.isFree(c.trackId, start, c.duration)) start = App.trackEnd(c.trackId);
    placeCopy(copy, c.trackId, start);
    App.emit('change', { structural: true });
    App.emit('select');
  };

  App.copyClip = (id) => {
    const c = App.clip(id);
    if (!c) return;
    App.clipboard = JSON.parse(JSON.stringify(c));
    UI.toast('Clipe copiado');
  };

  App.pasteClip = (at, trackId) => {
    if (!App.clipboard) return UI.toast('Nada copiado ainda', 'warn');
    App.checkpoint();
    const copy = JSON.parse(JSON.stringify(App.clipboard));
    placeCopy(copy, trackId || copy.trackId, at === undefined ? App.time : at);
    App.emit('change', { structural: true });
    App.emit('select');
  };

  App.detachAudio = (id) => {
    const c = App.clip(id);
    const m = c && App.media(c.mediaId);
    if (!c || c.kind !== 'video' || !m || !m.hasAudio) return UI.toast('Este clipe não tem áudio para separar.', 'warn');
    if (c.muted) return UI.toast('O áudio deste clipe já foi separado ou está mudo.', 'warn');
    App.checkpoint();
    const track = App.findTrack('audio', c.start, c.duration);
    const a = App.makeClip('audio', { trackId: track.id, mediaId: c.mediaId, start: c.start, duration: c.duration, in: c.in, speed: c.speed, volume: c.volume, fadeIn: c.fadeIn, fadeOut: c.fadeOut });
    App.project.clips.push(a);
    c.muted = true;
    App.emit('change', { structural: true });
    App.emit('select');
    UI.toast('Áudio separado em uma faixa de áudio');
  };

  // Muda a velocidade mantendo o mesmo trecho do arquivo; empurra os clipes seguintes se precisar de espaço.
  App.setSpeed = (clip, speed) => {
    const srcDur = clip.duration * (clip.speed || 1);
    const newDur = Math.max(0.05, srcDur / speed);
    const delta = newDur - clip.duration;
    if (delta > 0) {
      const after = App.project.clips.filter((x) => x.trackId === clip.trackId && x.id !== clip.id && x.start >= clip.start + clip.duration - 1e-3);
      const next = after.reduce((m, x) => Math.min(m, x.start), Infinity);
      const gap = next - (clip.start + clip.duration);
      if (delta > gap) for (const x of after) x.start += delta - gap;
    }
    clip.speed = speed;
    clip.duration = newDur;
    clip.fadeIn = Math.min(clip.fadeIn, newDur / 2);
    clip.fadeOut = Math.min(clip.fadeOut, newDur / 2);
  };

  App.select = (id) => {
    if (App.selectedId === id) return;
    App.selectedId = id;
    App.emit('select');
  };

  App.seek = (t) => {
    App.time = Math.max(0, t);
    App.emit('time');
  };

  App.play = (v) => {
    const want = v === undefined ? !App.playing : v;
    if (want && !App.project.clips.length) return UI.toast('Adicione vídeos, fotos ou músicas à linha do tempo primeiro.', 'warn');
    if (want && App.time >= App.duration() - 0.05) App.time = 0;
    App.playing = want;
    App.emit('play');
  };

  App.clipLabel = (c) => {
    if (c.kind === 'text') return (c.text && c.text.content.split('\n')[0]) || 'Texto';
    if (c.kind === 'color') return 'Cor sólida';
    const m = App.media(c.mediaId);
    return m ? m.name : 'Mídia ausente';
  };
})();
