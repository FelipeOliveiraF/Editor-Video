'use strict';
// Estado do projeto, histórico (desfazer/refazer) e operações de edição.
(function () {
  const G = window.Geometry;
  const App = (window.App = {
    project: null,
    filePath: null,
    dirty: false,
    selectedId: null,
    selection: [], // ids selecionados (o principal é selectedId)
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
      markers: [],
      range: null,
      audio: { duck: true, duckLevel: 0.3 },
    };
    resetSession(null);
  };

  App.loadProject = (obj, filePath) => {
    if (!obj || !obj.settings || !Array.isArray(obj.clips) || !Array.isArray(obj.tracks)) throw new Error('Arquivo de projeto inválido.');
    obj.media = obj.media || [];
    obj.markers = obj.markers || [];
    obj.range = obj.range || null;
    obj.audio = Object.assign({ duck: true, duckLevel: 0.3 }, obj.audio || {});
    for (const t of obj.tracks) { if (!t.id) t.id = App.uid(); }
    for (const c of obj.clips) {
      if (!c.id) c.id = App.uid();
      c.transform = Object.assign(G.defaultTransform(), c.transform || {});
      c.filters = Object.assign(G.defaultFilters(), c.filters || {});
      c.crop = Object.assign(G.defaultCrop(), c.crop || {});
      c.chroma = Object.assign(G.defaultChroma(), c.chroma || {});
      c.keyframes = c.keyframes || {};
      if (c.in === undefined) c.in = 0;
      if (c.speed === undefined) c.speed = 1;
      if (c.volume === undefined) c.volume = 1;
      if (c.fadeIn === undefined) c.fadeIn = 0;
      if (c.fadeOut === undefined) c.fadeOut = 0;
      if (c.kind === 'text') c.text = Object.assign(App.defaultText(), c.text || {});
    }
    App.project = obj;
    resetSession(filePath);
  };

  function resetSession(filePath) {
    App.filePath = filePath || null;
    App.selectedId = null;
    App.selection = [];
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
    App.selection = App.selectedId ? [App.selectedId] : [];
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
    fadeIn: 0, fadeOut: 0, transform: G.defaultTransform(), filters: G.defaultFilters(), crop: G.defaultCrop(), chroma: G.defaultChroma(),
    keyframes: {}, transition: null, enhance: false, ...props,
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
    App.selection = App.selection.filter((x) => x !== id);
    App.magnetize();
    App.emit('change', { structural: true });
    App.emit('select');
  };

  // Exclui todos os selecionados (com ou sem fechar os espaços).
  App.deleteSelected = (ripple = false) => {
    const list = App.selectedClips();
    if (!list.length) return UI.toast('Selecione um clipe para excluir.', 'warn');
    if (list.length === 1) return App.deleteClip(list[0].id, ripple);
    App.checkpoint();
    const ids = new Set(list.map((c) => c.id));
    App.project.clips = App.project.clips.filter((c) => !ids.has(c.id));
    if (ripple) {
      // fecha os espaços de trás para frente, faixa por faixa
      for (const c of list.slice().sort((a, b) => b.start - a.start)) {
        for (const x of App.project.clips) if (x.trackId === c.trackId && x.start >= c.start + c.duration - 1e-3) x.start -= c.duration;
      }
    }
    App.selectedId = null;
    App.selection = [];
    App.magnetize();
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
    App.selection = [copy.id];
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
    const list = App.selectedClips().length > 1 ? App.selectedClips() : [App.clip(id)].filter(Boolean);
    if (!list.length) return;
    App.clipboard = JSON.parse(JSON.stringify(list));
    UI.toast(list.length > 1 ? list.length + ' clipes copiados' : 'Clipe copiado');
  };

  App.pasteClip = (at, trackId) => {
    if (!App.clipboard) return UI.toast('Nada copiado ainda', 'warn');
    App.checkpoint();
    const list = JSON.parse(JSON.stringify(Array.isArray(App.clipboard) ? App.clipboard : [App.clipboard]));
    const t0 = Math.min(...list.map((c) => c.start));
    const base = at === undefined ? App.time : at;
    const ids = [];
    for (const copy of list) {
      placeCopy(copy, list.length === 1 ? trackId || copy.trackId : copy.trackId, base + (copy.start - t0));
      ids.push(copy.id);
    }
    App.selection = ids;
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

  // Seleção. additive = Ctrl/Shift (adiciona ou remove da seleção).
  App.select = (id, additive = false) => {
    if (additive && id) {
      if (App.selection.includes(id)) {
        App.selection = App.selection.filter((x) => x !== id);
        if (App.selectedId === id) App.selectedId = App.selection[App.selection.length - 1] || null;
      } else {
        App.selection = App.selection.concat(id);
        App.selectedId = id;
      }
      App.emit('select');
      return;
    }
    if (App.selectedId === id && App.selection.length <= 1) return;
    App.selectedId = id;
    App.selection = id ? [id] : [];
    App.emit('select');
  };
  App.selectMany = (ids) => {
    App.selection = ids.slice();
    App.selectedId = ids[ids.length - 1] || null;
    App.emit('select');
  };
  App.isSelected = (id) => App.selection.includes(id) || App.selectedId === id;
  App.selectedClips = () => {
    const ids = new Set(App.selection);
    if (App.selectedId) ids.add(App.selectedId);
    return App.project.clips.filter((c) => ids.has(c.id));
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

  // ---------- Keyframes ----------
  // Define uma propriedade animável: se ela tem keyframes, grava/atualiza o keyframe no instante atual.
  App.setAnimProp = (c, prop, value) => {
    const list = c.keyframes && c.keyframes[prop];
    if (list && list.length) {
      const local = G.clamp(App.time - c.start, 0, c.duration);
      const near = list.find((k) => Math.abs(k.t - local) < 0.5 / App.project.settings.fps);
      if (near) near.v = value;
      else { list.push({ t: +local.toFixed(3), v: value, e: 'ease' }); list.sort((a, b) => a.t - b.t); }
    } else if (prop === 'volume') c.volume = value;
    else c.transform[prop] = value;
  };
  App.getAnimProp = (c, prop) => {
    const base = prop === 'volume' ? (c.volume === undefined ? 1 : c.volume) : c.transform[prop];
    return G.kf(c, prop, App.time - c.start, base);
  };
  App.kfAtTime = (c, prop) => {
    const list = c.keyframes && c.keyframes[prop];
    if (!list) return null;
    const local = App.time - c.start;
    return list.find((k) => Math.abs(k.t - local) < 0.5 / App.project.settings.fps) || null;
  };
  // Liga/desliga um keyframe da propriedade no instante atual.
  App.toggleKeyframe = (c, prop) => {
    c.keyframes = c.keyframes || {};
    const local = G.clamp(App.time - c.start, 0, c.duration);
    const cur = App.getAnimProp(c, prop);
    const list = c.keyframes[prop] || (c.keyframes[prop] = []);
    const near = App.kfAtTime(c, prop);
    if (near) {
      list.splice(list.indexOf(near), 1);
      if (!list.length) {
        delete c.keyframes[prop];
        if (prop === 'volume') c.volume = cur; else c.transform[prop] = cur;
      }
    } else {
      list.push({ t: +local.toFixed(3), v: cur, e: 'ease' });
      list.sort((a, b) => a.t - b.t);
    }
  };
  App.clearKeyframes = (c, prop) => {
    const cur = App.getAnimProp(c, prop);
    if (c.keyframes) delete c.keyframes[prop];
    if (prop === 'volume') c.volume = cur; else c.transform[prop] = cur;
  };

  // Presets de movimento (efeito Ken Burns, zoom de destaque etc.)
  App.MOTION_PRESETS = [
    { id: 'kb-in', name: 'Aproximar devagar', apply: (c) => ({ scale: [{ t: 0, v: 1, e: 'linear' }, { t: c.duration, v: 1.12, e: 'linear' }] }) },
    { id: 'kb-out', name: 'Afastar devagar', apply: (c) => ({ scale: [{ t: 0, v: 1.12, e: 'linear' }, { t: c.duration, v: 1, e: 'linear' }] }) },
    { id: 'pan-r', name: 'Panorâmica →', apply: (c) => ({ scale: [{ t: 0, v: 1.15 }], x: [{ t: 0, v: -0.06, e: 'linear' }, { t: c.duration, v: 0.06, e: 'linear' }] }) },
    { id: 'pan-l', name: 'Panorâmica ←', apply: (c) => ({ scale: [{ t: 0, v: 1.15 }], x: [{ t: 0, v: 0.06, e: 'linear' }, { t: c.duration, v: -0.06, e: 'linear' }] }) },
    { id: 'punch', name: 'Zoom de destaque', apply: (c) => ({ scale: [{ t: 0, v: 1 }, { t: Math.min(0.25, c.duration / 3), v: 1.25, e: 'ease' }] }) },
    { id: 'shake', name: 'Tremida', apply: (c) => { const k = []; for (let t = 0, i = 0; t <= Math.min(c.duration, 0.6); t += 0.06, i++) k.push({ t: +t.toFixed(3), v: (i % 2 ? 1 : -1) * 0.012 * (1 - t / 0.6), e: 'linear' }); k.push({ t: Math.min(c.duration, 0.66), v: 0 }); return { scale: [{ t: 0, v: 1.05 }], x: k }; } },
  ];

  // ---------- Marcadores, capítulos e trecho In/Out ----------
  App.addMarker = (t = App.time, label) => {
    App.checkpoint();
    const m = { id: App.uid(), t: +t.toFixed(3), label: label || 'Capítulo ' + (App.project.markers.length + 1) };
    App.project.markers.push(m);
    App.project.markers.sort((a, b) => a.t - b.t);
    App.emit('change', { light: true, from: 'markers' });
    App.emit('markers');
    return m;
  };
  App.removeMarker = (id) => {
    App.checkpoint();
    App.project.markers = App.project.markers.filter((m) => m.id !== id);
    App.emit('markers');
    App.emit('change', { light: true, from: 'markers' });
  };
  App.setRange = (which) => {
    App.checkpoint();
    const r = App.project.range || { in: 0, out: App.duration() };
    if (which === 'in') r.in = App.time;
    if (which === 'out') r.out = App.time;
    if (r.out <= r.in) { if (which === 'in') r.out = Math.max(r.in + 1, App.duration()); else r.in = Math.max(0, r.out - 1); }
    App.project.range = which === 'clear' ? null : r;
    App.emit('markers');
    App.emit('change', { light: true, from: 'range' });
  };

  // ---------- Linha do tempo magnética ----------
  // Na faixa principal não ficam buracos: os clipes encostam uns nos outros e os elementos
  // "presos" a eles (nas outras faixas) andam junto.
  App.magnetize = () => {
    if (!App.project.settings.magnetic) return;
    const base = App.baseTrack('video');
    if (!base) return;
    const main = App.clipsOn(base.id);
    let cursor = 0;
    for (const b of main) {
      const delta = cursor - b.start;
      if (Math.abs(delta) > 1e-4) {
        const attached = App.project.clips.filter((x) => x.trackId !== base.id && x.start >= b.start - 1e-3 && x.start < b.start + b.duration - 1e-3);
        b.start = cursor;
        for (const x of attached) x.start = Math.max(0, x.start + delta);
      }
      cursor = b.start + b.duration;
    }
  };

  // ---------- Cortes de trechos (silêncios, edição pelo texto) ----------
  // Remove trechos [a,b] da linha do tempo fechando o espaço. Clipes em "cutIds" são cortados;
  // os outros que atravessam o trecho (ex.: música) só encurtam, para não "pular".
  App.cutRanges = (ranges, cutIds) => {
    const rs = ranges.filter((r) => r[1] - r[0] > 0.02).sort((a, b) => b[0] - a[0]);
    for (const [a, b] of rs) {
      const len = b - a;
      const next = [];
      for (const c of App.project.clips) {
        const end = c.start + c.duration;
        if (end <= a + 1e-4) { next.push(c); continue; }
        if (c.start >= b - 1e-4) { c.start -= len; next.push(c); continue; }
        // sobrepõe o trecho
        if (cutIds && !cutIds.has(c.id) && !(c.start >= a && end <= b)) {
          if (c.start < a) { c.duration = Math.max(0.05, c.duration - Math.min(end, b) + a); next.push(c); }
          else { const cut = b - c.start; c.start = a; c.duration = Math.max(0.05, c.duration - cut); c.in = (c.in || 0) + cut * (c.speed || 1); next.push(c); }
          continue;
        }
        if (c.start < a) {
          // parte da esquerda
          const left = c;
          if (end > b) {
            const right = JSON.parse(JSON.stringify(c));
            right.id = App.uid();
            right.start = a;
            right.in = (c.in || 0) + (b - c.start) * (c.speed || 1);
            right.duration = end - b;
            right.fadeIn = 0;
            right.transition = null;
            if (right.kind === 'text' && right.text.words) right.text.words = shiftWords(right.text.words, -(b - c.start));
            next.push(right);
          }
          left.duration = a - c.start;
          left.fadeOut = Math.min(left.fadeOut || 0, left.duration / 2);
          next.push(left);
        } else if (end > b) {
          const cut = b - c.start;
          c.in = (c.in || 0) + cut * (c.speed || 1);
          c.duration = end - b;
          c.start = a;
          c.fadeIn = Math.min(c.fadeIn || 0, c.duration / 2);
          c.transition = null;
          if (c.kind === 'text' && c.text.words) c.text.words = shiftWords(c.text.words, -cut);
          next.push(c);
        }
        // totalmente dentro: some
      }
      App.project.clips = next.filter((c) => c.duration > 0.04);
      for (const mk of App.project.markers) { if (mk.t >= b) mk.t -= len; else if (mk.t > a) mk.t = a; }
    }
    const ids = new Set(App.project.clips.map((c) => c.id));
    App.selection = App.selection.filter((id) => ids.has(id));
    if (App.selectedId && !ids.has(App.selectedId)) App.selectedId = null;
  };
  function shiftWords(words, d) {
    return words.map((w) => ({ ...w, s: +(w.s + d).toFixed(3), e: +(w.e + d).toFixed(3) }));
  }

  // Cópia do projeto só com o trecho [a,b], começando em 0 (exportar trecho e criar Shorts).
  App.sliceProject = (proj, a, b) => {
    const p = JSON.parse(JSON.stringify(proj));
    const out = [];
    for (const c of p.clips) {
      const end = c.start + c.duration;
      if (end <= a + 1e-3 || c.start >= b - 1e-3) continue;
      if (c.start < a) {
        const cut = a - c.start;
        c.in = (c.in || 0) + cut * (c.speed || 1);
        c.duration -= cut;
        c.start = a;
        c.fadeIn = 0;
        c.transition = null;
        if (c.keyframes) for (const k of Object.keys(c.keyframes)) c.keyframes[k] = c.keyframes[k].map((x) => ({ ...x, t: x.t - cut }));
        if (c.kind === 'text' && c.text.words) c.text.words = shiftWords(c.text.words, -cut);
      }
      if (c.start + c.duration > b) { c.duration = b - c.start; c.fadeOut = 0; }
      c.start -= a;
      out.push(c);
    }
    p.clips = out;
    p.markers = (p.markers || []).filter((m) => m.t >= a && m.t < b).map((m) => ({ ...m, t: m.t - a }));
    p.range = null;
    return p;
  };

  App.clipLabel = (c) => {
    if (c.kind === 'text') {
      const st = c.text && c.text.style;
      if (st === 'subscribe') return 'Inscreva-se';
      if (st === 'endcard') return 'Tela final';
      return (c.text && c.text.content.split('\n')[0]) || 'Texto';
    }
    if (c.kind === 'color') return 'Cor sólida';
    const m = App.media(c.mediaId);
    return m ? m.name : 'Mídia ausente';
  };
})();
