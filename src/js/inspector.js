'use strict';
// Painel da direita: propriedades do clipe selecionado ou do projeto.
(function () {
  const G = window.Geometry;
  const h = UI.h;
  const I = UI.icon;
  let root;
  const collapsed = JSON.parse(localStorage.getItem('insp-collapsed') || '{"crop":true,"chroma":true,"lut":true,"pip":true}');

  App.inspector = {
    init() {
      root = document.getElementById('inspector');
      App.on('select', render);
      App.on('project', render);
      App.on('project-settings', render);
      App.on('markers', () => { if (!App.selected()) render(); });
      App.on('change', (d) => {
        if (d && d.from === 'inspector') return;
        if (d && d.light && d.from !== 'preview-end') return;
        render();
      });
      // Com keyframes, os valores mudam conforme o cursor anda
      let tq = null;
      App.on('time', () => {
        const c = App.selected();
        if (!c || App.playing || !G.hasAnyKf(c)) return;
        clearTimeout(tq);
        tq = setTimeout(render, 60);
      });
      App.on('play', () => { if (!App.playing) render(); });
    },
    render: () => render(),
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
    const lab = h('label', { text: label });
    if (extra) lab.append(extra);
    return h('div', { class: 'field' }, lab, control);
  }

  // Alteração vinda do painel: cria passo de desfazer agrupado e avisa o resto do app.
  function change(clip, key, fn, structural) {
    App.checkpoint('insp:' + (clip ? clip.id : 'proj') + ':' + key);
    fn();
    App.emit('change', { from: 'inspector', structural: !!structural });
  }

  // Botão de keyframe (losango) para propriedades animáveis.
  function kfButton(c, prop) {
    const has = G.hasKf(c, prop);
    const at = App.kfAtTime(c, prop);
    const b = h('button', { class: 'kf-btn' + (at ? ' on' : has ? ' some' : ''), title: at ? 'Remover keyframe neste ponto' : has ? 'Adicionar keyframe neste ponto (a propriedade está animada)' : 'Animar: cria um keyframe neste ponto. Depois mova o cursor e mude o valor.', html: I('diamond', 12) });
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const local = App.time - c.start;
      if (local < -0.001 || local > c.duration + 0.001) {
        UI.toast('Coloque o cursor (linha vermelha) dentro deste clipe para criar keyframes.', 'warn');
        return;
      }
      change(c, 'kf' + prop + Date.now(), () => App.toggleKeyframe(c, prop));
      render();
      App.timeline.render();
    });
    return b;
  }

  // Controle deslizante com valor editável e duplo clique para voltar ao padrão.
  function slider({ label, min, max, step, get, set, toView = (v) => v, fromView = (v) => v, unit = '', def, key, clip, decimals = 0, kf }) {
    const wrap = h('div', { class: 'slider-row' });
    const range = h('input', { type: 'range', min, max, step });
    const num = h('input', { type: 'number', class: 'num', min, max, step });
    const fmt = (v) => (+v).toFixed(decimals);
    const paint = () => { const p = ((range.value - min) / (max - min)) * 100; range.style.setProperty('--p', p + '%'); };
    const sync = () => { const v = toView(get()); range.value = v; num.value = fmt(v); paint(); };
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
    return field(label, wrap, kf ? kfButton(clip, kf) : null);
  }

  // Slider de propriedade animável (posição, tamanho, rotação, opacidade, volume).
  function animSlider(c, prop, opts) {
    return slider({ ...opts, clip: c, kf: prop, key: 'a' + prop, get: () => App.getAnimProp(c, prop), set: (v) => App.setAnimProp(c, prop, v) });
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

  function select(options, value, onChange) {
    const s = h('select', { class: 'select' });
    for (const o of options) s.append(h('option', { value: o.id, text: o.name, selected: o.id === value }));
    s.addEventListener('change', () => onChange(s.value));
    return s;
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

  const pct = { toView: (v) => v * 100, fromView: (v) => v / 100, unit: '%' };

  // ---------- Renderização ----------
  function render() {
    if (!root || !App.project) return;
    const active = document.activeElement;
    if (active && root.contains(active) && (active.tagName === 'TEXTAREA' || (active.tagName === 'INPUT' && !['range', 'checkbox', 'color'].includes(active.type)))) {
      const c = App.selected();
      if (c && root.dataset.clip === c.id) return;
    }
    const scroll = root.scrollTop;
    root.innerHTML = '';
    const c = App.selected();
    root.dataset.clip = c ? c.id : '';
    const many = App.selectedClips();
    if (many.length > 1) renderMulti(many);
    else if (!c) renderProject();
    else renderClip(c);
    root.scrollTop = scroll;
  }

  function renderMulti(list) {
    root.append(h('div', { class: 'insp-title', html: `${I('layers', 18)}<div><b>${list.length} clipes selecionados</b><small>Ctrl+clique para adicionar/remover</small></div>` }));
    const visual = list.filter((c) => c.kind === 'video' || c.kind === 'image' || c.kind === 'color');
    const sound = list.filter((c) => c.kind === 'audio' || c.kind === 'video');
    const trSel = select(G.TRANSITIONS, 'fade', () => {});
    const durIn = h('input', { type: 'number', class: 'num wide', value: '0.5', step: '0.1', min: '0.1' });
    root.append(section('Ações', 'sliders', 'multi',
      h('div', { class: 'btn-col' },
        h('button', { class: 'btn sm', html: I('trash', 15) + '<span>Excluir todos</span>', onclick: () => App.deleteSelected(false) }),
        h('button', { class: 'btn sm', html: I('trash', 15) + '<span>Excluir e fechar os espaços</span>', onclick: () => App.deleteSelected(true) }),
        sound.length ? h('button', { class: 'btn sm', html: I('wand', 15) + '<span>Cortar silêncios destes clipes</span>', onclick: () => App.tools.silenceDialog(sound) }) : null,
        sound.length ? h('button', { class: 'btn sm', html: I('mic', 15) + '<span>Tratar a voz de todos (Padrão)</span>', onclick: () => { change(null, 'enh', () => sound.forEach((c) => { c.enhance = 'normal'; })); UI.toast('Tratamento de voz ligado'); } }) : null,
      ),
    ));
    if (visual.length) {
      root.append(section('Transição de entrada em todos', 'blend', 'multitr',
        field('Tipo', trSel),
        field('Duração', h('span', { class: 'num-wrap' }, durIn, h('span', { class: 'unit', text: 's' }))),
        h('button', { class: 'btn sm', html: I('check', 15) + '<span>Aplicar</span>', onclick: () => {
          change(null, 'multitr', () => visual.forEach((c) => { c.transition = trSel.value === 'none' ? null : { type: trSel.value, duration: Math.max(0.1, +durIn.value || 0.5) }; }));
          App.timeline.render();
          UI.toast('Transição aplicada em ' + visual.length + ' clipe(s)');
        } }),
      ));
    }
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

    root.append(section('Configurações', 'sliders', 'proj', field('Nome do projeto', name), field('Formato do vídeo', aspects), field('Quadros por segundo', fps), field('Cor de fundo', bg),
      toggle('Mostrar área segura (Shorts/Reels)', App.showSafe, (v) => { App.showSafe = v; }),
    ));

    const dur = App.duration();
    root.append(section('Resumo', 'film', 'summary', h('div', { class: 'stats' },
      h('div', {}, h('b', { text: UI.fmtTime(dur, false) }), h('small', { text: 'duração' })),
      h('div', {}, h('b', { text: String(App.project.clips.length) }), h('small', { text: 'clipes' })),
      h('div', {}, h('b', { text: `${s.width}×${s.height}` }), h('small', { text: 'resolução' })),
    )));

    // Áudio do projeto
    const au = App.project.audio;
    root.append(section('Áudio', 'volume', 'paudio',
      toggle('Abaixar a música quando alguém fala', au.duck, (v) => { change(null, 'duck', () => { au.duck = v; }); if (v) App.tools.ensureLevels(); }),
      slider({ label: 'Volume da música durante a fala', clip: null, min: 5, max: 80, step: 1, def: 0.3, get: () => au.duckLevel, set: (v) => { au.duckLevel = v; }, ...pct }),
      h('p', { class: 'hint', text: 'Vale para as faixas marcadas com a nota musical (♪) na linha do tempo. A normalização para o volume padrão do YouTube (-14 LUFS) fica na janela de exportação.' }),
    ));

    // Capítulos
    const markers = App.project.markers || [];
    const list = h('div', { class: 'marker-list' });
    for (const mk of markers) {
      const inp = h('input', { type: 'text', class: 'text-input sm', value: mk.label });
      inp.addEventListener('change', () => { change(null, 'mk' + mk.id, () => { mk.label = inp.value.trim() || mk.label; }); App.emit('markers'); });
      list.append(h('div', { class: 'marker-row' },
        h('button', { class: 'link', text: UI.fmtTime(mk.t, false), title: 'Ir para este ponto', onclick: () => { App.seek(mk.t); App.timeline.scrollToTime(mk.t); } }),
        inp,
        h('button', { class: 'icon-btn sm', title: 'Excluir', html: I('x', 14), onclick: () => App.removeMarker(mk.id) }),
      ));
    }
    root.append(section('Capítulos (marcadores)', 'flag', 'chapters',
      markers.length ? list : h('p', { class: 'hint', text: 'Aperte M (ou o botão "Marcador") para marcar o começo de cada parte do vídeo.' }),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn sm', html: I('plus', 15) + '<span>Marcador no cursor</span>', onclick: () => App.addMarker() }),
        h('button', { class: 'btn sm', html: I('copy', 15) + '<span>Copiar capítulos</span>', disabled: !markers.length, onclick: () => App.tools.copyChapters() }),
      ),
    ));

    // Trecho In/Out
    const rg = App.project.range;
    root.append(section('Trecho (In/Out)', 'crop', 'range',
      h('p', { class: 'hint', text: rg ? `Trecho marcado: ${UI.fmtTime(rg.in)} até ${UI.fmtTime(rg.out)} (${UI.fmtDuration(rg.out - rg.in)}).` : 'Use I e O para marcar o começo e o fim de um trecho. Dá para exportar só ele ou transformá-lo num Short.' }),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn sm', text: 'Início (I)', onclick: () => App.setRange('in') }),
        h('button', { class: 'btn sm', text: 'Fim (O)', onclick: () => App.setRange('out') }),
        h('button', { class: 'btn sm ghost', text: 'Limpar', disabled: !rg, onclick: () => App.setRange('clear') }),
      ),
      h('button', { class: 'btn sm', html: I('smartphone', 15) + '<span>Criar Short (9:16) deste trecho</span>', onclick: () => App.tools.makeShort() }),
    ));

    const keys = [
      ['Espaço', 'Reproduzir / pausar'], ['S', 'Dividir no cursor'], ['Delete', 'Excluir (Shift: fecha o espaço)'], ['Ctrl+Z / Ctrl+Y', 'Desfazer / refazer'],
      ['Ctrl+C / Ctrl+V', 'Copiar / colar'], ['Ctrl+D', 'Duplicar'], ['Ctrl+clique', 'Selecionar vários'], ['Alt+arrastar', 'Deslizar conteúdo / rolar emenda'],
      ['← →', 'Andar 1 quadro (Shift: 1s)'], ['Home / End', 'Início / fim'], ['M', 'Marcador / capítulo'], ['I / O', 'Início / fim do trecho'],
      ['+ / −', 'Zoom da linha do tempo'], ['Ctrl+roda', 'Zoom no ponto do mouse'], ['Ctrl+S', 'Salvar projeto'], ['Ctrl+E', 'Exportar vídeo'],
    ];
    const kl = h('div', { class: 'keys' });
    for (const [k, d] of keys) kl.append(h('div', {}, h('kbd', { text: k }), h('span', { text: d })));
    root.append(section('Atalhos do teclado', 'keyboard', 'keys', kl));
  }

  function renderClip(c) {
    const m = App.media(c.mediaId);
    const kindName = { video: 'Vídeo', image: 'Foto', audio: 'Áudio', text: c.text && c.text.caption ? 'Legenda' : 'Texto', color: 'Cor sólida' }[c.kind];
    const icon = { video: 'film', image: 'image', audio: 'music', text: c.text && c.text.caption ? 'captions' : 'type', color: 'palette' }[c.kind];
    const title = h('div', { class: 'insp-title kind-' + c.kind, html: `${I(icon, 18)}<div><b></b><small>${kindName}</small></div>` });
    title.querySelector('b').textContent = App.clipLabel(c);
    title.append(h('button', { class: 'icon-btn', title: 'Excluir clipe', html: I('trash', 16), onclick: () => App.deleteClip(c.id) }));
    root.append(title);

    // Tempo
    const maxD = App.maxDuration(c);
    const timing = h('div', { class: 'two-col' },
      field('Início', timeInput(c.start, (v) => {
        if (!App.isFree(c.trackId, v, c.duration, c.id)) return UI.toast('Já existe outro clipe nesse ponto da faixa.', 'warn');
        change(c, 'start', () => { c.start = v; App.magnetize(); }, true);
      })),
      field('Duração', timeInput(c.duration, (v) => {
        v = Math.max(0.1, Math.min(v, maxD));
        const next = App.project.clips.filter((x) => x.trackId === c.trackId && x.id !== c.id && x.start >= c.start + c.duration - 1e-3).reduce((mn, x) => Math.min(mn, x.start), Infinity);
        if (c.start + v > next + 1e-3 && !App.project.settings.magnetic) { v = next - c.start; UI.toast('A duração foi limitada pelo próximo clipe da faixa.', 'warn'); }
        change(c, 'duration', () => { c.duration = v; c.fadeIn = Math.min(c.fadeIn, v / 2); c.fadeOut = Math.min(c.fadeOut, v / 2); App.magnetize(); }, true);
        render();
      }, 0.1)),
    );
    root.append(section('Tempo', 'gauge', 'timing', timing, c.kind === 'video' || c.kind === 'audio' ? h('p', { class: 'hint', text: 'Dica: arraste as bordas do clipe para cortar. Alt+arrastar o meio desliza o conteúdo sem mudar a posição.' }) : null));

    if (c.kind === 'text') renderTextProps(c);
    if (c.kind === 'color') {
      root.append(section('Cor', 'palette', 'color', field('Cor de preenchimento', colorPicker(c.color, (v) => change(c, 'color', () => { c.color = v; })))));
    }
    if (c.kind === 'video' || c.kind === 'image') { renderTransform(c); renderMotion(c); renderPip(c); renderCrop(c); }
    if (c.kind === 'text' || c.kind === 'color') {
      root.append(section('Aparência', 'layers', 'look',
        animSlider(c, 'opacity', { label: 'Opacidade', min: 0, max: 100, step: 1, def: 1, ...pct }),
        c.kind === 'text' ? slider({ label: 'Rotação', clip: c, min: -180, max: 180, step: 1, unit: '°', def: 0, get: () => c.transform.rotation, set: (v) => { c.transform.rotation = v; } }) : null,
      ));
    }
    if (c.kind === 'video' || c.kind === 'image') { renderFilters(c); renderChroma(c); renderLut(c); }
    if (c.kind !== 'audio' && c.kind !== 'text') renderTransition(c);
    if (c.kind === 'video' || c.kind === 'audio') renderSpeed(c);
    if (c.kind === 'audio' || (c.kind === 'video' && m && m.hasAudio)) renderAudio(c, m);
    renderFades(c);
  }

  function renderTransform(c) {
    const t = c.transform;
    const fit = seg([
      { value: 'contain', label: 'Ajustar', title: 'Mostra a imagem inteira (pode sobrar faixas nas bordas)' },
      { value: 'cover', label: 'Preencher', title: 'Preenche a tela toda (pode cortar as bordas)' },
      { value: 'blur', label: 'Fundo desfocado', title: 'Mostra a imagem inteira com uma cópia desfocada preenchendo o fundo (ótimo para vídeo vertical em tela deitada)' },
    ], t.fit, (v) => change(c, 'fit', () => { t.fit = v; }));
    const flips = h('div', { class: 'btn-row' },
      h('button', { class: 'btn sm' + (t.flipH ? ' active' : ''), html: I('flipH', 15) + '<span>Espelhar</span>', onclick: () => { change(c, 'flipH', () => { t.flipH = !t.flipH; }); render(); } }),
      h('button', { class: 'btn sm' + (t.flipV ? ' active' : ''), html: I('flipV', 15) + '<span>Inverter</span>', onclick: () => { change(c, 'flipV', () => { t.flipV = !t.flipV; }); render(); } }),
      h('button', { class: 'btn sm', html: I('rotate', 15) + '<span>90°</span>', onclick: () => { change(c, 'rot90', () => { App.setAnimProp(c, 'rotation', ((App.getAnimProp(c, 'rotation') + 90 + 180) % 360) - 180); }); render(); } }),
    );
    const reset = h('button', { class: 'btn sm ghost', html: I('reset', 14) + '<span>Redefinir posição e tamanho</span>', onclick: () => {
      change(c, 'treset', () => { c.transform = Object.assign(G.defaultTransform(), { fit: t.fit, radius: t.radius, border: t.border, borderColor: t.borderColor }); for (const p of ['scale', 'x', 'y', 'rotation', 'opacity']) if (c.keyframes) delete c.keyframes[p]; });
      render();
    } });
    root.append(section('Posição e tamanho', 'maximize', 'transform',
      field('Encaixe na tela', fit),
      animSlider(c, 'scale', { label: 'Tamanho', min: 5, max: 400, step: 1, def: 1, ...pct }),
      animSlider(c, 'x', { label: 'Posição horizontal', min: -100, max: 100, step: 0.5, def: 0, decimals: 1, ...pct }),
      animSlider(c, 'y', { label: 'Posição vertical', min: -100, max: 100, step: 0.5, def: 0, decimals: 1, ...pct }),
      animSlider(c, 'rotation', { label: 'Rotação', min: -180, max: 180, step: 1, unit: '°', def: 0 }),
      animSlider(c, 'opacity', { label: 'Opacidade', min: 0, max: 100, step: 1, def: 1, ...pct }),
      flips, reset,
      h('p', { class: 'hint', text: 'O losango ◆ ao lado de cada item cria keyframes: marque um ponto, mova o cursor, mude o valor — o editor anima entre eles.' }),
    ));
  }

  function renderMotion(c) {
    const row = h('div', { class: 'chip-row' });
    for (const p of App.MOTION_PRESETS) {
      row.append(h('button', { class: 'chip', text: p.name, onclick: () => {
        change(c, 'motion', () => {
          const kf = p.apply(c);
          c.keyframes = c.keyframes || {};
          for (const k of ['scale', 'x', 'y', 'rotation']) delete c.keyframes[k];
          Object.assign(c.keyframes, kf);
        });
        render();
        App.timeline.render();
        UI.toast('Movimento "' + p.name + '" aplicado');
      } }));
    }
    const anyKf = G.hasAnyKf(c);
    root.append(section('Movimento e animação', 'zap', 'motion', row,
      anyKf ? h('button', { class: 'btn sm ghost', html: I('x', 14) + '<span>Remover todas as animações</span>', onclick: () => {
        change(c, 'nokf', () => { for (const p of G.KF_PROPS) if (G.hasKf(c, p)) App.clearKeyframes(c, p); });
        render();
        App.timeline.render();
      } }) : null,
      h('p', { class: 'hint', text: '"Aproximar devagar" é o efeito Ken Burns, ótimo para fotos.' }),
    ));
  }

  function renderPip(c) {
    const t = c.transform;
    const W = App.project.settings.width;
    const H = App.project.settings.height;
    const m = App.media(c.mediaId);
    const presets = [
      { name: '↘', title: 'Canto inferior direito', x: 1, y: 1 }, { name: '↙', title: 'Canto inferior esquerdo', x: -1, y: 1 },
      { name: '↗', title: 'Canto superior direito', x: 1, y: -1 }, { name: '↖', title: 'Canto superior esquerdo', x: -1, y: -1 },
    ];
    const row = h('div', { class: 'btn-row' });
    for (const p of presets) {
      row.append(h('button', { class: 'btn sm', title: p.title, text: p.name, onclick: () => {
        change(c, 'pip', () => {
          t.fit = 'contain';
          const s = 0.3;
          const b = G.baseSize(c, m, W, H);
          const w = b.w * s;
          const hh = b.h * s;
          const margin = Math.min(W, H) * 0.04;
          t.scale = s;
          t.x = (p.x * (W / 2 - w / 2 - margin)) / W;
          t.y = (p.y * (H / 2 - hh / 2 - margin)) / H;
          if (!t.radius) t.radius = 0.12;
          for (const k of ['scale', 'x', 'y']) if (c.keyframes) delete c.keyframes[k];
        });
        render();
      } }));
    }
    row.append(h('button', { class: 'btn sm', title: 'Tela cheia', text: 'Tela cheia', onclick: () => { change(c, 'pipfull', () => { Object.assign(t, { scale: 1, x: 0, y: 0, radius: 0, border: 0 }); }); render(); } }));
    root.append(section('Imagem sobre imagem (webcam no canto)', 'pip', 'pip',
      row,
      slider({ label: 'Arredondar cantos', clip: c, min: 0, max: 100, step: 1, def: 0, get: () => t.radius || 0, set: (v) => { t.radius = v; }, ...pct }),
      slider({ label: 'Borda', clip: c, min: 0, max: 10, step: 0.1, def: 0, decimals: 1, get: () => t.border || 0, set: (v) => { t.border = v; }, ...pct }),
      field('Cor da borda', colorPicker(t.borderColor || '#ffffff', (v) => change(c, 'bcolor', () => { t.borderColor = v; }))),
    ));
  }

  function renderCrop(c) {
    const cr = c.crop;
    const s = (label, k) => slider({ label, clip: c, min: 0, max: 45, step: 0.5, def: 0, decimals: 1, get: () => cr[k], set: (v) => { cr[k] = v; }, ...pct });
    root.append(section('Cortar bordas', 'crop', 'crop', s('Esquerda', 'l'), s('Direita', 'r'), s('Em cima', 't'), s('Embaixo', 'b'),
      h('button', { class: 'btn sm ghost', html: I('reset', 14) + '<span>Sem corte</span>', onclick: () => { change(c, 'nocrop', () => { c.crop = G.defaultCrop(); }); render(); } })));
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
      slider({ label: 'Contraste', clip: c, min: 0, max: 200, step: 1, def: 1, get: () => f.contrast, set: (v) => { f.contrast = v; }, ...pct }),
      slider({ label: 'Saturação', clip: c, min: 0, max: 300, step: 1, def: 1, get: () => f.saturation, set: (v) => { f.saturation = v; }, ...pct }),
      slider({ label: 'Sépia', clip: c, min: 0, max: 100, step: 1, def: 0, get: () => f.sepia, set: (v) => { f.sepia = v; }, ...pct }),
      slider({ label: 'Matiz (tom das cores)', clip: c, min: -180, max: 180, step: 1, unit: '°', def: 0, get: () => f.hue, set: (v) => { f.hue = v; } }),
      slider({ label: 'Desfoque', clip: c, min: 0, max: 40, step: 0.5, def: 0, decimals: 1, get: () => f.blur, set: (v) => { f.blur = v; } }),
    ));
  }

  function renderChroma(c) {
    const ch = c.chroma;
    root.append(section('Fundo verde (chroma key)', 'layers', 'chroma',
      toggle('Remover a cor do fundo', ch.enabled, (v) => { change(c, 'chroma', () => { ch.enabled = v; }); render(); }),
      ch.enabled ? h('div', { class: 'btn-row' },
        h('button', { class: 'btn sm', html: '<span class="dot" style="background:#00ff00"></span><span>Verde</span>', onclick: () => { change(c, 'chc', () => { ch.color = '#00ff00'; }); render(); } }),
        h('button', { class: 'btn sm', html: '<span class="dot" style="background:#0047bb"></span><span>Azul</span>', onclick: () => { change(c, 'chc', () => { ch.color = '#0047bb'; }); render(); } }),
        h('button', { class: 'btn sm', html: I('wand', 14) + '<span>Pegar da imagem</span>', title: 'Usa a cor do canto superior esquerdo do vídeo neste instante', onclick: () => pickKeyColor(c) }),
      ) : null,
      ch.enabled ? field('Cor a remover', colorPicker(ch.color, (v) => change(c, 'chc', () => { ch.color = v; }))) : null,
      ch.enabled ? slider({ label: 'Tolerância', clip: c, min: 1, max: 80, step: 1, def: 0.3, get: () => ch.similarity, set: (v) => { ch.similarity = v; }, ...pct }) : null,
      ch.enabled ? slider({ label: 'Suavidade da borda', clip: c, min: 0, max: 50, step: 1, def: 0.1, get: () => ch.blend, set: (v) => { ch.blend = v; }, ...pct }) : null,
    ));
  }

  function pickKeyColor(c) {
    const m = App.media(c.mediaId);
    const src = App.preview.source(c, m);
    if (!src) return UI.toast('Posicione o cursor sobre este clipe para pegar a cor.', 'warn');
    const cv = document.createElement('canvas');
    cv.width = 8; cv.height = 8;
    const sw = src.videoWidth || src.naturalWidth;
    const sh = src.videoHeight || src.naturalHeight;
    cv.getContext('2d').drawImage(src, sw * 0.02, sh * 0.02, sw * 0.06, sh * 0.06, 0, 0, 8, 8);
    const d = cv.getContext('2d').getImageData(0, 0, 8, 8).data;
    let r = 0; let g = 0; let b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    const px = d.length / 4;
    const hex = '#' + [r, g, b].map((v) => Math.round(v / px).toString(16).padStart(2, '0')).join('');
    change(c, 'chc', () => { c.chroma.color = hex; });
    render();
  }

  function renderLut(c) {
    const lut = c.lut;
    root.append(section('LUT de cor (.cube)', 'palette', 'lut',
      lut && lut.path ? h('p', { class: 'hint ok', text: 'Usando: ' + lut.name }) : h('p', { class: 'hint', text: 'LUTs são "receitas de cor" profissionais (arquivos .cube). Carregue uma para dar o visual de cinema ao clipe.' }),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn sm', html: I('folder', 15) + '<span>Carregar LUT…</span>', onclick: async () => {
          const p = await window.api.openFileDialog({ title: 'Escolher LUT', filters: [{ name: 'LUT 3D', extensions: ['cube'] }] });
          if (!p) return;
          try { G.parseCube(await window.api.readFile(p)); } catch (e) { return UI.toast(e.message, 'error', 5000); }
          change(c, 'lut', () => { c.lut = { path: p, name: p.split(/[\\/]/).pop() }; });
          render();
          App.timeline.render();
        } }),
        lut && lut.path ? h('button', { class: 'btn sm ghost', text: 'Remover', onclick: () => { change(c, 'lut', () => { c.lut = null; }); render(); App.timeline.render(); } }) : null,
      ),
    ));
  }

  function renderTransition(c) {
    const tr = c.transition || { type: 'none', duration: 0.6 };
    const prev = G.prevAdjacent(c, App.project.clips);
    root.append(section('Transição de entrada', 'blend', 'trans',
      field('Tipo', select(G.TRANSITIONS, tr.type, (v) => {
        change(c, 'trtype', () => { c.transition = v === 'none' ? null : { type: v, duration: Math.min(c.duration * 0.9, (c.transition && c.transition.duration) || 0.6) }; });
        render();
        App.timeline.render();
      })),
      tr.type !== 'none' ? slider({ label: 'Duração', clip: c, min: 0.1, max: Math.max(0.2, +(Math.min(3, c.duration * 0.9)).toFixed(1)), step: 0.1, unit: 's', def: 0.6, decimals: 1, get: () => tr.duration, set: (v) => { c.transition.duration = v; } }) : null,
      h('p', { class: 'hint', text: prev ? 'A transição acontece entre o clipe anterior ("' + App.clipLabel(prev) + '") e este.' : 'Sem clipe encostado antes: a transição revela o que estiver por baixo (ou o fundo).' }),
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
      animSlider(c, 'volume', { label: 'Volume', min: 0, max: 300, step: 1, def: 1, ...pct }),
      toggle('Sem som (mudo)', c.muted, (v) => change(c, 'mute', () => { c.muted = v; })),
    ];
    const lvl = G.voiceLevel(c) || 'off';
    const lvlDesc = h('p', { class: 'hint voice-desc', text: lvl === 'off' ? 'Desligado: o som fica como foi gravado.' : G.VOICE[lvl].desc + '.' });
    parts.push(h('div', { class: 'field' }, h('label', { text: 'Tratamento de voz' }),
      seg([{ value: 'off', label: 'Desligado' }, ...Object.entries(G.VOICE).map(([k, v]) => ({ value: k, label: v.name }))], lvl, (v) => {
        change(c, 'enhance', () => { c.enhance = v === 'off' ? false : v; });
        lvlDesc.textContent = v === 'off' ? 'Desligado: o som fica como foi gravado.' : G.VOICE[v].desc + '.';
        App.timeline.render();
      }), lvlDesc));
    const btns = h('div', { class: 'btn-col' });
    if (c.kind === 'video' && m && m.hasAudio && !c.muted) btns.append(h('button', { class: 'btn sm', html: I('unlink', 15) + '<span>Separar áudio do vídeo</span>', onclick: () => App.detachAudio(c.id) }));
    btns.append(h('button', { class: 'btn sm', html: I('wand', 15) + '<span>Cortar silêncios</span>', onclick: () => App.tools.silenceDialog([c]) }));
    btns.append(h('button', { class: 'btn sm', html: I('captions', 15) + '<span>Transcrever e legendar</span>', onclick: () => App.tools.transcribeClips([c]) }));
    parts.push(btns);
    parts.push(h('p', { class: 'hint', text: 'Na prévia você ouve o equalizador e o compressor. A remoção de ruído entra no vídeo exportado.' }));
    root.append(section('Áudio', 'volume', 'audio', ...parts));
  }

  function renderFades(c) {
    const maxF = Math.max(0.1, Math.min(5, c.duration / 2));
    const isAudio = c.kind === 'audio';
    root.append(section(isAudio ? 'Entrada e saída do som' : 'Surgir e sumir (fades)', 'blend', 'fades',
      slider({ label: isAudio ? 'Aumentar aos poucos (início)' : 'Surgir (fade de entrada)', clip: c, min: 0, max: +maxF.toFixed(1), step: 0.1, unit: 's', def: 0, decimals: 1, get: () => c.fadeIn, set: (v) => { c.fadeIn = v; } }),
      slider({ label: isAudio ? 'Diminuir aos poucos (fim)' : 'Sumir (fade de saída)', clip: c, min: 0, max: +maxF.toFixed(1), step: 0.1, unit: 's', def: 0, decimals: 1, get: () => c.fadeOut, set: (v) => { c.fadeOut = v; } }),
    ));
  }

  function renderTextProps(c) {
    const t = c.text;
    const style = t.style || 'plain';
    const ta = h('textarea', { class: 'text-area', rows: 3, placeholder: 'Digite seu texto' });
    ta.value = t.content;
    ta.addEventListener('input', () => {
      change(c, 'content', () => { t.content = ta.value; });
      const b = root.querySelector('.insp-title b');
      if (b) b.textContent = App.clipLabel(c);
      App.timeline.render();
    });
    const hintByStyle = {
      lower: 'Linha 1: nome. Linha 2: cargo/descrição.',
      subscribe: 'Linha 1: texto do botão. Linha 2: texto depois do clique.',
      endcard: 'Título da tela final. Os quadros pontilhados marcam onde colocar os elementos de tela final no YouTube Studio.',
    };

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

    root.append(section(t.caption ? 'Legenda' : 'Texto', 'type', 'text',
      ta,
      hintByStyle[style] ? h('p', { class: 'hint', text: hintByStyle[style] }) : null,
      field('Fonte', font),
      style === 'plain' ? styleRow : null,
      slider({ label: 'Tamanho', clip: c, min: 8, max: 400, step: 1, def: 90, get: () => t.size, set: (v) => { t.size = v; } }),
      field(style === 'subscribe' ? 'Cor do texto' : 'Cor do texto', colorPicker(t.color, (v) => change(c, 'tcolor', () => { t.color = v; }))),
      style === 'plain' ? slider({ label: 'Espaçamento entre linhas', clip: c, min: 80, max: 250, step: 5, def: 1.2, get: () => t.lineHeight, set: (v) => { t.lineHeight = v; }, ...pct }) : null,
      style === 'lower' ? field('Cor de destaque (barra)', colorPicker(t.strokeColor, (v) => change(c, 'scolor', () => { t.strokeColor = v; }))) : null,
      style === 'lower' || style === 'subscribe' ? field(style === 'subscribe' ? 'Cor do botão' : 'Cor do fundo', colorPicker(t.bgColor, (v) => change(c, 'bgcolor', () => { t.bgColor = v; }))) : null,
    ));

    if (R().wordsValid(t)) {
      const modes = [{ id: 'karaoke', name: 'Destacar a palavra falada' }, { id: 'word', name: 'Uma palavra por vez' }, { id: 'reveal', name: 'Revelar conforme fala' }, { id: 'plain', name: 'Frase inteira (simples)' }];
      root.append(section('Estilo da legenda', 'captions', 'capstyle',
        field('Como mostrar', select(modes, t.captionMode || 'karaoke', (v) => { change(c, 'cmode', () => { t.captionMode = v; }); render(); })),
        (t.captionMode || 'karaoke') === 'karaoke' ? field('Cor da palavra falada', colorPicker(t.hlColor || '#ffd400', (v) => change(c, 'hl', () => { t.hlColor = v; }))) : null,
        (t.captionMode || 'karaoke') === 'karaoke' ? toggle('Caixa colorida atrás da palavra', t.hlBox, (v) => { change(c, 'hlbox', () => { t.hlBox = v; }); render(); }) : null,
        t.hlBox && (t.captionMode || 'karaoke') === 'karaoke' ? field('Cor da caixa', colorPicker(t.hlBoxColor || '#7c5cff', (v) => change(c, 'hlbc', () => { t.hlBoxColor = v; }))) : null,
        h('button', { class: 'btn sm', html: I('captions', 15) + '<span>Aplicar este estilo em todas as legendas</span>', onclick: () => {
          const keys = ['font', 'size', 'color', 'bold', 'italic', 'stroke', 'strokeColor', 'bg', 'bgColor', 'bgOpacity', 'shadow', 'shadowColor', 'shadowBlur', 'captionMode', 'hlColor', 'hlBox', 'hlBoxColor', 'x', 'y', 'anim'];
          change(c, 'capall', () => { for (const o of App.project.clips) if (o !== c && o.kind === 'text' && o.text.caption) for (const k of keys) o.text[k] = JSON.parse(JSON.stringify(t[k] === undefined ? null : t[k])); });
          UI.toast('Estilo aplicado em todas as legendas');
        } }),
      ));
    }

    root.append(section('Posição do texto', 'maximize', 'tpos',
      field('Posição rápida', posPresets),
      slider({ label: 'Horizontal', clip: c, min: 0, max: 100, step: 0.5, def: 0.5, decimals: 1, get: () => t.x, set: (v) => { t.x = v; }, ...pct }),
      slider({ label: 'Vertical', clip: c, min: 0, max: 100, step: 0.5, def: 0.5, decimals: 1, get: () => t.y, set: (v) => { t.y = v; }, ...pct }),
      h('p', { class: 'hint', text: 'Ou arraste o texto direto na prévia.' }),
    ));

    if (style === 'plain') {
      const an = t.anim || {};
      const setAnim = (k, v) => { change(c, 'anim' + k, () => { t.anim = Object.assign({}, t.anim || {}, { [k]: v }); }); render(); };
      root.append(section('Animação do texto', 'zap', 'tanim',
        field('Ao entrar', select(G.TEXT_ANIMS_IN, an.in || 'none', (v) => setAnim('in', v))),
        an.in && an.in !== 'none' ? slider({ label: 'Duração da entrada', clip: c, min: 0.1, max: 3, step: 0.1, unit: 's', def: 0.5, decimals: 1, get: () => an.inDur || 0.5, set: (v) => { t.anim.inDur = v; } }) : null,
        field('Ao sair', select(G.TEXT_ANIMS_OUT, an.out || 'none', (v) => setAnim('out', v))),
        an.out && an.out !== 'none' ? slider({ label: 'Duração da saída', clip: c, min: 0.1, max: 3, step: 0.1, unit: 's', def: 0.4, decimals: 1, get: () => an.outDur || 0.4, set: (v) => { t.anim.outDur = v; } }) : null,
      ));
      root.append(section('Contorno, fundo e sombra', 'palette', 'tstyle',
        slider({ label: 'Contorno', clip: c, min: 0, max: 30, step: 0.5, def: 0, decimals: 1, get: () => t.stroke, set: (v) => { t.stroke = v; } }),
        field('Cor do contorno', colorPicker(t.strokeColor, (v) => change(c, 'scolor', () => { t.strokeColor = v; }))),
        toggle('Caixa de fundo', t.bg, (v) => { change(c, 'bg', () => { t.bg = v; }); render(); }),
        t.bg ? field('Cor do fundo', colorPicker(t.bgColor, (v) => change(c, 'bgcolor', () => { t.bgColor = v; }))) : null,
        t.bg ? slider({ label: 'Opacidade do fundo', clip: c, min: 0, max: 100, step: 1, def: 0.6, get: () => t.bgOpacity, set: (v) => { t.bgOpacity = v; }, ...pct }) : null,
        toggle('Sombra / brilho', t.shadow, (v) => { change(c, 'shadow', () => { t.shadow = v; }); render(); }),
        t.shadow ? field('Cor da sombra', colorPicker(t.shadowColor, (v) => change(c, 'shcolor', () => { t.shadowColor = v; }))) : null,
        t.shadow ? slider({ label: 'Suavidade da sombra', clip: c, min: 0, max: 80, step: 1, def: 10, get: () => t.shadowBlur, set: (v) => { t.shadowBlur = v; } }) : null,
      ));
    }
  }

  const R = () => App.render;
})();
