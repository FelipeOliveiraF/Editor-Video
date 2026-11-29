'use strict';
// Painel da direita: propriedades do clipe selecionado ou do projeto.
(function () {
  const G = window.Geometry;
  const h = UI.h;
  const I = UI.icon;
  let root;
  let collapsed = JSON.parse(localStorage.getItem('insp-collapsed') || '{}');

  App.inspector = {
    init() {
      root = document.getElementById('inspector');
      App.on('select', render);
      App.on('project', render);
      App.on('project-settings', render);
      App.on('change', (d) => {
        if (d && d.from === 'inspector') return;
        if (d && d.light && d.from !== 'preview-end') return;
        render();
      });
    },
  };

  // ---------- Construtores de controles ----------
  function section(title, icon, id, ...children) {
    const s = h('section', { class: 'insp-section' + (collapsed[id] ? ' collapsed' : '') });
    const head = h('button', { class: 'insp-head', html: `${I(icon, 15)}<span></span><span class="chev">${I('chevronRight', 14)}</span>` });
    head.querySelector('span').textContent = title;
    head.addEventListener('click', () => {
      s.classList.toggle('collapsed');
      collapsed[id] = s.classList.contains('collapsed');
      localStorage.setItem('insp-collapsed', JSON.stringify(collapsed));
    });
    s.append(head, h('div', { class: 'insp-body' }, ...children));
    return s;
  }

  function field(label, control, extra) {
    return h('div', { class: 'field' }, h('label', { text: label }), control, extra || null);
  }

  // Alteração vinda do painel: cria passo de desfazer agrupado e avisa o resto do app.
  function change(clip, key, fn, structural) {
    App.checkpoint('insp:' + (clip ? clip.id : 'proj') + ':' + key);
    fn();
    App.emit('change', { from: 'inspector', structural: !!structural });
  }

  // Controle deslizante com valor editável e duplo clique para voltar ao padrão.
  function slider({ label, min, max, step, get, set, toView = (v) => v, fromView = (v) => v, unit = '', def, key, clip, decimals = 0 }) {
    const wrap = h('div', { class: 'slider-row' });
    const range = h('input', { type: 'range', min, max, step });
    const num = h('input', { type: 'number', class: 'num', min, max, step });
    const fmt = (v) => (+v).toFixed(decimals);
    const sync = () => { const v = toView(get()); range.value = v; num.value = fmt(v); paint(); };
    const paint = () => { const p = ((range.value - min) / (max - min)) * 100; range.style.setProperty('--p', p + '%'); };
    const apply = (v) => {
      v = Math.max(min, Math.min(max, +v));
      if (Number.isNaN(v)) return;
      change(clip, key || label, () => set(fromView(v)));
      range.value = v;
      num.value = fmt(v);
      paint();
    };
    range.addEventListener('input', () => apply(range.value));
    num.addEventListener('change', () => apply(num.value));
    range.addEventListener('dblclick', () => { if (def !== undefined) apply(toView(def)); });
    range.title = def !== undefined ? 'Duplo clique para voltar ao padrão' : '';
    sync();
    wrap.append(range, h('span', { class: 'num-wrap' }, num, unit ? h('span', { class: 'unit', text: unit }) : null));
    return field(label, wrap);
  }

  function colorPicker(value, onChange) {
    const wrap = h('label', { class: 'color-pick' });
    const sw = h('span', { class: 'sw', style: { background: value } });
    const inp = h('input', { type: 'color', value });
    const txt = h('span', { class: 'hex', text: value.toUpperCase() });
    inp.addEventListener('input', () => { sw.style.background = inp.value; txt.textContent = inp.value.toUpperCase(); onChange(inp.value); });
    wrap.append(sw, txt, inp);
    return wrap;
  }

  function seg(options, value, onChange) {
    const wrap = h('div', { class: 'seg' });
    for (const o of options) {
      const b = h('button', { class: value === o.value ? 'active' : '', title: o.title || o.label || '', html: o.icon ? I(o.icon, 15) + (o.label ? `<span>${o.label}</span>` : '') : '' });
      if (!o.icon) b.textContent = o.label;
      b.addEventListener('click', () => {
        wrap.querySelectorAll('button').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        onChange(o.value);
      });
      wrap.append(b);
    }
    return wrap;
  }

  function toggle(label, value, onChange) {
    const inp = h('input', { type: 'checkbox' });
    inp.checked = !!value;
    inp.addEventListener('change', () => onChange(inp.checked));
    return h('label', { class: 'switch' }, inp, h('span', { class: 'track' }), h('span', { class: 'switch-label', text: label }));
  }

  function timeInput(value, onChange, min = 0) {
    const inp = h('input', { type: 'number', class: 'num wide', step: '0.1', min });
    inp.value = value.toFixed(2);
    inp.addEventListener('change', () => { const v = parseFloat(String(inp.value).replace(',', '.')); if (!Number.isNaN(v)) onChange(Math.max(min, v)); });
    return h('span', { class: 'num-wrap' }, inp, h('span', { class: 'unit', text: 's' }));
  }

  // ---------- Renderização ----------
  function render() {
    if (!root || !App.project) return;
    const active = document.activeElement;
    if (active && root.contains(active) && (active.tagName === 'TEXTAREA' || (active.tagName === 'INPUT' && active.type !== 'range'))) {
      // Evita perder o que o usuário está digitando.
      const c = App.selected();
      if (c && root.dataset.clip === c.id) return;
    }
    const scroll = root.scrollTop;
    root.innerHTML = '';
    const c = App.selected();
    root.dataset.clip = c ? c.id : '';
    if (!c) renderProject();
    else renderClip(c);
    root.scrollTop = scroll;
  }

  function renderProject() {
    const s = App.project.settings;
    root.append(h('div', { class: 'insp-title', html: `${I('sliders', 18)}<div><b>Projeto</b><small>Selecione um clipe para editá-lo</small></div>` }));

    const name = h('input', { type: 'text', class: 'text-input', value: App.project.name });
    name.addEventListener('change', () => { change(null, 'name', () => { App.project.name = name.value.trim() || 'Meu projeto'; }); App.emit('dirty'); });

    const aspects = h('div', { class: 'aspect-grid' });
    for (const a of App.ASPECTS) {
      const r = a.w / a.h;
      const bw = r >= 1 ? 30 : 30 * r;
      const bh = r >= 1 ? 30 / r : 30;
      const b = h('button', { class: 'aspect-card' + (s.aspect === a.id ? ' active' : ''), title: a.hint, html: `<span class="ar-box" style="width:${bw}px;height:${bh}px"></span><b>${a.id}</b><small>${a.name}</small>` });
      b.addEventListener('click', () => {
        change(null, 'aspect', () => Object.assign(s, { aspect: a.id, width: a.w, height: a.h }));
        App.emit('project-settings');
      });
      aspects.append(b);
    }

    const fps = seg([24, 25, 30, 60].map((v) => ({ value: v, label: String(v) })), s.fps, (v) => change(null, 'fps', () => { s.fps = v; }));
    const bg = colorPicker(s.background, (v) => change(null, 'bg', () => { s.background = v; }));

    root.append(section('Configurações', 'sliders', 'proj', field('Nome do projeto', name), field('Formato do vídeo', aspects), field('Quadros por segundo', fps), field('Cor de fundo', bg)));

    const dur = App.duration();
    root.append(section('Resumo', 'film', 'summary', h('div', { class: 'stats' },
      h('div', {}, h('b', { text: UI.fmtTime(dur, false) }), h('small', { text: 'duração' })),
      h('div', {}, h('b', { text: String(App.project.clips.length) }), h('small', { text: 'clipes' })),
      h('div', {}, h('b', { text: `${s.width}×${s.height}` }), h('small', { text: 'resolução' })),
    )));

    const keys = [
      ['Espaço', 'Reproduzir / pausar'], ['S', 'Dividir no cursor'], ['Delete', 'Excluir clipe'], ['Ctrl+Z / Ctrl+Y', 'Desfazer / refazer'],
      ['Ctrl+C / Ctrl+V', 'Copiar / colar'], ['Ctrl+D', 'Duplicar'], ['← →', 'Andar 1 quadro (Shift: 1s)'], ['Home / End', 'Início / fim'],
      ['+ / −', 'Zoom da linha do tempo'], ['Ctrl+roda', 'Zoom no ponto do mouse'], ['Ctrl+S', 'Salvar projeto'], ['Ctrl+E', 'Exportar vídeo'],
    ];
    const list = h('div', { class: 'keys' });
    for (const [k, d] of keys) list.append(h('div', {}, h('kbd', { text: k }), h('span', { text: d })));
    root.append(section('Atalhos do teclado', 'keyboard', 'keys', list));
  }

  function renderClip(c) {
    const m = App.media(c.mediaId);
    const kindName = { video: 'Vídeo', image: 'Foto', audio: 'Áudio', text: 'Texto', color: 'Cor sólida' }[c.kind];
    const icon = { video: 'film', image: 'image', audio: 'music', text: 'type', color: 'palette' }[c.kind];
    const title = h('div', { class: 'insp-title kind-' + c.kind, html: `${I(icon, 18)}<div><b></b><small>${kindName}</small></div>` });
    title.querySelector('b').textContent = App.clipLabel(c);
    const del = h('button', { class: 'icon-btn', title: 'Excluir clipe', html: I('trash', 16), onclick: () => App.deleteClip(c.id) });
    title.append(del);
    root.append(title);

    // Tempo
    const maxD = App.maxDuration(c);
    const timing = h('div', { class: 'two-col' },
      field('Início', timeInput(c.start, (v) => {
        if (!App.isFree(c.trackId, v, c.duration, c.id)) return UI.toast('Já existe outro clipe nesse ponto da faixa.', 'warn');
        change(c, 'start', () => { c.start = v; }, true);
      })),
      field('Duração', timeInput(c.duration, (v) => {
        v = Math.max(0.1, Math.min(v, maxD));
        const next = App.project.clips.filter((x) => x.trackId === c.trackId && x.id !== c.id && x.start >= c.start + c.duration - 1e-3).reduce((mn, x) => Math.min(mn, x.start), Infinity);
        if (c.start + v > next + 1e-3) { v = next - c.start; UI.toast('A duração foi limitada pelo próximo clipe da faixa.', 'warn'); }
        change(c, 'duration', () => { c.duration = v; c.fadeIn = Math.min(c.fadeIn, v / 2); c.fadeOut = Math.min(c.fadeOut, v / 2); }, true);
        render();
      }, 0.1)),
    );
    root.append(section('Tempo', 'gauge', 'timing', timing, c.kind === 'video' || c.kind === 'audio' ? h('p', { class: 'hint', text: 'Dica: arraste as bordas do clipe na linha do tempo para cortar o começo ou o fim.' }) : null));

    if (c.kind === 'text') renderTextProps(c);
    if (c.kind === 'color') {
      root.append(section('Cor', 'palette', 'color', field('Cor de preenchimento', colorPicker(c.color, (v) => change(c, 'color', () => { c.color = v; })))));
    }
    if (c.kind === 'video' || c.kind === 'image') renderTransform(c);
    if (c.kind === 'text' || c.kind === 'color') {
      root.append(section('Aparência', 'layers', 'look',
        slider({ label: 'Opacidade', clip: c, min: 0, max: 100, step: 1, unit: '%', def: 1, get: () => c.transform.opacity, set: (v) => { c.transform.opacity = v; }, toView: (v) => v * 100, fromView: (v) => v / 100 }),
        c.kind === 'text' ? slider({ label: 'Rotação', clip: c, min: -180, max: 180, step: 1, unit: '°', def: 0, get: () => c.transform.rotation, set: (v) => { c.transform.rotation = v; } }) : null,
      ));
    }
    if (c.kind === 'video' || c.kind === 'image') renderFilters(c);
    if (c.kind === 'video' || c.kind === 'audio') renderSpeed(c);
    if (c.kind === 'audio' || (c.kind === 'video' && m && m.hasAudio)) renderAudio(c, m);
    renderFades(c);
  }

  function renderTransform(c) {
    const t = c.transform;
    const fit = seg([{ value: 'contain', label: 'Ajustar', title: 'Mostra a imagem inteira (pode sobrar faixas nas bordas)' }, { value: 'cover', label: 'Preencher', title: 'Preenche a tela toda (pode cortar as bordas)' }], t.fit, (v) => change(c, 'fit', () => { t.fit = v; }));
    const flips = h('div', { class: 'btn-row' },
      h('button', { class: 'btn sm' + (t.flipH ? ' active' : ''), html: I('flipH', 15) + '<span>Espelhar</span>', onclick: () => { change(c, 'flipH', () => { t.flipH = !t.flipH; }); render(); } }),
      h('button', { class: 'btn sm' + (t.flipV ? ' active' : ''), html: I('flipV', 15) + '<span>Inverter</span>', onclick: () => { change(c, 'flipV', () => { t.flipV = !t.flipV; }); render(); } }),
      h('button', { class: 'btn sm', html: I('rotate', 15) + '<span>90°</span>', onclick: () => { change(c, 'rot90', () => { t.rotation = ((t.rotation + 90 + 180) % 360) - 180; }); render(); } }),
    );
    const reset = h('button', { class: 'btn sm ghost', html: I('reset', 14) + '<span>Redefinir posição e tamanho</span>', onclick: () => { change(c, 'treset', () => { c.transform = Object.assign(G.defaultTransform(), { fit: t.fit }); }); render(); } });
    root.append(section('Posição e tamanho', 'maximize', 'transform',
      field('Encaixe na tela', fit),
      slider({ label: 'Tamanho', clip: c, min: 5, max: 400, step: 1, unit: '%', def: 1, get: () => t.scale, set: (v) => { t.scale = v; }, toView: (v) => v * 100, fromView: (v) => v / 100 }),
      slider({ label: 'Posição horizontal', clip: c, min: -100, max: 100, step: 0.5, unit: '%', def: 0, decimals: 1, get: () => t.x, set: (v) => { t.x = v; }, toView: (v) => v * 100, fromView: (v) => v / 100 }),
      slider({ label: 'Posição vertical', clip: c, min: -100, max: 100, step: 0.5, unit: '%', def: 0, decimals: 1, get: () => t.y, set: (v) => { t.y = v; }, toView: (v) => v * 100, fromView: (v) => v / 100 }),
      slider({ label: 'Rotação', clip: c, min: -180, max: 180, step: 1, unit: '°', def: 0, get: () => t.rotation, set: (v) => { t.rotation = v; } }),
      slider({ label: 'Opacidade', clip: c, min: 0, max: 100, step: 1, unit: '%', def: 1, get: () => t.opacity, set: (v) => { t.opacity = v; }, toView: (v) => v * 100, fromView: (v) => v / 100 }),
      flips, reset,
      h('p', { class: 'hint', text: 'Você também pode arrastar o elemento direto na prévia e usar a roda do mouse sobre ele para mudar o tamanho.' }),
    ));
  }

  function renderFilters(c) {
    const f = c.filters;
    const presets = h('div', { class: 'chip-row' });
    for (const p of G.FILTER_PRESETS) {
      const pf = Object.assign(G.defaultFilters(), p.f);
      const isActive = Object.keys(pf).every((k) => Math.abs(pf[k] - f[k]) < 1e-6);
      presets.append(h('button', { class: 'chip' + (isActive ? ' active' : ''), text: p.name, onclick: () => { change(c, 'preset', () => { c.filters = pf; }); render(); } }));
    }
    root.append(section('Cor e filtros', 'wand', 'filters',
      presets,
      slider({ label: 'Brilho', clip: c, min: -100, max: 100, step: 1, def: 0, get: () => f.brightness, set: (v) => { f.brightness = v; }, toView: (v) => v * 200, fromView: (v) => v / 200 }),
      slider({ label: 'Contraste', clip: c, min: 0, max: 200, step: 1, unit: '%', def: 1, get: () => f.contrast, set: (v) => { f.contrast = v; }, toView: (v) => v * 100, fromView: (v) => v / 100 }),
      slider({ label: 'Saturação', clip: c, min: 0, max: 300, step: 1, unit: '%', def: 1, get: () => f.saturation, set: (v) => { f.saturation = v; }, toView: (v) => v * 100, fromView: (v) => v / 100 }),
      slider({ label: 'Sépia', clip: c, min: 0, max: 100, step: 1, unit: '%', def: 0, get: () => f.sepia, set: (v) => { f.sepia = v; }, toView: (v) => v * 100, fromView: (v) => v / 100 }),
      slider({ label: 'Matiz (tom das cores)', clip: c, min: -180, max: 180, step: 1, unit: '°', def: 0, get: () => f.hue, set: (v) => { f.hue = v; } }),
      slider({ label: 'Desfoque', clip: c, min: 0, max: 40, step: 0.5, def: 0, decimals: 1, get: () => f.blur, set: (v) => { f.blur = v; } }),
    ));
  }

  function renderSpeed(c) {
    const presets = h('div', { class: 'chip-row' });
    for (const s of [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4]) {
      presets.append(h('button', { class: 'chip' + (Math.abs((c.speed || 1) - s) < 1e-6 ? ' active' : ''), text: String(s).replace('.', ',') + 'x', onclick: () => { change(c, 'speed', () => App.setSpeed(c, s), true); render(); } }));
    }
    root.append(section('Velocidade', 'gauge', 'speed',
      presets,
      slider({ label: 'Velocidade personalizada', clip: c, min: 0.1, max: 8, step: 0.05, unit: 'x', def: 1, decimals: 2, key: 'speed', get: () => c.speed || 1, set: (v) => App.setSpeed(c, v) }),
      h('p', { class: 'hint', text: 'Menor que 1x = câmera lenta. O tom da voz é preservado.' }),
    ));
  }

  function renderAudio(c, m) {
    const parts = [
      slider({ label: 'Volume', clip: c, min: 0, max: 200, step: 1, unit: '%', def: 1, get: () => (c.volume === undefined ? 1 : c.volume), set: (v) => { c.volume = v; }, toView: (v) => v * 100, fromView: (v) => v / 100 }),
      toggle('Sem som (mudo)', c.muted, (v) => change(c, 'mute', () => { c.muted = v; })),
    ];
    if (c.kind === 'video' && m && m.hasAudio && !c.muted) {
      parts.push(h('button', { class: 'btn sm', html: I('unlink', 15) + '<span>Separar áudio do vídeo</span>', onclick: () => App.detachAudio(c.id) }));
    }
    parts.push(h('p', { class: 'hint', text: 'Acima de 100% o volume é amplificado só no vídeo exportado (a prévia vai até 100%).' }));
    root.append(section('Áudio', 'volume', 'audio', ...parts));
  }

  function renderFades(c) {
    const maxF = Math.max(0.1, Math.min(5, c.duration / 2));
    const isAudio = c.kind === 'audio';
    root.append(section(isAudio ? 'Entrada e saída do som' : 'Transições', 'blend', 'fades',
      slider({ label: isAudio ? 'Aumentar aos poucos (início)' : 'Surgir (fade de entrada)', clip: c, min: 0, max: +maxF.toFixed(1), step: 0.1, unit: 's', def: 0, decimals: 1, get: () => c.fadeIn, set: (v) => { c.fadeIn = v; } }),
      slider({ label: isAudio ? 'Diminuir aos poucos (fim)' : 'Sumir (fade de saída)', clip: c, min: 0, max: +maxF.toFixed(1), step: 0.1, unit: 's', def: 0, decimals: 1, get: () => c.fadeOut, set: (v) => { c.fadeOut = v; } }),
    ));
  }

  function renderTextProps(c) {
    const t = c.text;
    const ta = h('textarea', { class: 'text-area', rows: 3, placeholder: 'Digite seu texto' });
    ta.value = t.content;
    ta.addEventListener('input', () => {
      change(c, 'content', () => { t.content = ta.value; });
      const b = root.querySelector('.insp-title b');
      if (b) b.textContent = App.clipLabel(c);
      App.timeline.render();
    });

    const font = h('select', { class: 'select' });
    for (const f of App.FONTS) {
      const o = h('option', { value: f, text: f });
      o.style.fontFamily = `"${f}"`;
      if (f === t.font) o.selected = true;
      font.append(o);
    }
    font.style.fontFamily = `"${t.font}"`;
    font.addEventListener('change', () => { font.style.fontFamily = `"${font.value}"`; change(c, 'font', () => { t.font = font.value; }); });

    const styleRow = h('div', { class: 'btn-row' },
      h('button', { class: 'btn sm icon-only' + (t.bold ? ' active' : ''), title: 'Negrito', html: I('bold', 15), onclick: (e) => { change(c, 'bold', () => { t.bold = !t.bold; }); e.currentTarget.classList.toggle('active', t.bold); } }),
      h('button', { class: 'btn sm icon-only' + (t.italic ? ' active' : ''), title: 'Itálico', html: I('italic', 15), onclick: (e) => { change(c, 'italic', () => { t.italic = !t.italic; }); e.currentTarget.classList.toggle('active', t.italic); } }),
      seg([{ value: 'left', icon: 'alignLeft', title: 'Alinhar à esquerda' }, { value: 'center', icon: 'alignCenter', title: 'Centralizar' }, { value: 'right', icon: 'alignRight', title: 'Alinhar à direita' }], t.align, (v) => change(c, 'align', () => { t.align = v; })),
    );

    const posPresets = h('div', { class: 'pos-grid', title: 'Posição rápida' });
    for (const y of [0.15, 0.5, 0.85]) {
      for (const x of [0.2, 0.5, 0.8]) {
        posPresets.append(h('button', { class: Math.abs(t.x - x) < 0.01 && Math.abs(t.y - y) < 0.01 ? 'active' : '', onclick: () => { change(c, 'pos', () => { t.x = x; t.y = y; }); render(); } }));
      }
    }

    root.append(section('Texto', 'type', 'text',
      ta,
      field('Fonte', font),
      styleRow,
      slider({ label: 'Tamanho', clip: c, min: 8, max: 400, step: 1, def: 90, get: () => t.size, set: (v) => { t.size = v; } }),
      field('Cor do texto', colorPicker(t.color, (v) => change(c, 'tcolor', () => { t.color = v; }))),
      slider({ label: 'Espaçamento entre linhas', clip: c, min: 80, max: 250, step: 5, unit: '%', def: 1.2, get: () => t.lineHeight, set: (v) => { t.lineHeight = v; }, toView: (v) => v * 100, fromView: (v) => v / 100 }),
    ));

    root.append(section('Posição do texto', 'maximize', 'tpos',
      field('Posição rápida', posPresets),
      slider({ label: 'Horizontal', clip: c, min: 0, max: 100, step: 0.5, unit: '%', def: 0.5, decimals: 1, get: () => t.x, set: (v) => { t.x = v; }, toView: (v) => v * 100, fromView: (v) => v / 100 }),
      slider({ label: 'Vertical', clip: c, min: 0, max: 100, step: 0.5, unit: '%', def: 0.5, decimals: 1, get: () => t.y, set: (v) => { t.y = v; }, toView: (v) => v * 100, fromView: (v) => v / 100 }),
      h('p', { class: 'hint', text: 'Ou arraste o texto direto na prévia.' }),
    ));

    root.append(section('Contorno, fundo e sombra', 'palette', 'tstyle',
      slider({ label: 'Contorno', clip: c, min: 0, max: 30, step: 0.5, def: 0, decimals: 1, get: () => t.stroke, set: (v) => { t.stroke = v; } }),
      field('Cor do contorno', colorPicker(t.strokeColor, (v) => change(c, 'scolor', () => { t.strokeColor = v; }))),
      toggle('Caixa de fundo', t.bg, (v) => { change(c, 'bg', () => { t.bg = v; }); render(); }),
      t.bg ? field('Cor do fundo', colorPicker(t.bgColor, (v) => change(c, 'bgcolor', () => { t.bgColor = v; }))) : null,
      t.bg ? slider({ label: 'Opacidade do fundo', clip: c, min: 0, max: 100, step: 1, unit: '%', def: 0.6, get: () => t.bgOpacity, set: (v) => { t.bgOpacity = v; }, toView: (v) => v * 100, fromView: (v) => v / 100 }) : null,
      toggle('Sombra / brilho', t.shadow, (v) => { change(c, 'shadow', () => { t.shadow = v; }); render(); }),
      t.shadow ? field('Cor da sombra', colorPicker(t.shadowColor, (v) => change(c, 'shcolor', () => { t.shadowColor = v; }))) : null,
      t.shadow ? slider({ label: 'Suavidade da sombra', clip: c, min: 0, max: 80, step: 1, def: 10, get: () => t.shadowBlur, set: (v) => { t.shadowBlur = v; } }) : null,
    ));
  }
})();
