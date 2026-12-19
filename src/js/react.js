'use strict';
// Modo React: o vídeo que você assiste + a sua webcam, já montados em layouts prontos.
(function () {
  const G = window.Geometry;
  const h = (...a) => UI.h(...a);
  const R = (App.react = {});

  // Retângulos em frações do quadro (x, y, largura, altura). "front" = quem fica por cima.
  R.LAYOUTS = [
    {
      id: 'classic', name: 'Clássico', desc: 'Você em tela cheia e o vídeo grande à esquerda', aspect: '16:9',
      cam: { x: 0, y: 0, w: 1, h: 1 },
      content: { x: 0, y: 0.18, w: 0.567, h: 0.567 },
      front: 'content', contentStyle: { border: 0, radius: 0 },
    },
    {
      id: 'classicR', name: 'Clássico invertido', desc: 'Você em tela cheia e o vídeo à direita', aspect: '16:9',
      cam: { x: 0, y: 0, w: 1, h: 1 },
      content: { x: 0.433, y: 0.18, w: 0.567, h: 0.567 },
      front: 'content',
    },
    {
      id: 'pip', name: 'Vídeo + você no canto', desc: 'O vídeo ocupa a tela e você aparece no canto', aspect: '16:9',
      content: { x: 0, y: 0, w: 1, h: 1 },
      cam: { x: 0.71, y: 0.62, w: 0.26, h: 0.3 },
      front: 'cam', camStyle: { radius: 0.18, border: 0.025, borderColor: '#ffffff' },
    },
    {
      id: 'bubble', name: 'Vídeo + bolinha', desc: 'Você numa bolinha redonda no canto', aspect: '16:9',
      content: { x: 0, y: 0, w: 1, h: 1 },
      cam: { x: 0.78, y: 0.6, w: 0.1969, h: 0.35 },
      front: 'cam', camStyle: { radius: 1, border: 0.04, borderColor: '#ffffff' },
    },
    {
      id: 'side', name: 'Lado a lado', desc: 'Metade vídeo, metade você', aspect: '16:9',
      content: { x: 0, y: 0, w: 0.5, h: 1 },
      cam: { x: 0.5, y: 0, w: 0.5, h: 1 },
      front: 'cam',
    },
    {
      id: 'short', name: 'Short / Reels / TikTok', desc: 'Vertical: vídeo em cima, você embaixo', aspect: '9:16',
      content: { x: 0, y: 0, w: 1, h: 0.42 },
      cam: { x: 0, y: 0.42, w: 1, h: 0.58 },
      front: 'content',
    },
  ];
  const ASPECTS = { '16:9': { width: 1920, height: 1080 }, '9:16': { width: 1080, height: 1920 } };
  // Layouts do usuário (salvos neste computador)
  R.custom = () => { try { return JSON.parse(localStorage.getItem('react-custom') || '[]'); } catch (e) { return []; } };
  const saveCustom = (list) => localStorage.setItem('react-custom', JSON.stringify(list));
  R.all = () => [...R.custom(), ...R.LAYOUTS];
  R.layout = (id) => R.all().find((l) => l.id === id) || R.LAYOUTS[0];

  // Desenho do layout (para os cartões).
  R.diagram = (l, size = 92) => {
    const vertical = l.aspect === '9:16';
    const W = vertical ? size * 0.5625 : size;
    const H = vertical ? size : size * 0.5625;
    const rect = (r, cls, round) => {
      const rx = round ? Math.min(r.w * W, r.h * H) * (round >= 1 ? 0.5 : round / 2) : 0;
      const body = `<rect class="${cls}" x="${(r.x * W).toFixed(1)}" y="${(r.y * H).toFixed(1)}" width="${(r.w * W).toFixed(1)}" height="${(r.h * H).toFixed(1)}" rx="${rx.toFixed(1)}"/>`;
      const icon = cls === 'rd-cam'
        ? `<circle class="rd-face" cx="${((r.x + r.w / 2) * W).toFixed(1)}" cy="${((r.y + r.h * 0.42) * H).toFixed(1)}" r="${(Math.min(r.w * W, r.h * H) * 0.16).toFixed(1)}"/>`
        : `<path class="rd-play" d="M${((r.x + r.w / 2) * W - 3).toFixed(1)} ${((r.y + r.h / 2) * H - 4).toFixed(1)}l7 4l-7 4z"/>`;
      return body + icon;
    };
    const order = l.front === 'cam' ? [['content', 'rd-content'], ['cam', 'rd-cam']] : [['cam', 'rd-cam'], ['content', 'rd-content']];
    const parts = order.map(([k, cls]) => rect(l[k], cls, k === 'cam' ? (l.camStyle || {}).radius : 0)).join('');
    return `<svg class="react-diagram" width="${W.toFixed(0)}" height="${H.toFixed(0)}" viewBox="0 0 ${W.toFixed(1)} ${H.toFixed(1)}"><rect class="rd-bg" width="100%" height="100%"/>${parts}</svg>`;
  };

  // Recorta a mídia para preencher o retângulo e posiciona o clipe nele.
  function place(clip, rect, style) {
    const m = App.media(clip.mediaId);
    if (!m) return;
    const W = App.project.settings.width;
    const H = App.project.settings.height;
    const rw = rect.w * W;
    const rh = rect.h * H;
    const target = rw / rh;
    const a = (m.width || W) / (m.height || H);
    const crop = { l: 0, r: 0, t: 0, b: 0 };
    if (a > target + 1e-3) { const c = (1 - target / a) / 2; crop.l = c; crop.r = c; } else if (a < target - 1e-3) { const c = (1 - a / target) / 2; crop.t = c; crop.b = c; }
    clip.crop = crop;
    clip.transform = Object.assign(clip.transform || G.defaultTransform(), { fit: 'contain', rotation: 0, radius: 0, border: 0, borderColor: '#ffffff' }, style || {});
    const b = G.baseSize(clip, m, W, H);
    clip.transform.scale = G.num(rw / b.w);
    clip.transform.x = G.num(rect.x + rect.w / 2 - 0.5);
    clip.transform.y = G.num(rect.y + rect.h / 2 - 0.5);
    if (clip.keyframes) for (const k of ['x', 'y', 'scale']) delete clip.keyframes[k];
  }

  // Pares de React no projeto: { content, cam }
  R.pairs = () => {
    const by = {};
    for (const c of App.project.clips) if (c.react && c.react.pair) (by[c.react.pair] = by[c.react.pair] || {})[c.react.role] = c;
    return Object.values(by).filter((p) => p.content && p.cam);
  };

  function setAspect(l) {
    const s = App.project.settings;
    if (s.aspect === l.aspect) return;
    Object.assign(s, { aspect: l.aspect }, ASPECTS[l.aspect]);
    aspectChanged = true;
  }
  let aspectChanged = false;

  // Põe a faixa de "front" acima da outra.
  function order(pair, l) {
    const tracks = App.project.tracks;
    const front = l.front === 'cam' ? pair.cam : pair.content;
    const back = l.front === 'cam' ? pair.content : pair.cam;
    const fi = tracks.findIndex((t) => t.id === front.trackId);
    const bi = tracks.findIndex((t) => t.id === back.trackId);
    if (fi < 0 || bi < 0 || fi < bi) return;
    const [ft] = tracks.splice(fi, 1);
    tracks.splice(bi, 0, ft);
  }

  R.apply = (id, pairs) => {
    const l = R.layout(id);
    pairs = pairs || R.pairs();
    if (!pairs.length) return false;
    App.checkpoint();
    setAspect(l);
    for (const p of pairs) {
      place(p.content, l.content, l.contentStyle);
      place(p.cam, l.cam, l.camStyle);
      p.content.react.layout = l.id;
      p.cam.react.layout = l.id;
      order(p, l);
    }
    // legendas do Short ficam entre o vídeo e a câmera
    if (l.aspect === '9:16') for (const c of App.project.clips) if (c.kind === 'text' && c.text && c.text.caption) c.text.y = 0.42;
    localStorage.setItem('react-layout', l.id);
    if (aspectChanged) { aspectChanged = false; App.emit('project-settings'); }
    App.emit('change', { structural: true });
    App.emit('select');
    return true;
  };

  // Monta o React a partir de dois arquivos (ou de duas mídias já importadas).
  R.build = async ({ contentPath, camPath, layout, start, contentVolume = 0.7, offset = 0 }) => {
    const [mc] = await App.importFiles([contentPath], null, { quiet: true });
    const [mk] = await App.importFiles([camPath], null, { quiet: true });
    if (!mc || !mk) throw new Error('Não consegui abrir os vídeos.');
    App.checkpoint();
    const l = R.layout(layout);
    setAspect(l);
    const at = Math.max(0, start === undefined ? App.time : start);
    const camTrack = App.addTrack('video');
    camTrack.name = 'React · Você';
    const contentTrack = App.addTrack('video');
    contentTrack.name = 'React · Vídeo';
    const pair = App.uid();
    const cam = App.addMediaClip(mk, { start: at, trackId: camTrack.id });
    const content = App.addMediaClip(mc, { start: at + Math.max(0, offset), trackId: contentTrack.id });
    if (offset < 0) cam.start = at - offset;
    content.volume = contentVolume;
    cam.react = { pair, role: 'cam' };
    content.react = { pair, role: 'content' };
    R.apply(l.id, [{ content, cam }]);
    App.selectedId = cam.id;
    App.emit('change', { structural: true });
    App.emit('select');
    return { content, cam };
  };

  // ---------- Janela "Montar React" ----------
  function layoutPicker(current, onPick) {
    const grid = h('div', { class: 'react-grid' });
    for (const l of R.all()) {
      const b = h('button', { class: 'react-card' + (l.id === current ? ' active' : '') + (l.custom ? ' custom' : ''), html: `${R.diagram(l)}<b></b><small></small>` });
      b.querySelector('b').textContent = l.name;
      b.querySelector('small').textContent = l.desc;
      if (l.custom) {
        const del = h('span', { class: 'react-del', title: 'Apagar este layout', html: UI.icon('trash', 13) });
        del.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (!(await UI.confirm('Apagar layout?', `O layout "${l.name}" vai ser apagado. Os vídeos que já usam ele não mudam.`, 'Apagar', true))) return;
          saveCustom(R.custom().filter((x) => x.id !== l.id));
          b.remove();
        });
        b.append(del);
      }
      b.addEventListener('click', () => { grid.querySelectorAll('.react-card').forEach((x) => x.classList.toggle('active', x === b)); onPick(l.id); });
      grid.append(b);
    }
    return grid;
  }
  R.layoutPicker = layoutPicker;

  function fileField(label, hint) {
    const st = { path: null };
    const name = h('span', { class: 'react-file-name', text: 'Nenhum arquivo escolhido' });
    const pick = async (p) => { st.path = p; name.textContent = p.split(/[\\/]/).pop(); name.classList.add('ok'); };
    const sel = h('select', { class: 'select' });
    sel.append(h('option', { value: '', text: 'Escolher da biblioteca…' }));
    for (const m of App.project.media) if (m.type === 'video') sel.append(h('option', { value: m.path, text: m.name }));
    sel.addEventListener('change', () => { if (sel.value) pick(sel.value); });
    const btn = h('button', { class: 'btn sm', html: UI.icon('folder', 14) + '<span>Escolher arquivo</span>' });
    btn.addEventListener('click', async () => {
      const p = await window.api.openFileDialog({ title: label, filters: [{ name: 'Vídeos', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'wmv', 'flv', 'ts'] }] });
      if (p) { pick(p); sel.value = ''; }
    });
    const el = h('div', { class: 'field' }, h('label', { text: label }), h('div', { class: 'react-file' }, btn, App.project.media.some((m) => m.type === 'video') ? sel : null, name), hint ? h('p', { class: 'hint', text: hint }) : null);
    return { el, st };
  }

  R.dialog = async () => {
    let layout = localStorage.getItem('react-layout') || 'classic';
    const content = fileField('Vídeo que você está assistindo', 'O vídeo do YouTube, trailer, clipe etc. (baixado ou gravado da tela).');
    const cam = fileField('Sua gravação (webcam)', 'Você reagindo. Comece os dois vídeos juntos, ou ajuste o atraso abaixo.');
    const vol = h('input', { type: 'range', min: '0', max: '100', value: '70' });
    const volLbl = h('span', { class: 'react-val', text: '70%' });
    vol.addEventListener('input', () => { volLbl.textContent = vol.value + '%'; });
    const off = h('input', { type: 'number', class: 'num wide', step: '0.1', value: '0' });
    const ok = await UI.modal({
      title: 'Montar React',
      body: h('div', { class: 'form-col' },
        h('p', { class: 'hint', text: 'Ainda não gravou? Use "Gravar" › "React" para gravar a tela e a webcam juntas, já montado.' }),
        h('div', { class: 'field' }, h('label', { text: 'Layout' }), layoutPicker(layout, (id) => { layout = id; })),
        content.el, cam.el,
        h('div', { class: 'two-col' },
          h('div', { class: 'field' }, h('label', { text: 'Volume do vídeo assistido' }), h('div', { class: 'react-range' }, vol, volLbl)),
          h('div', { class: 'field' }, h('label', { text: 'Atraso do vídeo assistido (s)' }), h('span', { class: 'num-wrap' }, off), h('p', { class: 'hint', text: 'Use se o vídeo começou depois da sua gravação.' }))),
      ),
      width: 760,
      buttons: [{ label: 'Cancelar', value: false }, { label: 'Montar React', value: true, primary: true }],
    });
    if (!ok) return;
    if (!content.st.path || !cam.st.path) return UI.toast('Escolha os dois vídeos para montar o React.', 'warn', 4000);
    try {
      await R.build({ contentPath: content.st.path, camPath: cam.st.path, layout, contentVolume: +vol.value / 100, offset: +off.value || 0 });
      UI.toast('React montado! Troque o layout quando quiser em Modelos › React.');
    } catch (e) {
      UI.toast(e.message || String(e), 'error', 5000);
    }
  };

  // Layout atual de um par (lido da posição e do tamanho dos clipes na tela).
  R.current = (pair) => {
    const W = App.project.settings.width;
    const H = App.project.settings.height;
    const rectOf = (c) => {
      const m = App.media(c.mediaId);
      const local = G.clamp(App.time - c.start, 0, c.duration);
      const L = G.layout(c, m, W, H, local);
      const r = (v) => G.num(v);
      return { x: r((L.cx - L.w / 2) / W), y: r((L.cy - L.h / 2) / H), w: r(L.w / W), h: r(L.h / H) };
    };
    const style = (c) => ({ radius: c.transform.radius || 0, border: c.transform.border || 0, borderColor: c.transform.borderColor || '#ffffff' });
    const ti = (c) => App.project.tracks.findIndex((t) => t.id === c.trackId);
    return {
      aspect: App.project.settings.height > App.project.settings.width ? '9:16' : '16:9',
      cam: rectOf(pair.cam), content: rectOf(pair.content),
      front: ti(pair.cam) < ti(pair.content) ? 'cam' : 'content',
      camStyle: style(pair.cam), contentStyle: style(pair.content),
    };
  };

  // Salva o jeito atual (depois de arrastar e redimensionar) como "meu layout".
  R.saveCurrent = async () => {
    const pair = R.pairs()[0];
    if (!pair) return UI.toast('Monte ou grave um React primeiro.', 'warn');
    const n = R.custom().length + 1;
    const input = h('input', { class: 'num wide', value: 'Meu layout ' + n, maxlength: '40' });
    const ok = await UI.modal({
      title: 'Salvar meu layout',
      body: h('div', { class: 'form-col' }, h('div', { class: 'field' }, h('label', { text: 'Nome do layout' }), h('span', { class: 'num-wrap', style: 'width:100%' }, input)),
        h('p', { class: 'hint', text: 'Fica salvo neste computador. Aparece na lista de layouts e na hora de gravar um React.' })),
      onMount: () => { input.focus(); input.select(); },
      buttons: [{ label: 'Cancelar', value: false }, { label: 'Salvar', value: true, primary: true }],
    });
    if (!ok) return;
    const l = Object.assign(R.current(pair), { id: 'u' + Date.now().toString(36), name: input.value.trim() || 'Meu layout ' + n, desc: 'Seu layout', custom: true });
    saveCustom([l, ...R.custom()]);
    pair.cam.react.layout = l.id;
    pair.content.react.layout = l.id;
    localStorage.setItem('react-layout', l.id);
    App.library.render();
    UI.toast('Layout salvo: ' + l.name);
  };

  // Quem fica por cima: a câmera ou o vídeo.
  R.bringFront = (who) => {
    const pairs = R.pairs();
    if (!pairs.length) return;
    App.checkpoint();
    for (const p of pairs) order(p, { front: who });
    App.emit('change', { structural: true });
  };

  // Painel de modelos: seção React.
  R.renderPanel = (body) => {
    const pairs = R.pairs();
    const cur = pairs.length ? pairs[0].cam.react.layout : localStorage.getItem('react-layout') || 'classic';
    const sec = h('div', { class: 'react-panel' });
    sec.append(h('div', { class: 'panel-sub', html: `${UI.icon('webcam', 15)}<b>React</b>` }));
    sec.append(h('p', { class: 'panel-hint', text: pairs.length ? 'Clique num layout para trocar o do seu React.' : 'Grave ou monte um React (vídeo + webcam) e escolha o layout.' }));
    const grid = layoutPicker(pairs.length ? cur : null, (id) => {
      if (R.pairs().length) { R.apply(id); UI.toast('Layout trocado: ' + R.layout(id).name); } else { localStorage.setItem('react-layout', id); R.dialog(); }
    });
    if (pairs.length) {
      const p = pairs[0];
      const ti = (c) => App.project.tracks.findIndex((t) => t.id === c.trackId);
      const camFront = ti(p.cam) < ti(p.content);
      const seg = h('div', { class: 'seg react-seg' });
      for (const [who, label] of [['cam', 'Câmera na frente'], ['content', 'Vídeo na frente']]) {
        const bt = h('button', { class: (who === 'cam') === camFront ? 'active' : '', text: label });
        bt.addEventListener('click', () => R.bringFront(who));
        seg.append(bt);
      }
      sec.append(h('div', { class: 'react-edit' },
        h('div', { class: 'panel-sub', text: 'Ajustar do seu jeito' }),
        h('p', { class: 'panel-hint', text: 'Na prévia, clique na câmera ou no vídeo: arraste para mover e puxe um canto para aumentar ou diminuir. A rodinha do mouse também muda o tamanho.' }),
        h('div', { class: 'react-actions' },
          h('button', { class: 'btn sm', html: UI.icon('webcam', 14) + '<span>Selecionar câmera</span>', onclick: () => App.select(p.cam.id) }),
          h('button', { class: 'btn sm', html: UI.icon('film', 14) + '<span>Selecionar vídeo</span>', onclick: () => App.select(p.content.id) })),
        seg,
        h('button', { class: 'btn sm react-save', html: UI.icon('save', 14) + '<span>Salvar como meu layout</span>', onclick: () => R.saveCurrent() })));
    }
    sec.append(h('div', { class: 'panel-sub', text: pairs.length ? 'Layouts prontos e os seus' : 'Layouts' }), grid);
    sec.append(h('div', { class: 'react-actions' },
      h('button', { class: 'btn btn-primary sm', html: UI.icon('record', 14) + '<span>Gravar React</span>', onclick: () => App.tools.recordDialog('react') }),
      h('button', { class: 'btn sm', html: UI.icon('film', 14) + '<span>Montar com vídeos prontos</span>', onclick: () => R.dialog() })));
    body.append(sec);
  };
})();
