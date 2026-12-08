'use strict';
// Monta o comando do FFmpeg a partir do projeto.
// Mídias (vídeo/foto/cor) viram cadeias de filtros; textos, legendas e modelos gráficos chegam
// prontos como sequências de imagens PNG desenhadas pela mesma função da prévia.
const G = require('./src/js/geometry');

const n = (v) => Number((+v).toFixed(4));
const even = G.even;

function atempoChain(speed) {
  const out = [];
  let s = speed;
  while (s > 2) { out.push('atempo=2'); s /= 2; }
  while (s < 0.5) { out.push('atempo=0.5'); s /= 0.5; }
  if (Math.abs(s - 1) > 1e-4) out.push(`atempo=${n(s)}`);
  return out;
}

function colorHex(c) {
  return '0x' + String(c || '#000000').replace('#', '').slice(0, 6);
}

const VOICE_FX = 'highpass=f=80,afftdn=nf=-25,acompressor=threshold=0.1:ratio=3:attack=10:release=200:makeup=1.6,equalizer=f=3000:t=q:w=1.2:g=3';

// job: { project, W, H, fps, crf, format, outPath, encoder, loudnorm,
//        graphics: { [trackId]: 'lista.txt' }, masks: { [clipId]: {mask, border} }, luts: { [clipId]: 'arquivo.cube' } }
function buildExportArgs(job) {
  const { project, W, H, fps, crf, format, outPath } = job;
  const graphics = job.graphics || {};
  const masks = job.masks || {};
  const luts = job.luts || {};
  const mediaById = Object.fromEntries(project.media.map((m) => [m.id, m]));
  const trackById = Object.fromEntries(project.tracks.map((t) => [t.id, t]));
  const clips = project.clips.filter((c) => c.duration > 0.01 && trackById[c.trackId]);
  const total = n(Math.max(0.1, ...clips.map((c) => c.start + c.duration)));
  const audioSet = (project.audio || {});

  const args = ['-y', '-hide_banner', '-nostdin'];
  const filters = [];
  let inputCount = 0;
  const inputOf = {};

  const addInput = (key, inArgs) => {
    if (inputOf[key] !== undefined) return inputOf[key];
    args.push(...inArgs);
    inputOf[key] = inputCount++;
    return inputOf[key];
  };

  // Entrada de um clipe de mídia, já cortada no trecho usado (com sobra para transição).
  function inputFor(clip, ext = 0) {
    const m = mediaById[clip.mediaId];
    if (clip.kind === 'video' || clip.kind === 'audio') {
      return addInput('c' + clip.id, ['-ss', String(n(clip.in || 0)), '-t', String(n((clip.duration + ext) * (clip.speed || 1) + 0.1)), '-i', m.path]);
    }
    if (clip.kind === 'image') {
      if (/\.gif$/i.test(m.path)) return addInput('c' + clip.id, ['-ignore_loop', '0', '-t', String(n(clip.duration + ext + 0.1)), '-i', m.path]);
      return addInput('c' + clip.id, ['-loop', '1', '-framerate', String(fps), '-t', String(n(clip.duration + ext + 0.1)), '-i', m.path]);
    }
    return null;
  }

  const wantVideo = format !== 'mp3';
  let k = 0;

  if (wantVideo) {
    filters.push(`color=c=${colorHex(project.settings.background)}:s=${W}x${H}:r=${fps}:d=${total},format=rgba[base]`);
    let last = 'base';
    const overlayOn = (label, x, y, enable) => {
      filters.push(`[${last}][${label}]overlay=x='${x}':y='${y}':eval=frame:eof_action=pass${enable ? `:enable='${enable}'` : ''}[o${k}]`);
      last = `o${k}`;
      k++;
    };

    // Faixas de vídeo: a primeira da lista fica por cima, então compomos de baixo para cima.
    const visualTracks = project.tracks.filter((t) => t.type === 'video').slice().reverse();
    for (const track of visualTracks) {
      if (track.hidden) continue;
      const tc = clips.filter((c) => c.trackId === track.id && c.kind !== 'audio' && c.kind !== 'text').sort((a, b) => a.start - b.start);
      for (const clip of tc) {
        if ((clip.kind === 'video' || clip.kind === 'image') && !mediaById[clip.mediaId]) continue;
        const ext = G.tailExt(clip, clips);
        const span = clip.duration + ext;
        const T = 't';
        const tr = G.transFF(clip, W, H, T);
        const media = mediaById[clip.mediaId];
        const tf = clip.transform || G.defaultTransform();
        const start = n(clip.start);
        const enable = `between(t,${start},${n(clip.start + span)})`;
        const Tl = `(t-${start})`; // tempo local no overlay

        if (clip.kind === 'color') {
          const chain = [`color=c=${colorHex(clip.color)}:s=${W}x${H}:r=${fps}:d=${n(span)}`, 'format=rgba'];
          appendAlpha(chain, clip, tr, T, 0, 0);
          chain.push(`setpts=PTS+${start}/TB`);
          filters.push(`${chain.join(',')}[v${k}]`);
          let x = '0';
          let y = '0';
          if (tr && tr.dx) x = tr.dx.replace(/\bt\b/g, Tl);
          if (tr && tr.dy) y = tr.dy.replace(/\bt\b/g, Tl);
          overlayOn(`v${k}`, x, y, enable);
          continue;
        }

        const idx = inputFor(clip, ext);
        // Cadeia comum: tempo, corte, chroma, LUT, filtros
        const pre = ['setpts=PTS-STARTPTS'];
        if (clip.kind === 'video' && (clip.speed || 1) !== 1) pre.push(`setpts=PTS/${n(clip.speed)}`);
        pre.push(`fps=${fps}`);
        if (ext > 0) pre.push(`tpad=stop_mode=clone:stop_duration=${n(ext + 0.2)}`);
        pre.push(`trim=duration=${n(span)}`);
        const { sw, sh, cw, ch } = G.srcSize(clip, media, W, H);
        if (G.hasCrop(clip.crop)) {
          const c = clip.crop;
          pre.push(`crop=w=${even(cw)}:h=${even(ch)}:x=${Math.round(sw * c.l)}:y=${Math.round(sh * c.t)}`);
        }
        pre.push('format=rgba');
        if (clip.chroma && clip.chroma.enabled) pre.push(`colorkey=${colorHex(clip.chroma.color)}:${n(clip.chroma.similarity)}:${n(clip.chroma.blend)}`);
        if (luts[clip.id]) pre.push(`lut3d=file=${luts[clip.id]}:interp=trilinear`);

        let srcLabel = `[${idx}:v]`;
        // Fundo desfocado (para vídeos verticais em tela deitada e vice-versa)
        if (tf.fit === 'blur') {
          const sk = k;
          filters.push(`${srcLabel}${pre.join(',')},split[s${sk}][sb${sk}]`);
          const cr = Math.max(W / cw, H / ch) * 1.08;
          const sigma = n(Math.max(W, H) / 40);
          const bg = [`scale=${even(cw * cr)}:${even(ch * cr)}`, `crop=${W}:${H}`, 'setsar=1', ...G.ffFilters(clip.filters, H), `gblur=sigma=${sigma}`, 'format=rgba'];
          appendAlpha(bg, clip, tr, T, 0, 0);
          bg.push(`setpts=PTS+${start}/TB`);
          filters.push(`[sb${sk}]${bg.join(',')}[bg${sk}]`);
          overlayOn(`bg${sk}`, '0', '0', enable);
          srcLabel = `[s${sk}]`;
          pre.length = 0;
          pre.push('null');
        }

        const chain = pre.slice();
        const ref = G.refSize(clip, media, W, H);
        chain.push(`scale=${ref.w}:${ref.h}`, 'setsar=1');
        if (tf.flipH) chain.push('hflip');
        if (tf.flipV) chain.push('vflip');
        // Filtros de cor depois de redimensionar (igual à prévia, que aplica no tamanho final)
        chain.push(...G.ffFilters(clip.filters, H), 'format=rgba');
        filters.push(`${srcLabel}${chain.join(',')}[p${k}]`);
        let cur = `p${k}`;

        // Cantos arredondados e borda (máscaras desenhadas pela prévia)
        if (masks[clip.id]) {
          const mk = masks[clip.id];
          if (mk.mask) {
            const mi = addInput('mask' + clip.id, ['-loop', '1', '-framerate', String(fps), '-t', String(n(span + 0.1)), '-i', mk.mask]);
            filters.push(`[${mi}:v]format=gray,scale=${ref.w}:${ref.h},trim=duration=${n(span)}[mk${k}]`);
            // multiplica a máscara pelo alfa que já existe (chroma key, PNG transparente)
            filters.push(`[${cur}]split[ms${k}][mc${k}]`, `[ms${k}]alphaextract[ma${k}]`, `[ma${k}][mk${k}]blend=all_mode=multiply[mm${k}]`, `[mc${k}][mm${k}]alphamerge[am${k}]`);
            cur = `am${k}`;
          }
          if (mk.border) {
            const bi = addInput('border' + clip.id, ['-loop', '1', '-framerate', String(fps), '-t', String(n(span + 0.1)), '-i', mk.border]);
            filters.push(`[${bi}:v]format=rgba,scale=${ref.w}:${ref.h}[bd${k}]`);
            filters.push(`[${cur}][bd${k}]overlay=0:0:shortest=1[ab${k}]`);
            cur = `ab${k}`;
          }
        }

        // Escala animada (keyframes e/ou transição de zoom)
        const post = [];
        const kfScale = G.hasKf(clip, 'scale');
        if (kfScale || (tr && tr.scaleMul)) {
          const sExpr = kfScale ? `(${G.kfExpr(clip, 'scale', tf.scale, T)})/${n(ref.s)}` : '1';
          const mul = tr && tr.scaleMul ? `*(${tr.scaleMul})` : '';
          post.push(`scale=w='max(2,trunc(${ref.w}*${sExpr}${mul}/2)*2)':h='max(2,trunc(${ref.h}*${sExpr}${mul}/2)*2)':eval=frame`);
        }
        // Rotação (fixa ou animada): a saída tem o tamanho da diagonal para nunca cortar
        const kfRot = G.hasKf(clip, 'rotation');
        if (kfRot || tf.rotation) {
          const diag = even(Math.hypot(ref.w, ref.h));
          const aExpr = kfRot ? `(${G.kfExpr(clip, 'rotation', tf.rotation, T)})*PI/180` : n((tf.rotation * Math.PI) / 180);
          post.push(`rotate=a='${aExpr}':c=none:ow=${diag}:oh=${diag}`);
        }
        // Posição no quadro (para as máscaras das transições usarem coordenadas do quadro)
        const xExpr = G.hasKf(clip, 'x') ? `${W / 2}+(${G.kfExpr(clip, 'x', tf.x, Tl)})*${W}` : String(n(W / 2 + tf.x * W));
        const yExpr = G.hasKf(clip, 'y') ? `${H / 2}+(${G.kfExpr(clip, 'y', tf.y, Tl)})*${H}` : String(n(H / 2 + tf.y * H));
        // Para as máscaras: posição do canto no instante 0
        const L0 = G.layout(clip, media, W, H, 0);
        let ow0 = L0.w;
        let oh0 = L0.h;
        if (kfRot || tf.rotation) { ow0 = oh0 = even(Math.hypot(ref.w, ref.h)); }
        const OX = n(L0.cx - ow0 / 2);
        const OY = n(L0.cy - oh0 / 2);
        post.push('format=rgba');
        appendAlpha(post, clip, tr, T, OX, OY);
        post.push(`setpts=PTS+${start}/TB`);
        filters.push(`[${cur}]${post.join(',')}[v${k}]`);

        let x = `${xExpr}-overlay_w/2`;
        let y = `${yExpr}-overlay_h/2`;
        if (tr && tr.dx) x += `+(${tr.dx.replace(/\bt\b/g, Tl)})`;
        if (tr && tr.dy) y += `+(${tr.dy.replace(/\bt\b/g, Tl)})`;
        overlayOn(`v${k}`, x, y, enable);
      }

      // Textos, legendas e modelos desta faixa: uma única sequência de imagens
      if (graphics[track.id]) {
        const gi = addInput('g' + track.id, ['-f', 'concat', '-safe', '0', '-i', graphics[track.id]]);
        filters.push(`[${gi}:v]fps=${fps},format=rgba,setpts=PTS-STARTPTS[gr${k}]`);
        filters.push(`[${last}][gr${k}]overlay=0:0:eof_action=pass[o${k}]`);
        last = `o${k}`;
        k++;
      }
    }
    filters.push(`[${last}]format=yuv420p[vout]`);
  }

  // Opacidade, fades e transição (canal alfa).
  function appendAlpha(chain, clip, tr, T, OX, OY) {
    const tf = clip.transform || G.defaultTransform();
    if (G.hasKf(clip, 'opacity')) {
      chain.push(`geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*clip(${G.kfExpr(clip, 'opacity', tf.opacity, 'T')},0,1)'`);
    } else {
      const opacity = tf.opacity === undefined ? 1 : tf.opacity;
      if (opacity < 1) chain.push(`colorchannelmixer=aa=${n(opacity)}`);
    }
    if (tr) {
      if (tr.tintFade) chain.push(tr.tintFade);
      chain.push(...tr.alphaFades);
      if (tr.maskA) {
        const cond = tr.maskA(OX, OY).replace(/\bt\b/g, 'T');
        chain.push(`geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*${cond}':enable='lt(t,${n(tr.D)})'`);
      }
    }
    if (clip.fadeIn > 0) chain.push(`fade=t=in:st=0:d=${n(clip.fadeIn)}:alpha=1`);
    if (clip.fadeOut > 0) chain.push(`fade=t=out:st=${n(Math.max(0, clip.duration - clip.fadeOut))}:d=${n(clip.fadeOut)}:alpha=1`);
  }

  // ---------- Áudio ----------
  // Cada clipe é ajustado (velocidade, volume/keyframes, fades, melhorar voz), atrasado até sua posição e mixado.
  const voice = [];
  const music = [];
  for (const clip of format === 'gif' ? [] : clips) {
    const track = trackById[clip.trackId];
    const m = mediaById[clip.mediaId];
    if (!m || track.muted || clip.muted) continue;
    if (!(clip.kind === 'audio' || (clip.kind === 'video' && m.hasAudio))) continue;
    const vol = clip.volume === undefined ? 1 : clip.volume;
    if (vol <= 0 && !G.hasKf(clip, 'volume')) continue;
    // Áudio acompanha a transição: o clipe anterior continua soando enquanto o próximo entra
    const ext = clip.kind === 'video' ? G.tailExt(clip, clips) : 0;
    const idx = inputFor(clip, ext);
    const span = clip.duration + ext;
    const chain = ['aformat=sample_rates=48000:channel_layouts=stereo', 'asetpts=PTS-STARTPTS'];
    chain.push(...atempoChain(clip.speed || 1));
    chain.push(`apad=whole_dur=${n(span)}`, `atrim=duration=${n(span)}`);
    if (clip.enhance) chain.push(VOICE_FX);
    if (G.hasKf(clip, 'volume')) chain.push(`volume='${G.kfExpr(clip, 'volume', vol, 't')}':eval=frame`);
    else if (vol !== 1) chain.push(`volume=${n(vol)}`);
    const trD = clip.kind === 'video' ? G.transDur(clip) : 0;
    const fin = Math.max(clip.fadeIn || 0, trD && G.prevAdjacent(clip, clips) ? trD : 0);
    if (fin > 0) chain.push(`afade=t=in:st=0:d=${n(fin)}`);
    if (ext > 0) chain.push(`afade=t=out:st=${n(clip.duration)}:d=${n(ext)}`);
    else if (clip.fadeOut > 0) chain.push(`afade=t=out:st=${n(Math.max(0, clip.duration - clip.fadeOut))}:d=${n(clip.fadeOut)}`);
    const ms = Math.round(clip.start * 1000);
    if (ms > 0) chain.push(`adelay=${ms}:all=1`);
    const label = `a${voice.length + music.length}`;
    filters.push(`[${idx}:a]${chain.join(',')}[${label}]`);
    (track.role === 'music' ? music : voice).push(label);
  }

  const finishAudio = (inLabel) => {
    const post = [];
    if (job.loudnorm) post.push('loudnorm=I=-14:TP=-1.5:LRA=11', 'aresample=48000');
    post.push('alimiter=limit=0.97:level=false');
    filters.push(`[${inLabel}]${post.join(',')}[aout]`);
  };

  if (format !== 'gif') {
    filters.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${total}[asil]`);
    if (!voice.length && !music.length) {
      finishAudio('asil');
    } else if (voice.length && music.length && audioSet.duck) {
      // Abaixa a música automaticamente quando há voz (sidechain)
      filters.push(`[asil]asplit=2[asil1][asil2]`);
      filters.push(`[asil1]${voice.map((l) => `[${l}]`).join('')}amix=inputs=${voice.length + 1}:duration=first:dropout_transition=0:normalize=0,asplit=2[vmix][vkey]`);
      filters.push(`[asil2]${music.map((l) => `[${l}]`).join('')}amix=inputs=${music.length + 1}:duration=first:dropout_transition=0:normalize=0[mmix]`);
      const ratio = n(Math.max(2, Math.min(20, 1 / Math.max(0.05, audioSet.duckLevel || 0.3) * 2)));
      filters.push(`[mmix][vkey]sidechaincompress=threshold=0.02:ratio=${ratio}:attack=40:release=500:makeup=1[mduck]`);
      filters.push(`[vmix][mduck]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[amixed]`);
      finishAudio('amixed');
    } else {
      const all = voice.concat(music);
      filters.push(`[asil]${all.map((l) => `[${l}]`).join('')}amix=inputs=${all.length + 1}:duration=first:dropout_transition=0:normalize=0[amixed]`);
      finishAudio('amixed');
    }
  }

  if (format === 'gif') {
    const gw = Math.min(W, 640);
    filters.push(`[vout]fps=${Math.min(fps, 15)},scale=${gw}:-1:flags=lanczos,split[g1][g2]`, '[g1]palettegen=stats_mode=diff[pal]', '[g2][pal]paletteuse=dither=bayer:bayer_scale=4[gout]');
  }

  args.push('-filter_complex_script', '__GRAPH__');

  const videoCodec = () => {
    const enc = job.encoder || 'libx264';
    if (enc === 'h264_nvenc') return ['-c:v', 'h264_nvenc', '-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-cq', String(crf + 2), '-b:v', '0', '-pix_fmt', 'yuv420p'];
    if (enc === 'h264_qsv') return ['-c:v', 'h264_qsv', '-global_quality', String(crf + 2), '-pix_fmt', 'nv12'];
    if (enc === 'h264_amf') return ['-c:v', 'h264_amf', '-rc', 'cqp', '-qp_i', String(crf), '-qp_p', String(crf + 2), '-pix_fmt', 'yuv420p'];
    return ['-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf), '-pix_fmt', 'yuv420p'];
  };

  if (format === 'mp3') {
    args.push('-map', '[aout]', '-c:a', 'libmp3lame', '-b:a', '320k');
  } else if (format === 'wav') {
    args.push('-map', '[aout]', '-c:a', 'pcm_s16le');
  } else if (format === 'gif') {
    args.push('-map', '[gout]', '-loop', '0');
  } else if (format === 'webm') {
    args.push('-map', '[vout]', '-map', '[aout]', '-c:v', 'libvpx-vp9', '-crf', String(crf + 8), '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4', '-r', String(fps), '-c:a', 'libopus', '-b:a', '160k');
  } else if (format === 'mov') {
    args.push('-map', '[vout]', '-map', '[aout]', ...videoCodec(), '-r', String(fps), '-c:a', 'aac', '-b:a', '256k');
  } else {
    args.push('-map', '[vout]', '-map', '[aout]', ...videoCodec(), '-r', String(fps), '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart');
  }
  args.push('-t', String(total), '-progress', 'pipe:1', '-nostats', outPath);

  return { args, graph: filters.join(';\n'), total };
}

module.exports = { buildExportArgs, VOICE_FX };
