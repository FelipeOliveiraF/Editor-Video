'use strict';
// Monta o comando do FFmpeg a partir do projeto.
const G = require('./src/js/geometry');

const n = (v) => Number((+v).toFixed(4));
const even = (v) => Math.max(2, Math.round(v / 2) * 2);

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

function buildExportArgs(job) {
  const { project, W, H, fps, crf, format, outPath, textFiles } = job;
  const mediaById = Object.fromEntries(project.media.map((m) => [m.id, m]));
  const trackById = Object.fromEntries(project.tracks.map((t) => [t.id, t]));
  const clips = project.clips.filter((c) => c.duration > 0.01 && trackById[c.trackId]);
  const total = n(Math.max(0.1, ...clips.map((c) => c.start + c.duration)));

  const args = ['-y', '-hide_banner', '-nostdin'];
  const filters = [];
  let inputCount = 0;
  const inputOf = {};

  // Cada clipe que usa um arquivo vira uma entrada do FFmpeg, já cortada no trecho usado.
  function inputFor(clip) {
    if (inputOf[clip.id] !== undefined) return inputOf[clip.id];
    const m = mediaById[clip.mediaId];
    if (clip.kind === 'video' || clip.kind === 'audio') {
      args.push('-ss', String(n(clip.in || 0)), '-t', String(n(clip.duration * (clip.speed || 1) + 0.05)), '-i', m.path);
    } else if (clip.kind === 'image') {
      if (/\.gif$/i.test(m.path)) args.push('-ignore_loop', '0', '-t', String(n(clip.duration + 0.05)), '-i', m.path);
      else args.push('-loop', '1', '-framerate', String(fps), '-t', String(n(clip.duration + 0.05)), '-i', m.path);
    } else if (clip.kind === 'text') {
      args.push('-loop', '1', '-framerate', String(fps), '-t', String(n(clip.duration + 0.05)), '-i', textFiles[clip.id]);
    }
    inputOf[clip.id] = inputCount++;
    return inputOf[clip.id];
  }

  const wantVideo = format !== 'mp3';

  if (wantVideo) {
    filters.push(`color=c=${colorHex(project.settings.background)}:s=${W}x${H}:r=${fps}:d=${total},format=rgba[base]`);
    let last = 'base';
    let k = 0;
    // Faixas de vídeo: a primeira da lista fica por cima, então compomos de baixo para cima.
    const visualTracks = project.tracks.filter((t) => t.type === 'video').slice().reverse();
    for (const track of visualTracks) {
      if (track.hidden) continue;
      const tc = clips.filter((c) => c.trackId === track.id && c.kind !== 'audio').sort((a, b) => a.start - b.start);
      for (const clip of tc) {
        const t = clip.transform || G.defaultTransform();
        const chain = [];
        let src;
        if (clip.kind === 'color') {
          src = '';
          chain.push(`color=c=${colorHex(clip.color)}:s=${W}x${H}:r=${fps}:d=${n(clip.duration)}`);
        } else {
          if ((clip.kind === 'video' || clip.kind === 'image') && !mediaById[clip.mediaId]) continue;
          src = `[${inputFor(clip)}:v]`;
          chain.push('setpts=PTS-STARTPTS');
          if (clip.kind === 'video' && (clip.speed || 1) !== 1) chain.push(`setpts=PTS/${n(clip.speed)}`);
          chain.push(`fps=${fps}`);
        }
        chain.push(`trim=duration=${n(clip.duration)}`);

        let ow = W;
        let oh = H;
        let ox = 0;
        let oy = 0;
        if (clip.kind === 'video' || clip.kind === 'image') {
          const L = G.layout(clip, mediaById[clip.mediaId], W, H);
          const w = even(L.w);
          const h = even(L.h);
          chain.push(`scale=${w}:${h}`, 'setsar=1');
          if (t.flipH) chain.push('hflip');
          if (t.flipV) chain.push('vflip');
          chain.push(...G.ffFilters(clip.filters, H));
          chain.push('format=rgba');
          ow = w;
          oh = h;
          if (L.rotation) {
            const a = (L.rotation * Math.PI) / 180;
            ow = even(Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a)));
            oh = even(Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a)));
            chain.push(`rotate=${n(a)}:c=none:ow=${ow}:oh=${oh}`);
          }
          ox = Math.round(L.cx - ow / 2);
          oy = Math.round(L.cy - oh / 2);
        } else {
          chain.push('format=rgba');
        }
        const opacity = t.opacity === undefined ? 1 : t.opacity;
        if (opacity < 1) chain.push(`colorchannelmixer=aa=${n(opacity)}`);
        if (clip.fadeIn > 0) chain.push(`fade=t=in:st=0:d=${n(clip.fadeIn)}:alpha=1`);
        if (clip.fadeOut > 0) chain.push(`fade=t=out:st=${n(Math.max(0, clip.duration - clip.fadeOut))}:d=${n(clip.fadeOut)}:alpha=1`);
        chain.push(`setpts=PTS+${n(clip.start)}/TB`);
        filters.push(`${src}${chain.join(',')}[v${k}]`);
        const end = n(clip.start + clip.duration);
        filters.push(`[${last}][v${k}]overlay=x=${ox}:y=${oy}:eof_action=pass:enable='between(t,${n(clip.start)},${end})'[o${k}]`);
        last = `o${k}`;
        k++;
      }
    }
    filters.push(`[${last}]format=yuv420p[vout]`);
  }

  // Áudio: cada clipe é ajustado (velocidade, volume, fades), atrasado até sua posição e mixado.
  const aLabels = [];
  for (const clip of format === 'gif' ? [] : clips) {
    const track = trackById[clip.trackId];
    const m = mediaById[clip.mediaId];
    if (!m || track.muted || clip.muted) continue;
    if (!(clip.kind === 'audio' || (clip.kind === 'video' && m.hasAudio))) continue;
    if ((clip.volume === undefined ? 1 : clip.volume) <= 0) continue;
    const idx = inputFor(clip);
    const chain = ['aformat=sample_rates=48000:channel_layouts=stereo', 'asetpts=PTS-STARTPTS'];
    chain.push(...atempoChain(clip.speed || 1));
    chain.push(`atrim=duration=${n(clip.duration)}`);
    if ((clip.volume === undefined ? 1 : clip.volume) !== 1) chain.push(`volume=${n(clip.volume)}`);
    if (clip.fadeIn > 0) chain.push(`afade=t=in:st=0:d=${n(clip.fadeIn)}`);
    if (clip.fadeOut > 0) chain.push(`afade=t=out:st=${n(Math.max(0, clip.duration - clip.fadeOut))}:d=${n(clip.fadeOut)}`);
    const ms = Math.round(clip.start * 1000);
    if (ms > 0) chain.push(`adelay=${ms}:all=1`);
    const label = `a${aLabels.length}`;
    filters.push(`[${idx}:a]${chain.join(',')}[${label}]`);
    aLabels.push(label);
  }
  if (format !== 'gif') filters.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${total}[asil]`);
  if (format === 'gif') {
    // sem áudio
  } else if (aLabels.length) {
    filters.push(`[asil]${aLabels.map((l) => `[${l}]`).join('')}amix=inputs=${aLabels.length + 1}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.98[aout]`);
  } else {
    filters.push('[asil]anull[aout]');
  }

  if (format === 'gif') {
    // Remove o último rótulo de vídeo e gera paleta para um GIF bonito
    const gw = Math.min(W, 640);
    filters.push(`[vout]fps=${Math.min(fps, 15)},scale=${gw}:-1:flags=lanczos,split[g1][g2]`, '[g1]palettegen=stats_mode=diff[pal]', '[g2][pal]paletteuse=dither=bayer:bayer_scale=4[gout]');
  }

  args.push('-filter_complex_script', '__GRAPH__');

  if (format === 'mp3') {
    args.push('-map', '[aout]', '-c:a', 'libmp3lame', '-b:a', '320k');
  } else if (format === 'gif') {
    args.push('-map', '[gout]', '-loop', '0');
  } else if (format === 'webm') {
    args.push('-map', '[vout]', '-map', '[aout]', '-c:v', 'libvpx-vp9', '-crf', String(crf + 8), '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4', '-r', String(fps), '-c:a', 'libopus', '-b:a', '160k');
  } else if (format === 'mov') {
    args.push('-map', '[vout]', '-map', '[aout]', '-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-r', String(fps), '-c:a', 'aac', '-b:a', '256k');
  } else {
    args.push('-map', '[vout]', '-map', '[aout]', '-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-r', String(fps), '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart');
  }
  args.push('-t', String(total), '-progress', 'pipe:1', '-nostats', outPath);

  return { args, graph: filters.join(';\n'), total };
}

module.exports = { buildExportArgs };
