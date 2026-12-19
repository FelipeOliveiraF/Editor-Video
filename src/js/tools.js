'use strict';
// Ferramentas para YouTube: cortar silêncios, transcrever, legendas, edição pelo texto,
// capítulos, Shorts, thumbnail e gravação de tela/webcam/narração.
(function () {
  const G = window.Geometry;
  const h = UI.h;
  const I = UI.icon;
  const T = (App.tools = {});
  const RATE = 30; // análise de volume: 30 pedaços por segundo

  const hasSound = (c) => {
    const m = App.media(c.mediaId);
    return m && (c.kind === 'audio' || (c.kind === 'video' && m.hasAudio));
  };
  // Clipes com fala (não música, não mudos)
  const speechClips = () => App.project.clips.filter((c) => {
    const tr = App.track(c.trackId);
    return hasSound(c) && !c.muted && tr && !tr.muted && tr.role !== 'music';
  });

  // Clipes "irmãos": mesmo arquivo e mesmo alinhamento (ex.: vídeo + áudio separado dele)
  function linkedClips(list) {
    const out = new Set(list.map((c) => c.id));
    for (const c of list) {
      const off = c.start - (c.in || 0) / (c.speed || 1);
      for (const o of App.project.clips) {
        if (o.mediaId !== c.mediaId || out.has(o.id)) continue;
        const oo = o.start - (o.in || 0) / (o.speed || 1);
        if (Math.abs(oo - off) < 0.05 && Math.abs((o.speed || 1) - (c.speed || 1)) < 1e-6) out.add(o.id);
      }
    }
    return out;
  }

  // Garante a análise de volume das mídias com som.
  T.ensureLevels = async () => {
    const list = App.project.media.filter((m) => m.hasAudio && !App.mc(m).levels && !App.mc(m).missing);
    for (const m of list) {
      try { App.mc(m).levels = await window.api.levels(m.path); } catch (e) { /* ignora */ }
    }
  };

  async function levelsOf(m) {
    const mc = App.mc(m);
    if (!mc.levels) mc.levels = await window.api.levels(m.path);
    return mc.levels;
  }

  // ---------- Cortar silêncios (algoritmo do auto-editor) ----------
  // 1) cada pedaço de 1/30 s é "som" se o pico ≥ limite; 2) silêncios curtos demais viram som;
  // 3) sons curtos demais viram silêncio; 4) margem de segurança antes/depois de cada fala.
  function activeMask(levels, i0, i1, thr, minSil, minClip, margin) {
    const n = Math.max(0, i1 - i0);
    const a = new Uint8Array(n);
    for (let i = 0; i < n; i++) a[i] = (levels[i0 + i] || 0) >= thr ? 1 : 0;
    const fix = (val, minLen) => {
      let i = 0;
      while (i < n) {
        if (a[i] === val) {
          let j = i;
          while (j < n && a[j] === val) j++;
          if (j - i < minLen && i > 0 && j < n) for (let k = i; k < j; k++) a[k] = 1 - val;
          i = j;
        } else i++;
      }
    };
    fix(0, Math.round(minSil * RATE));
    fix(1, Math.round(minClip * RATE));
    const m = Math.round(margin * RATE);
    if (m > 0) {
      const b = a.slice();
      for (let i = 0; i < n; i++) if (b[i]) for (let k = Math.max(0, i - m); k <= Math.min(n - 1, i + m); k++) a[k] = 1;
    }
    return a;
  }

  async function silenceRanges(targets, opt) {
    const total = App.duration();
    const N = Math.ceil(total * RATE) + 1;
    const cover = new Uint8Array(N); // algum clipe alvo cobre este instante
    const speech = new Uint8Array(N); // algum clipe alvo tem som aqui
    for (const c of targets) {
      const m = App.media(c.mediaId);
      const lv = await levelsOf(m);
      const sp = c.speed || 1;
      const i0 = Math.floor((c.in || 0) * RATE);
      const i1 = Math.ceil(((c.in || 0) + c.duration * sp) * RATE);
      const act = activeMask(lv, i0, i1, opt.threshold * (1 / Math.max(0.05, c.volume === undefined ? 1 : c.volume)), opt.minSilence, 0.1, opt.margin);
      const t0 = Math.round(c.start * RATE);
      const tn = Math.round(c.duration * RATE);
      for (let k = 0; k < tn; k++) {
        const mi = Math.min(act.length - 1, Math.floor(k * sp));
        const ti = t0 + k;
        if (ti >= N) break;
        cover[ti] = 1;
        if (act[mi]) speech[ti] = 1;
      }
    }
    const ranges = [];
    let i = 0;
    while (i < N) {
      if (cover[i] && !speech[i]) {
        let j = i;
        while (j < N && cover[j] && !speech[j]) j++;
        ranges.push([i / RATE, j / RATE]);
        i = j;
      } else i++;
    }
    return ranges.filter((r) => r[1] - r[0] >= opt.minSilence - 1e-6);
  }

  const SIL_PRESETS = {
    leve: { name: 'Leve', threshold: 0.03, margin: 0.3, minSilence: 0.8 },
    normal: { name: 'Normal', threshold: 0.04, margin: 0.2, minSilence: 0.5 },
    forte: { name: 'Forte (ritmo YouTube)', threshold: 0.05, margin: 0.12, minSilence: 0.3 },
  };

  T.silenceDialog = async (clips) => {
    let targets = (clips && clips.length ? clips : App.selectedClips()).filter(hasSound);
    if (!targets.length) targets = speechClips();
    if (!targets.length) return UI.toast('Não há clipes com som para analisar.', 'warn');
    let opt = Object.assign({}, SIL_PRESETS.normal);
    const info = h('div', { class: 'sil-info', text: 'Analisando o áudio…' });
    const thrIn = h('input', { type: 'range', min: '1', max: '20', step: '0.5', value: String(opt.threshold * 100) });
    const thrVal = h('b', { text: (opt.threshold * 100).toFixed(1) + '%' });
    const marIn = h('input', { type: 'range', min: '0', max: '0.6', step: '0.02', value: String(opt.margin) });
    const marVal = h('b', { text: opt.margin.toFixed(2) + 's' });
    const minIn = h('input', { type: 'range', min: '0.2', max: '2', step: '0.05', value: String(opt.minSilence) });
    const minVal = h('b', { text: opt.minSilence.toFixed(2) + 's' });
    const presetRow = h('div', { class: 'seg' });
    let ranges = [];
    const recompute = async () => {
      thrVal.textContent = (opt.threshold * 100).toFixed(1) + '%';
      marVal.textContent = opt.margin.toFixed(2) + 's';
      minVal.textContent = opt.minSilence.toFixed(2) + 's';
      try {
        ranges = await silenceRanges(targets, opt);
        const cut = ranges.reduce((s, r) => s + r[1] - r[0], 0);
        info.innerHTML = '';
        info.append(h('div', { class: 'big', text: ranges.length ? `${ranges.length} silêncio(s) — ${UI.fmtDuration(cut)} a menos` : 'Nenhum silêncio encontrado com essas opções.' }),
          h('small', { text: `O vídeo vai de ${UI.fmtTime(App.duration(), false)} para ${UI.fmtTime(App.duration() - cut, false)}.` }));
      } catch (e) {
        info.textContent = 'Não foi possível analisar: ' + e.message;
      }
    };
    for (const [k, p] of Object.entries(SIL_PRESETS)) {
      const b = h('button', { class: k === 'normal' ? 'active' : '', text: p.name });
      b.addEventListener('click', () => {
        presetRow.querySelectorAll('button').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        opt = Object.assign({}, p);
        thrIn.value = opt.threshold * 100; marIn.value = opt.margin; minIn.value = opt.minSilence;
        recompute();
      });
      presetRow.append(b);
    }
    let tmr = null;
    const later = () => { clearTimeout(tmr); tmr = setTimeout(recompute, 150); };
    thrIn.addEventListener('input', () => { opt.threshold = +thrIn.value / 100; later(); });
    marIn.addEventListener('input', () => { opt.margin = +marIn.value; later(); });
    minIn.addEventListener('input', () => { opt.minSilence = +minIn.value; later(); });
    const body = h('div', { class: 'form-col' },
      h('p', { class: 'hint', text: `Analisa ${targets.length} clipe(s) e remove as pausas, fechando os espaços. Músicas de fundo não são cortadas (só encurtam).` }),
      h('div', { class: 'field' }, h('label', { text: 'Intensidade' }), presetRow),
      h('div', { class: 'field' }, h('label', {}, 'Volume mínimo considerado fala ', thrVal), thrIn),
      h('div', { class: 'field' }, h('label', {}, 'Margem antes/depois da fala ', marVal), marIn),
      h('div', { class: 'field' }, h('label', {}, 'Só cortar pausas maiores que ', minVal), minIn),
      info,
    );
    const go = UI.modal({ title: 'Cortar silêncios', body, width: 520, buttons: [{ label: 'Cancelar', value: false }, { label: 'Cortar', value: true, primary: true }] });
    recompute();
    if (!(await go)) return;
    if (!ranges.length) return UI.toast('Nada para cortar.');
    App.checkpoint();
    const before = App.duration();
    App.cutRanges(ranges, linkedClips(targets));
    App.emit('change', { structural: true });
    App.emit('select');
    UI.toast(`Pronto! ${ranges.length} silêncio(s) removido(s) — ${UI.fmtDuration(before - App.duration())} a menos.`);
    return ranges;
  };
  T.silenceRanges = silenceRanges;
  T.linkedClips = linkedClips;
  T.SIL_PRESETS = SIL_PRESETS;

  // ---------- Transcrição ----------
  let progressHandlers = [];
  window.api.onTaskProgress((p) => progressHandlers.forEach((fn) => fn(p)));

  function progressModal(title) {
    const bar = h('div', { class: 'progress' }, h('div', { class: 'progress-fill' }));
    const msg = h('div', { class: 'hint', text: 'Começando…' });
    let closeFn;
    let cancelled = false;
    const done = UI.modal({ title, body: h('div', { class: 'export-progress' }, msg, bar), width: 440, dismissable: false, buttons: [{ label: 'Cancelar', value: 'cancel' }], onMount: ({ close }) => { closeFn = close; } });
    done.then((v) => { if (v === 'cancel') { cancelled = true; window.api.cancelTranscribe(); } });
    const fn = (p) => { if (!bar.isConnected) return; bar.firstChild.style.width = (p.p * 100).toFixed(1) + '%'; if (p.msg) msg.textContent = p.msg; };
    progressHandlers.push(fn);
    return {
      set: (p, m) => fn({ p, msg: m }),
      close: () => { progressHandlers = progressHandlers.filter((x) => x !== fn); if (closeFn) closeFn('done'); },
      get cancelled() { return cancelled; },
    };
  }

  // Instala o whisper.cpp + modelo, se preciso. Retorna o modelo escolhido ou null.
  T.ensureWhisper = async (preferred) => {
    const st = await window.api.whisperStatus();
    if (st.bin && (st.models[preferred] || st.models.base || st.models.small)) return preferred && st.models[preferred] ? preferred : st.models.small ? 'small' : 'base';
    if (App.headless) {
      await window.api.whisperInstall(preferred || 'base');
      return preferred || 'base';
    }
    const choice = await UI.modal({
      title: 'Instalar a transcrição automática',
      body: h('div', { class: 'form-col' },
        h('p', { text: 'Para transformar fala em texto (legendas, cortes pelo texto), o editor usa o whisper.cpp, que roda 100% no seu computador — nada é enviado para a internet.' }),
        h('p', { class: 'hint', text: 'É preciso baixar uma vez só. Escolha a versão:' }),
      ),
      width: 520,
      buttons: [
        { label: 'Cancelar', value: null },
        { label: `Preciso (${st.sizes.small} MB)`, value: 'small' },
        { label: `Rápido (${st.sizes.base} MB)`, value: 'base', primary: true },
      ],
    });
    if (!choice) return null;
    const pm = progressModal('Baixando a transcrição…');
    try {
      await window.api.whisperInstall(choice);
      pm.close();
      UI.toast('Transcrição instalada!');
      return choice;
    } catch (e) {
      pm.close();
      UI.toast('Falha ao baixar: ' + cleanErr(e), 'error', 6000);
      return null;
    }
  };

  const cleanErr = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

  const LANGS = [{ id: 'pt', name: 'Português' }, { id: 'en', name: 'Inglês' }, { id: 'es', name: 'Espanhol' }, { id: 'auto', name: 'Detectar sozinho' }];

  // Transcreve as mídias dos clipes (resultado fica salvo no projeto).
  T.transcribeClips = async (clips, opts = {}) => {
    const list = (clips && clips.length ? clips : speechClips()).filter(hasSound);
    if (!list.length) { UI.toast('Não há clipes com fala para transcrever.', 'warn'); return false; }
    const lang = opts.lang || localStorage.getItem('tr-lang') || 'pt';
    const model = await T.ensureWhisper(opts.model || localStorage.getItem('tr-model') || undefined);
    if (!model) return false;
    const medias = [...new Set(list.map((c) => c.mediaId))].map((id) => App.media(id)).filter((m) => m && !(m.transcript && m.transcript.lang === lang && m.transcript.words));
    if (medias.length) {
      const pm = App.headless ? null : progressModal('Transcrevendo…');
      try {
        for (let i = 0; i < medias.length; i++) {
          const m = medias[i];
          if (pm) pm.set(0, `Transcrevendo "${m.name}" (${i + 1}/${medias.length})…`);
          const r = await window.api.transcribe(m.path, { lang, model });
          m.transcript = { lang, model, words: r.words };
          App.setDirty(true);
          if (pm && pm.cancelled) break;
        }
      } catch (e) {
        if (pm) pm.close();
        if (!/Cancelado/.test(cleanErr(e))) UI.toast('Erro na transcrição: ' + cleanErr(e), 'error', 7000);
        if (App.headless) throw e;
        return false;
      }
      if (pm) pm.close();
    }
    App.emit('transcripts');
    if (!opts.silent && !App.headless) {
      const words = T.timelineWords();
      const go = await UI.modal({
        title: 'Transcrição pronta',
        body: h('p', { text: `${words.length} palavras reconhecidas. Quer gerar as legendas agora? Você também pode editar o vídeo pelo texto na aba "Falas".` }),
        buttons: [{ label: 'Ver na aba Falas', value: 'speech' }, { label: 'Gerar legendas', value: 'cap', primary: true }],
      });
      if (go === 'cap') T.captionsDialog();
      if (go === 'speech') App.library.setTab('speech');
    }
    return true;
  };

  // Palavras na linha do tempo (tempo do projeto), a partir das transcrições das mídias.
  T.timelineWords = () => {
    const out = [];
    const seen = new Set();
    for (const c of speechClips()) {
      const m = App.media(c.mediaId);
      if (!m.transcript || !m.transcript.words) continue;
      const sp = c.speed || 1;
      const a = c.in || 0;
      const b = a + c.duration * sp;
      for (const w of m.transcript.words) {
        const mid = (w.s + w.e) / 2;
        if (w.e <= a || w.s >= b || mid < a - 0.15 || mid >= b + 0.15) continue;
        const s = c.start + (Math.max(a, w.s) - a) / sp;
        const e = c.start + (Math.min(b, w.e) - a) / sp;
        const key = w.w + '@' + Math.round(s * 20);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ w: w.w, s, e: Math.max(s + 0.04, e), clipId: c.id });
      }
    }
    return out.sort((x, y) => x.s - y.s);
  };

  // ---------- Legendas ----------
  T.CAPTION_STYLES = [
    { id: 'karaoke', name: 'Destaque amarelo', desc: 'A palavra falada fica amarela', text: { font: 'Arial Black', bold: false, color: '#ffffff', stroke: 7, strokeColor: '#000000', shadow: true, shadowBlur: 8, captionMode: 'karaoke', hlColor: '#ffd400' } },
    { id: 'box', name: 'Caixa roxa', desc: 'Caixa colorida atrás da palavra', text: { font: 'Arial Black', bold: false, color: '#ffffff', stroke: 6, strokeColor: '#000000', shadow: false, captionMode: 'karaoke', hlColor: '#ffffff', hlBox: true, hlBoxColor: '#7c5cff' } },
    { id: 'word', name: 'Uma palavra', desc: 'Palavra a palavra, bem grande', text: { font: 'Impact', bold: false, color: '#ffffff', stroke: 8, strokeColor: '#000000', shadow: true, captionMode: 'word' }, sizeMul: 1.7 },
    { id: 'classic', name: 'Clássica', desc: 'Frase inteira com fundo escuro', text: { font: 'Arial', bold: true, color: '#ffffff', stroke: 0, shadow: false, bg: true, bgColor: '#000000', bgOpacity: 0.65, captionMode: 'plain' }, sizeMul: 0.85 },
  ];

  function groupCaptions(words, maxChars, maxDur) {
    const groups = [];
    let cur = [];
    const len = (arr) => arr.reduce((s, w) => s + w.w.length + 1, 0);
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const prev = cur[cur.length - 1];
      // uma palavra final com pontuação pode passar um pouco do limite (evita "canal." sozinha)
      const tooLong = len(cur) + w.w.length > maxChars && !(/[.!?…]$/.test(w.w) && len(cur) + w.w.length <= maxChars * 1.35);
      const brk = cur.length && (w.s - prev.e > 0.6 || tooLong || w.e - cur[0].s > maxDur + 0.8 || /[.!?…]$/.test(prev.w));
      if (brk) { groups.push(cur); cur = []; }
      cur.push(w);
    }
    if (cur.length) groups.push(cur);
    return groups;
  }

  T.generateCaptions = (styleId = 'karaoke', opts = {}) => {
    const words = T.timelineWords();
    if (!words.length) return 0;
    const st = T.CAPTION_STYLES.find((s) => s.id === styleId) || T.CAPTION_STYLES[0];
    const v = App.project.settings.height > App.project.settings.width;
    // remove legendas antigas
    App.project.clips = App.project.clips.filter((c) => !(c.kind === 'text' && c.text.caption));
    let track = App.project.tracks.find((t) => t.type === 'video' && t.captions);
    if (!track) {
      track = { id: App.uid(), type: 'video', name: 'Legendas', muted: false, hidden: false, captions: true };
      App.project.tracks.unshift(track);
    }
    const oneWord = st.text.captionMode === 'word';
    const groups = groupCaptions(words, oneWord ? 18 : v ? 22 : 34, oneWord ? 2.2 : 3.2);
    const baseSize = (v ? 78 : 60) * (st.sizeMul || 1);
    groups.forEach((g, i) => {
      const next = groups[i + 1];
      const start = g[0].s;
      let end = g[g.length - 1].e + 0.25;
      if (next) end = Math.min(end, next[0].s);
      end = Math.max(end, start + 0.3);
      // quebra em duas linhas se ficar comprido
      const ws = g.map((w) => w.w);
      let content = ws.join(' ');
      const lim = v ? 16 : 28;
      if (!oneWord && content.length > lim && ws.length > 2) {
        let best = 1;
        let bestDiff = Infinity;
        for (let k = 1; k < ws.length; k++) {
          const d = Math.abs(ws.slice(0, k).join(' ').length - ws.slice(k).join(' ').length);
          if (d < bestDiff) { bestDiff = d; best = k; }
        }
        content = ws.slice(0, best).join(' ') + '\n' + ws.slice(best).join(' ');
      }
      const clip = App.makeClip('text', {
        trackId: track.id, start, duration: end - start, fadeIn: 0, fadeOut: 0,
        text: Object.assign(App.defaultText(), st.text, {
          content, size: baseSize, x: 0.5, y: opts.y || (v ? 0.68 : 0.84), caption: true,
          words: g.map((w) => ({ w: w.w, s: +(w.s - start).toFixed(3), e: +(w.e - start).toFixed(3) })),
          anim: oneWord ? {} : { in: 'pop', inDur: 0.18 },
        }),
      });
      App.project.clips.push(clip);
    });
    return groups.length;
  };

  T.captionsDialog = async () => {
    let words = T.timelineWords();
    if (!words.length) {
      const ok = await T.transcribeClips(null, { silent: true });
      if (!ok) return;
      words = T.timelineWords();
      if (!words.length) return UI.toast('Nenhuma fala reconhecida.', 'warn');
    }
    let styleId = localStorage.getItem('cap-style') || 'karaoke';
    const grid = h('div', { class: 'cap-grid' });
    for (const s of T.CAPTION_STYLES) {
      const card = h('button', { class: 'cap-card' + (s.id === styleId ? ' active' : '') });
      const prev = h('span', { class: 'cap-prev' });
      const t = Object.assign(App.defaultText(), s.text);
      prev.innerHTML = s.id === 'word' ? '<i>PALAVRA</i>' : 'uma <i>legenda</i> assim';
      prev.style.cssText = `font-family:"${t.font}";font-weight:${t.bold ? 700 : 400};color:${t.color};${t.stroke ? `-webkit-text-stroke:1.5px ${t.strokeColor};paint-order:stroke fill;` : ''}${t.bg ? 'background:rgba(0,0,0,.65);padding:2px 6px;' : ''}`;
      const i = prev.querySelector('i');
      i.style.cssText = `font-style:normal;color:${s.text.hlColor || t.color};${s.text.hlBox ? `background:${s.text.hlBoxColor};border-radius:4px;padding:0 4px;` : ''}`;
      card.append(prev, h('b', { text: s.name }), h('small', { text: s.desc }));
      card.addEventListener('click', () => { styleId = s.id; grid.querySelectorAll('.cap-card').forEach((x) => x.classList.toggle('active', x === card)); });
      grid.append(card);
    }
    const ok = await UI.modal({ title: 'Gerar legendas', body: h('div', {}, h('p', { class: 'hint', text: `${words.length} palavras. As legendas vão para a faixa "Legendas" no topo — depois dá para editar cada uma ou mudar o estilo de todas.` }), grid), width: 620, buttons: [{ label: 'Cancelar', value: false }, { label: 'Gerar legendas', value: true, primary: true }] });
    if (!ok) return;
    localStorage.setItem('cap-style', styleId);
    App.checkpoint();
    const n = T.generateCaptions(styleId);
    App.emit('change', { structural: true });
    UI.toast(n + ' legendas criadas');
  };

  // ---------- SRT ----------
  const srtTime = (t) => {
    const ms = Math.round(Math.max(0, t) * 1000);
    const p = (v, n = 2) => String(v).padStart(n, '0');
    return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
  };
  T.buildSrt = () => {
    let caps = App.project.clips.filter((c) => c.kind === 'text' && c.text.caption).sort((a, b) => a.start - b.start).map((c) => ({ s: c.start, e: c.start + c.duration, text: (c.text.words && App.render.wordsValid(c.text) ? c.text.words.map((w) => w.w).join(' ') : c.text.content) }));
    if (!caps.length) caps = groupCaptions(T.timelineWords(), 42, 4).map((g) => ({ s: g[0].s, e: g[g.length - 1].e + 0.2, text: g.map((w) => w.w).join(' ') }));
    return caps.map((c, i) => `${i + 1}\n${srtTime(c.s)} --> ${srtTime(c.e)}\n${c.text}\n`).join('\n');
  };
  T.exportSrt = async () => {
    const srt = T.buildSrt();
    if (!srt.trim()) return UI.toast('Não há legendas nem transcrição para exportar.', 'warn');
    const p = await window.api.saveDataDialog({ data: srt, defaultName: App.project.name, ext: 'srt', label: 'Legenda SRT', folder: 'videos' });
    if (p) UI.toast('Legenda salva: ' + p.split(/[\\/]/).pop());
  };

  // ---------- Edição pelo texto (aba "Falas") ----------
  let selA = -1;
  let selB = -1;
  T.renderSpeechPanel = (body) => {
    const clips = speechClips();
    if (!clips.length) {
      body.append(h('p', { class: 'panel-hint', text: 'Coloque na linha do tempo um vídeo ou áudio com fala. Aqui você vai ver tudo o que foi falado e poderá cortar o vídeo apagando palavras.' }));
      return;
    }
    const langSel = h('select', { class: 'select' });
    for (const l of LANGS) langSel.append(h('option', { value: l.id, text: l.name, selected: l.id === (localStorage.getItem('tr-lang') || 'pt') }));
    langSel.addEventListener('change', () => localStorage.setItem('tr-lang', langSel.value));
    const words = T.timelineWords();
    const missing = clips.filter((c) => { const m = App.media(c.mediaId); return !(m.transcript && m.transcript.words); });
    if (missing.length || !words.length) {
      body.append(h('p', { class: 'panel-hint', text: missing.length === clips.length ? 'Transcreva a fala do vídeo para: gerar legendas, achar trechos pelo texto e cortar apagando palavras.' : 'Há clipes novos ainda sem transcrição.' }));
      body.append(h('div', { class: 'field' }, h('label', { text: 'Idioma da fala' }), langSel));
      body.append(h('button', { class: 'btn btn-primary wide', html: I('captions', 16) + '<span>Transcrever a fala</span>', onclick: () => T.transcribeClips(missing.length ? missing : clips) }));
      if (!words.length) return;
    }
    const tools = h('div', { class: 'btn-row wrap' },
      h('button', { class: 'btn sm', html: I('captions', 15) + '<span>Gerar legendas</span>', onclick: () => T.captionsDialog() }),
      h('button', { class: 'btn sm', html: I('download', 15) + '<span>Salvar .srt</span>', onclick: () => T.exportSrt() }),
      h('button', { class: 'btn sm', html: I('copy', 15) + '<span>Copiar texto</span>', onclick: () => { navigator.clipboard.writeText(words.map((w) => w.w).join(' ')); UI.toast('Texto copiado'); } }),
      h('button', { class: 'btn sm', html: I('wand', 15) + '<span>Tirar "né", "tipo", "éé"…</span>', onclick: () => removeFillers() }),
    );
    body.append(tools);
    const search = h('input', { type: 'search', class: 'text-input', placeholder: 'Procurar palavra…' });
    body.append(search);
    const delBtn = h('button', { class: 'btn sm btn-danger wide', html: I('scissors', 15) + '<span>Apagar o trecho selecionado do vídeo</span>', disabled: selA < 0 });
    body.append(h('p', { class: 'panel-hint small', text: 'Clique numa palavra para ir até ela. Clique numa e Shift+clique em outra para selecionar um trecho; depois apague-o do vídeo.' }));
    body.append(delBtn);
    const box = h('div', { class: 'transcript' });
    const spans = [];
    let lastEnd = -1;
    words.forEach((w, i) => {
      if (lastEnd >= 0 && w.s - lastEnd > 1.2) box.append(h('span', { class: 'tw-gap', title: 'Pausa de ' + (w.s - lastEnd).toFixed(1) + 's', text: '⏸' }));
      const sp = h('span', { class: 'tw', text: w.w + ' ' });
      sp.dataset.i = i;
      spans.push(sp);
      box.append(sp);
      lastEnd = w.e;
    });
    body.append(box);
    const paintSel = () => {
      const a = Math.min(selA, selB < 0 ? selA : selB);
      const b = Math.max(selA, selB < 0 ? selA : selB);
      spans.forEach((s, i) => s.classList.toggle('sel', selA >= 0 && i >= a && i <= b));
      delBtn.disabled = selA < 0;
    };
    box.addEventListener('click', (e) => {
      const s = e.target.closest('.tw');
      if (!s) return;
      const i = +s.dataset.i;
      if (e.shiftKey && selA >= 0) selB = i;
      else { selA = i; selB = -1; App.seek(words[i].s); App.timeline.scrollToTime(Math.max(0, words[i].s - 1)); }
      paintSel();
    });
    delBtn.addEventListener('click', () => {
      if (selA < 0) return;
      const a = Math.min(selA, selB < 0 ? selA : selB);
      const b = Math.max(selA, selB < 0 ? selA : selB);
      const t0 = words[a].s;
      const t1 = b + 1 < words.length ? Math.min(words[b + 1].s, words[b].e + 0.15) : words[b].e + 0.1;
      App.checkpoint();
      App.cutRanges([[Math.max(0, t0 - 0.02), t1]], linkedClips(clips));
      selA = selB = -1;
      App.emit('change', { structural: true });
      App.emit('select');
      UI.toast('Trecho removido do vídeo (Ctrl+Z desfaz)');
    });
    search.addEventListener('input', () => {
      const q = search.value.trim().toLowerCase();
      let first = null;
      spans.forEach((s, i) => { const hit = q && words[i].w.toLowerCase().includes(q); s.classList.toggle('found', !!hit); if (hit && !first) first = s; });
      if (first) first.scrollIntoView({ block: 'center' });
    });
    paintSel();
    // palavra atual
    let curIdx = -1;
    const onTime = () => {
      if (!box.isConnected) { App._l.time = App._l.time.filter((f) => f !== onTime); return; }
      let lo = 0; let hi = words.length - 1; let idx = -1;
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (words[mid].s <= App.time) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
      if (idx !== curIdx) {
        if (curIdx >= 0 && spans[curIdx]) spans[curIdx].classList.remove('now');
        curIdx = idx;
        if (idx >= 0 && spans[idx]) { spans[idx].classList.add('now'); if (App.playing) spans[idx].scrollIntoView({ block: 'nearest' }); }
      }
    };
    App.on('time', onTime);
    onTime();
  };

  const FILLERS = /^(né|ne|tipo|éé+|ee+|é+|ah+n*|ahn|hum+|hm+|uhm*|um+|mm+|eh+|aham)[,.!?…]*$/i;
  function removeFillers() {
    const words = T.timelineWords();
    const ranges = [];
    words.forEach((w, i) => {
      if (!FILLERS.test(w.w.trim())) return;
      const end = i + 1 < words.length ? Math.min(words[i + 1].s, w.e + 0.1) : w.e + 0.1;
      ranges.push([Math.max(0, w.s - 0.03), end]);
    });
    if (!ranges.length) return UI.toast('Nenhum vício de linguagem encontrado.');
    App.checkpoint();
    App.cutRanges(ranges, linkedClips(speechClips()));
    App.emit('change', { structural: true });
    UI.toast(ranges.length + ' vício(s) de linguagem removido(s) (Ctrl+Z desfaz)');
  }

  // ---------- Capítulos do YouTube ----------
  T.chaptersText = () => {
    const ms = (App.project.markers || []).slice().sort((a, b) => a.t - b.t);
    const list = ms.map((m) => ({ t: m.t, label: m.label }));
    if (!list.length || list[0].t > 0.5) list.unshift({ t: 0, label: 'Introdução' });
    else list[0].t = 0;
    const long = App.duration() >= 3600;
    const fmt = (t) => {
      const s = Math.floor(t);
      const hh = Math.floor(s / 3600);
      const mm = Math.floor((s % 3600) / 60);
      const ss = s % 60;
      return (long ? hh + ':' + String(mm).padStart(2, '0') : String(mm).padStart(2, '0')) + ':' + String(ss).padStart(2, '0');
    };
    const warn = [];
    if (list.length < 3) warn.push('O YouTube exige pelo menos 3 capítulos.');
    for (let i = 0; i < list.length; i++) {
      const end = i + 1 < list.length ? list[i + 1].t : App.duration();
      if (end - list[i].t < 10) warn.push(`"${list[i].label}" tem menos de 10 segundos (mínimo do YouTube).`);
    }
    return { text: list.map((c) => `${fmt(c.t)} ${c.label}`).join('\n'), warn };
  };
  T.copyChapters = async () => {
    const { text, warn } = T.chaptersText();
    const ta = h('textarea', { class: 'text-area', rows: 8 });
    ta.value = text;
    const ok = await UI.modal({
      title: 'Capítulos para a descrição do YouTube',
      body: h('div', { class: 'form-col' }, h('p', { class: 'hint', text: 'Cole isto na descrição do vídeo. O YouTube cria os capítulos sozinho.' }), ta, ...warn.map((w) => h('p', { class: 'hint warn', text: '⚠ ' + w }))),
      width: 520,
      buttons: [{ label: 'Fechar', value: false }, { label: 'Copiar', value: true, primary: true }],
    });
    if (ok) { navigator.clipboard.writeText(ta.value); UI.toast('Capítulos copiados'); }
  };

  // ---------- Criar Short (9:16) ----------
  T.makeShort = async () => {
    const rg = App.project.range;
    let a = 0;
    let b = App.duration();
    if (rg) { a = rg.in; b = rg.out; }
    if (b - a <= 0.5) return UI.toast('Adicione conteúdo à linha do tempo primeiro.', 'warn');
    if (!rg && b > 60) {
      return UI.modal({ title: 'Escolha o trecho do Short', body: h('p', { text: 'Marque o começo (tecla I) e o fim (tecla O) do trecho na linha do tempo e clique de novo em "Criar Short". Shorts podem ter até 3 minutos (o ideal é até 60 segundos).' }) });
    }
    let fit = 'cover';
    const segc = h('div', { class: 'seg' });
    for (const [v, l] of [['cover', 'Preencher a tela (corta as laterais)'], ['blur', 'Vídeo inteiro com fundo desfocado']]) {
      const bt = h('button', { class: v === fit ? 'active' : '', text: l });
      bt.addEventListener('click', () => { fit = v; segc.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === bt)); });
      segc.append(bt);
    }
    const d = b - a;
    const ok = await UI.modal({
      title: 'Criar Short (vertical 9:16)',
      body: h('div', { class: 'form-col' },
        h('p', { text: `Trecho de ${UI.fmtTime(a, false)} a ${UI.fmtTime(b, false)} (${UI.fmtDuration(d)}). Vai virar um projeto novo, vertical, sem mexer neste.` }),
        d > 180 ? h('p', { class: 'hint warn', text: '⚠ Shorts podem ter no máximo 3 minutos.' }) : d > 60 ? h('p', { class: 'hint', text: 'Dica: Shorts de até 60 segundos costumam ter mais alcance.' }) : null,
        h('div', { class: 'field' }, h('label', { text: 'Enquadramento dos vídeos' }), segc),
        h('p', { class: 'hint', text: 'Depois, ajuste a "Posição horizontal" de cada clipe para enquadrar o rosto. As legendas são mantidas.' }),
      ),
      width: 560,
      buttons: [{ label: 'Cancelar', value: false }, { label: 'Criar Short', value: true, primary: true }],
    });
    if (!ok) return;
    if (!(await App.confirmDiscard())) return;
    const p = App.sliceProject(App.project, a, b);
    p.name = (App.project.name || 'Projeto') + ' (Short)';
    Object.assign(p.settings, { width: 1080, height: 1920, aspect: '9:16', magnetic: false });
    for (const c of p.clips) {
      if (c.kind === 'video' || c.kind === 'image') {
        c.transform = Object.assign(c.transform, { fit, x: 0, y: 0, scale: 1, radius: 0, border: 0 });
        if (c.keyframes) for (const k of ['x', 'y', 'scale']) delete c.keyframes[k];
      }
      if (c.kind === 'text' && c.text.caption) { c.text.y = 0.68; }
    }
    App.loadProject(p, null);
    App.setDirty(true);
    App.processAllMedia();
    UI.toast('Short criado! Salve este novo projeto com Ctrl+S.');
  };

  // ---------- Thumbnail (1280×720) ----------
  T.thumbnail = async () => {
    const W = 1280;
    const H = 720;
    const st = Object.assign({ title: 'TÍTULO DO VÍDEO', line2: '', font: 'Impact', size: 130, color: '#ffffff', color2: '#ffd400', stroke: 12, strokeColor: '#000000', align: 'left', bright: 1.05, sat: 1.25, contrast: 1.1, vignette: true, darkSide: true, bgPath: null }, JSON.parse(localStorage.getItem('thumb-style') || '{}'));
    st.bgPath = null;
    let bgImg = null;
    const frame = App.preview.renderFrame(App.project.settings.width, App.project.settings.height);
    const cv = h('canvas', { class: 'thumb-canvas', width: W, height: H });
    const ctx = cv.getContext('2d');
    const draw = () => {
      ctx.save();
      ctx.filter = `brightness(${st.bright}) saturate(${st.sat}) contrast(${st.contrast})`;
      const src = bgImg || frame;
      const sw = src.naturalWidth || src.width;
      const sh = src.naturalHeight || src.height;
      const r = Math.max(W / sw, H / sh);
      ctx.drawImage(src, (W - sw * r) / 2, (H - sh * r) / 2, sw * r, sh * r);
      ctx.restore();
      if (st.darkSide && st.align !== 'center') {
        const g = st.align === 'left' ? ctx.createLinearGradient(0, 0, W * 0.75, 0) : ctx.createLinearGradient(W, 0, W * 0.25, 0);
        g.addColorStop(0, 'rgba(0,0,0,0.75)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      }
      if (st.vignette) {
        const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 0.95);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(1, 'rgba(0,0,0,0.55)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      }
      const lines = [{ t: st.title, c: st.color }, ...(st.line2 ? [{ t: st.line2, c: st.color2 }] : [])].flatMap((l) => l.t.split('\n').map((x) => ({ t: x, c: l.c })));
      ctx.font = `${st.size}px "${st.font}", Impact, sans-serif`;
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      const lh = st.size * 1.02;
      const total = lh * lines.length;
      const x = st.align === 'left' ? W * 0.05 : st.align === 'right' ? W * 0.95 : W / 2;
      ctx.textAlign = st.align;
      lines.forEach((l, i) => {
        const y = H / 2 - total / 2 + lh * (i + 0.5);
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.8)';
        ctx.shadowBlur = 18;
        ctx.shadowOffsetY = 6;
        if (st.stroke > 0) { ctx.lineWidth = st.stroke; ctx.strokeStyle = st.strokeColor; ctx.strokeText(l.t, x, y); }
        ctx.restore();
        ctx.fillStyle = l.c;
        ctx.fillText(l.t, x, y);
      });
    };
    const inp = (k, type, attrs = {}) => {
      const el = h(type === 'textarea' ? 'textarea' : 'input', { class: type === 'textarea' ? 'text-area' : type === 'color' ? '' : 'text-input', type: type === 'textarea' ? undefined : type, ...attrs });
      if (type === 'checkbox') el.checked = !!st[k]; else el.value = st[k];
      el.addEventListener('input', () => { st[k] = type === 'checkbox' ? el.checked : type === 'range' || type === 'number' ? +el.value : el.value; draw(); });
      el.addEventListener('change', () => { st[k] = type === 'checkbox' ? el.checked : type === 'range' || type === 'number' ? +el.value : el.value; draw(); });
      return el;
    };
    const fontSel = h('select', { class: 'select' });
    for (const f of ['Impact', 'Arial Black', 'Bahnschrift', 'Segoe UI Black', 'Franklin Gothic Medium', 'Georgia', 'Comic Sans MS']) fontSel.append(h('option', { value: f, text: f, selected: f === st.font }));
    fontSel.addEventListener('change', () => { st.font = fontSel.value; draw(); });
    const alignSeg = h('div', { class: 'seg' });
    for (const [v, l] of [['left', 'Esquerda'], ['center', 'Centro'], ['right', 'Direita']]) {
      const b = h('button', { class: st.align === v ? 'active' : '', text: l });
      b.addEventListener('click', () => { st.align = v; alignSeg.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b)); draw(); });
      alignSeg.append(b);
    }
    const bgBtn = h('button', { class: 'btn sm', html: I('image', 15) + '<span>Usar uma imagem do computador</span>' });
    bgBtn.addEventListener('click', async () => {
      const p = await window.api.openFileDialog({ title: 'Imagem de fundo', filters: [{ name: 'Imagens', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp'] }] });
      if (!p) return;
      const im = new Image();
      im.onload = () => { bgImg = im; draw(); };
      im.src = App.fileUrl(p);
    });
    const frameBtn = h('button', { class: 'btn sm', html: I('camera', 15) + '<span>Usar o quadro do cursor</span>', onclick: () => { bgImg = null; draw(); } });
    const lab = (t, el) => h('div', { class: 'field' }, h('label', { text: t }), el);
    const controls = h('div', { class: 'thumb-controls' },
      lab('Texto principal', inp('title', 'textarea', { rows: 2 })),
      lab('Segunda linha (cor de destaque)', inp('line2', 'text')),
      h('div', { class: 'two-col' }, lab('Fonte', fontSel), lab('Tamanho', inp('size', 'range', { min: 50, max: 260, step: 2 }))),
      h('div', { class: 'two-col' }, lab('Cor', inp('color', 'color')), lab('Cor de destaque', inp('color2', 'color'))),
      h('div', { class: 'two-col' }, lab('Contorno', inp('stroke', 'range', { min: 0, max: 30, step: 1 })), lab('Cor do contorno', inp('strokeColor', 'color'))),
      lab('Posição do texto', alignSeg),
      h('div', { class: 'two-col' }, lab('Brilho', inp('bright', 'range', { min: 0.6, max: 1.6, step: 0.01 })), lab('Saturação', inp('sat', 'range', { min: 0, max: 2.5, step: 0.01 }))),
      lab('Contraste', inp('contrast', 'range', { min: 0.6, max: 1.8, step: 0.01 })),
      h('label', { class: 'check' }, inp('vignette', 'checkbox'), ' Escurecer as bordas'),
      h('label', { class: 'check' }, inp('darkSide', 'checkbox'), ' Sombra atrás do texto'),
      h('div', { class: 'btn-row wrap' }, frameBtn, bgBtn),
    );
    const body = h('div', { class: 'thumb-editor' }, h('div', { class: 'thumb-view' }, cv, h('small', { class: 'hint', text: '1280×720 — o tamanho recomendado pelo YouTube. Dica: mova o cursor da linha do tempo antes de abrir para escolher o quadro.' })), controls);
    draw();
    const v = await UI.modal({ title: 'Criar thumbnail', body, width: 1080, buttons: [{ label: 'Fechar', value: false }, { label: 'Salvar PNG', value: 'png' }, { label: 'Salvar JPG', value: 'jpg', primary: true }] });
    const keep = Object.assign({}, st);
    delete keep.bgPath;
    localStorage.setItem('thumb-style', JSON.stringify(keep));
    if (!v) return;
    let data;
    if (v === 'jpg') {
      let q = 0.92;
      data = cv.toDataURL('image/jpeg', q);
      while (data.length * 0.75 > 1.95 * 1024 * 1024 && q > 0.5) { q -= 0.07; data = cv.toDataURL('image/jpeg', q); }
    } else data = cv.toDataURL('image/png');
    const p = await window.api.saveDataDialog({ data: data.split(',')[1], base64: true, defaultName: (App.project.name || 'thumbnail') + ' - thumbnail', ext: v, label: v.toUpperCase(), folder: 'pictures' });
    if (p) UI.toast('Thumbnail salva');
  };

  // ---------- Gravação de tela, webcam e narração ----------
  let rec = null;
  T.isRecording = () => !!rec;

  T.recordDialog = async (preset) => {
    if (rec) return T.stopRecording();
    let mode = typeof preset === 'string' ? preset : localStorage.getItem('rec-mode') || 'screen';
    let reactLayout = localStorage.getItem('react-layout') || 'classic';
    const sources = await window.api.captureSources().catch(() => []);
    let source = (sources.find((s) => s.screen) || sources[0] || {}).id;
    let devices = [];
    try {
      const tmp = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null);
      devices = await navigator.mediaDevices.enumerateDevices();
      if (tmp) tmp.getTracks().forEach((t) => t.stop());
    } catch (e) { /* sem dispositivos */ }
    const mics = devices.filter((d) => d.kind === 'audioinput');
    const cams = devices.filter((d) => d.kind === 'videoinput');
    const modes = [
      { id: 'screen', name: 'Tela', icon: 'monitor', desc: 'Grava a tela (ou uma janela)' },
      { id: 'screencam', name: 'Tela + webcam', icon: 'pip', desc: 'Tela e você no canto' },
      { id: 'cam', name: 'Webcam', icon: 'webcam', desc: 'Só a câmera' },
      { id: 'voice', name: 'Narração', icon: 'mic', desc: 'Grava sua voz por cima do vídeo' },
      { id: 'react', name: 'React', icon: 'film', desc: 'O vídeo que você assiste + você, já montado' },
    ];
    const modeRow = h('div', { class: 'rec-modes' });
    const srcGrid = h('div', { class: 'src-grid' });
    const micSel = h('select', { class: 'select' });
    micSel.append(h('option', { value: '', text: 'Sem microfone' }));
    mics.forEach((d, i) => micSel.append(h('option', { value: d.deviceId, text: d.label || 'Microfone ' + (i + 1), selected: i === 0 })));
    const camSel = h('select', { class: 'select' });
    cams.forEach((d, i) => camSel.append(h('option', { value: d.deviceId, text: d.label || 'Câmera ' + (i + 1) })));
    const sysAudio = h('input', { type: 'checkbox' });
    sysAudio.checked = localStorage.getItem('rec-sys') !== '0';
    const voiceSel = h('select', { class: 'select' });
    voiceSel.append(h('option', { value: 'off', text: 'Sem tratamento (como foi gravado)' }));
    for (const [k, v] of Object.entries(G.VOICE)) voiceSel.append(h('option', { value: k, text: v.name + ' — ' + v.desc.charAt(0).toLowerCase() + v.desc.slice(1) }));
    voiceSel.value = localStorage.getItem('rec-voice') || 'normal';
    const playAlong = h('input', { type: 'checkbox' });
    playAlong.checked = true;
    const srcField = h('div', { class: 'field' }, h('label', { text: 'O que gravar' }), srcGrid);
    const camField = h('div', { class: 'field' }, h('label', { text: 'Câmera' }), cams.length ? camSel : h('p', { class: 'hint warn', text: 'Nenhuma câmera encontrada.' }));
    const sysField = h('label', { class: 'check' }, sysAudio, ' Gravar também o som do computador');
    const playField = h('label', { class: 'check' }, playAlong, ' Tocar o vídeo enquanto narro (use fone de ouvido)');
    const reactField = h('div', { class: 'field' }, h('label', { text: 'Layout do React' }), App.react.layoutPicker(reactLayout, (id) => { reactLayout = id; }),
      h('p', { class: 'hint', text: 'Em "O que gravar", escolha a janela do navegador com o vídeo. Use fone de ouvido para o som do vídeo não vazar no microfone. Dá para trocar o layout depois em Modelos › React.' }));
    const refresh = () => {
      modeRow.querySelectorAll('.rec-mode').forEach((b) => b.classList.toggle('active', b.dataset.m === mode));
      const scr = mode === 'screen' || mode === 'screencam' || mode === 'react';
      srcField.style.display = scr ? '' : 'none';
      camField.style.display = mode === 'cam' || mode === 'screencam' || mode === 'react' ? '' : 'none';
      sysField.style.display = scr ? '' : 'none';
      reactField.style.display = mode === 'react' ? '' : 'none';
      playField.style.display = mode === 'voice' ? '' : 'none';
    };
    for (const m of modes) {
      const b = h('button', { class: 'rec-mode', 'data-m': m.id, html: `${I(m.icon, 22)}<b>${m.name}</b><small>${m.desc}</small>` });
      b.addEventListener('click', () => { mode = m.id; refresh(); });
      modeRow.append(b);
    }
    for (const s of sources) {
      const card = h('button', { class: 'src-card' + (s.id === source ? ' active' : ''), title: s.name });
      card.append(h('img', { src: s.thumb }), h('small', { text: s.screen ? 'Tela inteira' : s.name }));
      card.addEventListener('click', () => { source = s.id; srcGrid.querySelectorAll('.src-card').forEach((x) => x.classList.toggle('active', x === card)); });
      srcGrid.append(card);
    }
    // Pasta onde as gravações são salvas
    const dirName = h('span', { class: 'rec-dir-path' });
    const dirReset = h('button', { class: 'btn sm', text: 'Usar a padrão' });
    const showDir = (d) => { if (!d) return; dirName.textContent = d.dir; dirName.title = d.dir; dirReset.style.display = d.custom ? '' : 'none'; };
    showDir(await window.api.recDir().catch(() => null));
    dirReset.addEventListener('click', async () => showDir(await window.api.recDirReset()));
    const dirField = h('div', { class: 'field' }, h('label', { text: 'Salvar gravações em' }),
      h('div', { class: 'rec-dir' }, dirName,
        h('button', { class: 'btn sm', html: I('folder', 14) + '<span>Trocar pasta</span>', onclick: async () => showDir(await window.api.recDirChoose()) }),
        h('button', { class: 'btn sm', text: 'Abrir', title: 'Abrir a pasta no Explorador', onclick: () => window.api.openPath(dirName.textContent) }),
        dirReset));
    refresh();
    const ok = await UI.modal({
      title: 'Gravar',
      body: h('div', { class: 'form-col' }, modeRow, srcField, camField, h('div', { class: 'field' }, h('label', { text: 'Microfone' }), micSel), h('div', { class: 'field' }, h('label', { text: 'Tratamento da voz' }), voiceSel, h('p', { class: 'hint', text: 'Já liga o tratamento na sua voz quando a gravação entra no editor. Dá para mudar depois no painel da direita.' })), sysField, playField, reactField, dirField,
        h('p', { class: 'hint', text: 'As gravações entram sozinhas na linha do tempo, no cursor.' })),
      width: 720,
      buttons: [{ label: 'Cancelar', value: false }, { label: 'Começar a gravar', value: true, primary: true }],
    });
    if (!ok) return;
    localStorage.setItem('rec-mode', mode);
    localStorage.setItem('rec-voice', voiceSel.value);
    if (mode === 'react') localStorage.setItem('react-layout', reactLayout);
    localStorage.setItem('rec-sys', sysAudio.checked ? '1' : '0');
    try {
      await startRecording({ mode, source, mic: micSel.value, cam: camSel.value, sys: sysAudio.checked, playAlong: playAlong.checked, layout: reactLayout, voice: voiceSel.value === 'off' ? false : voiceSel.value, hasMic: !!micSel.value });
    } catch (e) {
      UI.toast('Não foi possível começar a gravar: ' + e.message, 'error', 6000);
      cleanupRec();
    }
  };

  function pickMime(video) {
    const list = video ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'] : ['audio/webm;codecs=opus', 'audio/webm'];
    return list.find((m) => MediaRecorder.isTypeSupported(m)) || '';
  }

  async function recorderFor(stream, name, video) {
    const id = await window.api.recOpen(name);
    const mr = new MediaRecorder(stream, { mimeType: pickMime(video), videoBitsPerSecond: 10000000, audioBitsPerSecond: 192000 });
    const pending = [];
    mr.ondataavailable = (e) => { if (e.data && e.data.size) pending.push(e.data.arrayBuffer().then((b) => window.api.recChunk(id, new Uint8Array(b)))); };
    const stopped = new Promise((res) => { mr.onstop = res; });
    return { mr, id, stopped, pending, video };
  }

  async function startRecording(o) {
    const streams = [];
    const recs = [];
    let mic = null;
    if (o.mic) {
      mic = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: o.mic }, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      streams.push(mic);
    }
    const ac = new AudioContext();
    const mix = (tracks) => {
      const dest = ac.createMediaStreamDestination();
      for (const t of tracks) ac.createMediaStreamSource(new MediaStream([t])).connect(dest);
      return dest.stream.getAudioTracks();
    };
    const react = o.mode === 'react';
    if (o.mode === 'screen' || o.mode === 'screencam' || react) {
      await window.api.setCapture({ id: o.source, audio: o.sys });
      const disp = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: o.sys });
      streams.push(disp);
      o.screenStream = disp;
      // no React o microfone vai junto com a webcam (volumes separados na edição)
      const audioTracks = [...disp.getAudioTracks(), ...(mic && !react ? mic.getAudioTracks() : [])];
      const s = new MediaStream([...disp.getVideoTracks(), ...(audioTracks.length ? mix(audioTracks) : [])]);
      recs.push(Object.assign(await recorderFor(s, react ? 'React - Video' : 'Tela', true), { role: react ? 'react-content' : 'screen' }));
    }
    if (o.mode === 'cam' || o.mode === 'screencam' || react) {
      if (!o.cam) throw new Error('Nenhuma câmera escolhida.');
      const cam = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: o.cam }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
      streams.push(cam);
      o.camStream = cam;
      const tracks = [...cam.getVideoTracks()];
      if ((o.mode === 'cam' || react) && mic) tracks.push(...mic.getAudioTracks());
      recs.push(Object.assign(await recorderFor(new MediaStream(tracks), react ? 'React - Webcam' : 'Webcam', true), { role: react ? 'react-cam' : o.mode === 'cam' ? 'cam' : 'pip' }));
    }
    if (o.mode === 'voice') {
      if (!mic) throw new Error('Escolha um microfone para narrar.');
      recs.push(Object.assign(await recorderFor(new MediaStream(mic.getAudioTracks()), 'Narração', false), { role: 'voice' }));
    }
    const live = livePreview(o, mic);
    // contagem regressiva
    const cd = h('div', { class: 'rec-countdown' });
    document.body.append(cd);
    for (const n of ['3', '2', '1']) { cd.textContent = n; await new Promise((r) => setTimeout(r, 800)); }
    cd.remove();
    const startAt = App.time;
    recs.forEach((r) => r.mr.start(1000));
    if (o.mode === 'voice' && o.playAlong && App.project.clips.length) { App.masterMuted = false; App.play(true); }
    const bar = h('div', { class: 'rec-bar' }, h('span', { class: 'rec-dot' }), h('b', { class: 'rec-time', text: '00:00' }), h('span', { text: 'Gravando' }), h('button', { class: 'btn btn-danger sm', html: I('square', 14) + '<span>Parar</span>', onclick: () => T.stopRecording() }));
    document.body.append(bar);
    const t0 = Date.now();
    const timer = setInterval(() => { bar.querySelector('.rec-time').textContent = UI.fmtTime((Date.now() - t0) / 1000, false); }, 500);
    rec = { recs, streams, bar, timer, startAt, ac, mode: o.mode, layout: o.layout, live, voice: o.hasMic ? o.voice : false };
    if (live) live.setRecording(true);
    App.emit('recording');
    // se o usuário parar o compartilhamento pela barra do sistema
    streams.forEach((s) => s.getVideoTracks().forEach((t) => t.addEventListener('ended', () => T.stopRecording())));
  }

  let pendingLive = null;
  // Prévia ao vivo do que está sendo gravado, no lugar da prévia do editor.
  function livePreview(o, mic) {
    if (!o.screenStream && !o.camStream) return null;
    const stage = document.getElementById('preview-stage');
    if (!stage) return null;
    const vid = (stream) => {
      if (!stream) return null;
      const v = document.createElement('video');
      v.muted = true; v.autoplay = true; v.playsInline = true;
      v.srcObject = new MediaStream(stream.getVideoTracks());
      v.play().catch(() => {});
      return v;
    };
    const scr = vid(o.screenStream);
    const cam = vid(o.camStream);
    const react = o.mode === 'react' ? App.react.layout(o.layout) : null;
    const vertical = react ? react.aspect === '9:16' : App.project.settings.height > App.project.settings.width;
    const FW = vertical ? 1080 : 1920;
    const FH = vertical ? 1920 : 1080;
    const cv = h('canvas', { width: FW / 2, height: FH / 2 });
    const c2 = cv.getContext('2d');
    const meter = h('span', { class: 'rec-live-meter' }, h('i'));
    const label = h('span', { class: 'rec-live-label', text: 'Prévia — ainda não está gravando' });
    const hide = h('button', { class: 'btn sm', text: 'Esconder prévia' });
    const box = h('div', { class: 'rec-live' }, cv, h('div', { class: 'rec-live-top' }, label, mic ? meter : null, hide));
    stage.append(box);
    let hidden = false;
    hide.addEventListener('click', () => { hidden = !hidden; box.classList.toggle('hidden', hidden); hide.textContent = hidden ? 'Mostrar prévia' : 'Esconder prévia'; });
    // medidor do microfone
    let an = null;
    let buf = null;
    if (mic) {
      try {
        const actx = new AudioContext();
        an = actx.createAnalyser();
        an.fftSize = 512;
        actx.createMediaStreamSource(mic).connect(an);
        buf = new Uint8Array(an.fftSize);
        an.ctxRef = actx;
      } catch (e) { an = null; }
    }
    const W = cv.width;
    const H = cv.height;
    // desenha o vídeo v preenchendo o retângulo (cover) ou cabendo nele (contain)
    const draw = (v, x, y, w, hh, mode, round, border) => {
      if (!v || !v.videoWidth) { c2.fillStyle = '#1b1f27'; c2.fillRect(x, y, w, hh); return; }
      const vw = v.videoWidth;
      const vh = v.videoHeight;
      c2.save();
      const path = () => { c2.beginPath(); const r = round ? Math.min(w, hh) * (round >= 1 ? 0.5 : round / 2) : 0; if (c2.roundRect) c2.roundRect(x, y, w, hh, r); else c2.rect(x, y, w, hh); };
      path();
      c2.clip();
      if (mode === 'contain') {
        const k = Math.min(w / vw, hh / vh);
        c2.fillStyle = '#000'; c2.fillRect(x, y, w, hh);
        c2.drawImage(v, x + (w - vw * k) / 2, y + (hh - vh * k) / 2, vw * k, vh * k);
      } else {
        const k = Math.max(w / vw, hh / vh);
        const sw = w / k;
        const sh = hh / k;
        c2.drawImage(v, (vw - sw) / 2, (vh - sh) / 2, sw, sh, x, y, w, hh);
      }
      c2.restore();
      if (border) { path(); c2.lineWidth = border * Math.min(w, hh); c2.strokeStyle = '#fff'; c2.stroke(); }
    };
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (hidden) return;
      c2.fillStyle = '#000';
      c2.fillRect(0, 0, W, H);
      if (react) {
        const parts = react.front === 'cam' ? ['content', 'cam'] : ['cam', 'content'];
        for (const k of parts) {
          const r = react[k];
          const st = k === 'cam' ? react.camStyle || {} : react.contentStyle || {};
          draw(k === 'cam' ? cam : scr, r.x * W, r.y * H, r.w * W, r.h * H, 'cover', st.radius, st.border);
        }
      } else if (scr) {
        draw(scr, 0, 0, W, H, 'contain');
        if (cam) { const s = Math.min(W, H) * 0.28; draw(cam, W - s - W * 0.03, H - s - H * 0.05, s, s, 'cover', 1, 0.03); }
      } else draw(cam, 0, 0, W, H, 'cover');
      if (an) {
        an.getByteTimeDomainData(buf);
        let peak = 0;
        for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i] - 128) / 128);
        meter.firstChild.style.width = Math.min(100, peak * 140) + '%';
        meter.classList.toggle('hot', peak > 0.9);
      }
    };
    frame();
    const api = {
      setRecording: (on) => { label.textContent = on ? 'AO VIVO — isto é o que está sendo gravado' : 'Prévia'; box.classList.toggle('on', on); },
      close: () => {
        cancelAnimationFrame(raf);
        box.remove();
        [scr, cam].forEach((v) => { if (v) v.srcObject = null; });
        if (an) an.ctxRef.close().catch(() => {});
        if (pendingLive === api) pendingLive = null;
      },
    };
    pendingLive = api;
    return api;
  }

  T.livePreview = livePreview; // usado nos testes

  function cleanupRec() {
    if (pendingLive) { pendingLive.close(); pendingLive = null; }
    if (!rec) return;
    clearInterval(rec.timer);
    rec.bar.remove();
    if (rec.live) rec.live.close();
    rec.streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    try { rec.ac.close(); } catch (e) { /* ignora */ }
    rec = null;
    App.emit('recording');
  }

  T.stopRecording = async () => {
    if (!rec || rec.stopping) return;
    rec.stopping = true;
    const r = rec;
    if (App.playing) App.play(false);
    r.recs.forEach((x) => { if (x.mr.state !== 'inactive') x.mr.stop(); });
    await Promise.all(r.recs.map((x) => x.stopped));
    await Promise.all(r.recs.flatMap((x) => x.pending));
    const files = [];
    for (const x of r.recs) files.push({ role: x.role, path: await window.api.recClose(x.id) });
    cleanupRec();
    UI.toast('Gravação salva. Colocando na linha do tempo…');
    // coloca na linha do tempo
    const at = r.startAt;
    if (r.mode === 'react') {
      const content = files.find((f) => f.role === 'react-content');
      const cam = files.find((f) => f.role === 'react-cam');
      if (content && content.path && cam && cam.path) {
        try {
          const built = await App.react.build({ contentPath: content.path, camPath: cam.path, layout: r.layout, start: at, contentVolume: 0.8 });
          if (r.voice && built) built.cam.enhance = r.voice;
          UI.toast('React pronto! Troque o layout em Modelos › React.');
        } catch (e) { UI.toast('Não consegui montar o React: ' + e.message, 'error', 6000); }
        return;
      }
    }
    for (const f of files) {
      if (!f.path) continue;
      let trackId;
      if (f.role === 'voice') {
        let tr = App.project.tracks.find((t) => t.type === 'audio' && t.name === 'Narração');
        if (!tr) { App.checkpoint(); tr = App.addTrack('audio'); tr.name = 'Narração'; }
        trackId = tr.id;
      }
      if (f.role === 'pip') {
        trackId = App.addTrack('video').id;
      }
      const [fm] = await App.importFiles([f.path], { start: at, trackId });
      // sua voz (webcam com microfone ou narração) já entra tratada
      if (r.voice && fm && (f.role === 'voice' || f.role === 'cam')) {
        const vc = App.project.clips.find((x) => x.mediaId === fm.id && Math.abs(x.start - at) < 0.05);
        if (vc) vc.enhance = r.voice;
      }
      if (f.role === 'pip') {
        const c = App.project.clips.find((x) => x.trackId === trackId);
        if (c) {
          App.checkpoint();
          const W = App.project.settings.width;
          const H = App.project.settings.height;
          const m = App.media(c.mediaId);
          const b = G.baseSize(c, m, W, H);
          Object.assign(c.transform, { scale: 0.28, radius: 1, border: 0.03, borderColor: '#ffffff' });
          const s = Math.min(b.w, b.h) * 0.28;
          c.crop = { l: (1 - (m.height / m.width)) / 2, r: (1 - (m.height / m.width)) / 2, t: 0, b: 0 };
          const cs = G.baseSize(c, m, W, H);
          const w = cs.w * 0.28;
          const hh = cs.h * 0.28;
          void s;
          c.transform.x = (W / 2 - w / 2 - W * 0.03) / W;
          c.transform.y = (H / 2 - hh / 2 - H * 0.05) / H;
          App.emit('change', { structural: true });
        }
      }
    }
  };
})();
