# Formato do projeto (.vedproj) e modo linha de comando

Este documento descreve como um projeto do editor é guardado e como gerar vídeos sem abrir a janela.
Serve para montar roteiros de edição ("steering"): um assistente ou um script pode escrever o `.vedproj`
e o editor exporta o vídeo exatamente como a prévia mostra.

## Modo linha de comando

```
npm start -- --render projeto.vedproj --out video.mp4 [opções]
"Editor de Vídeo.exe" --render projeto.vedproj --out video.mp4 [opções]
```

| Opção | O que faz |
|---|---|
| `--formato mp4\|mov\|webm\|gif\|mp3\|wav` | Formato (padrão: extensão do `--out`) |
| `--qualidade 17..28` | CRF: 17 máxima, 20 alta (padrão), 23 boa, 28 leve |
| `--resolucao 720\|1080\|1440\|2160` | Lado menor do vídeo (padrão: o do projeto) |
| `--gpu` | Usa a placa de vídeo (NVIDIA/Intel/AMD) para codificar; volta ao processador se falhar |
| `--loudnorm` | Volume padrão do YouTube (-14 LUFS) |
| `--cortar-silencios [leve\|normal\|forte]` | Remove pausas da fala antes de exportar |
| `--legendas [karaoke\|box\|word\|classic]` | Transcreve (whisper.cpp, local) e cria legendas animadas |
| `--idioma pt\|en\|es\|auto` | Idioma da fala para `--legendas` (padrão `pt`) |
| `--srt` | Salva também `video.srt` ao lado do vídeo |
| `--salvar` | Grava no `.vedproj` as mudanças feitas (cortes, legendas) |
| `--quadros 1,5.5,10` | Em vez de exportar, salva quadros da prévia em PNG (`--out pasta/quadro.png` → `quadro-1.png`…) |
| `--manter-temp` | Não apaga a pasta temporária da exportação (para investigar erros) |

O processo termina com código 0 em caso de sucesso e imprime `Pronto: caminho`.

## Estrutura geral

```jsonc
{
  "version": 1,
  "name": "Meu vídeo",
  "settings": { "width": 1920, "height": 1080, "fps": 30, "background": "#000000", "aspect": "16:9", "magnetic": true },
  "media":  [ /* arquivos usados */ ],
  "tracks": [ /* faixas, de cima para baixo */ ],
  "clips":  [ /* clipes */ ],
  "markers": [ { "id": "m1", "t": 0, "label": "Introdução" } ],   // viram capítulos do YouTube
  "range": null,                                                  // ou { "in": 10, "out": 40 } (trecho I/O)
  "audio": { "duck": true, "duckLevel": 0.3 }                     // abaixa a música quando há fala
}
```

Todos os tempos são em **segundos**. Posições `x`/`y` de transform são frações do quadro a partir do centro
(`0` = centro, `0.25` = um quarto da largura para a direita). Em textos, `x`/`y` são de `0` a `1` a partir do canto
superior esquerdo.

### Mídia

```json
{ "id": "m1", "path": "C:/videos/gravacao.mp4", "name": "gravacao.mp4", "type": "video",
  "duration": 312.4, "width": 1920, "height": 1080, "fps": 30, "hasAudio": true }
```
`type`: `video`, `audio` ou `image`. Ao abrir o projeto no editor, os dados são conferidos de novo.
Depois de transcrever, a mídia ganha `transcript: { lang, model, words: [{ w, s, e }] }` (tempos do arquivo).

### Faixas

```json
{ "id": "t1", "type": "video", "name": "Vídeo 1", "muted": false, "hidden": false }
{ "id": "t2", "type": "audio", "name": "Música", "role": "music" }
```
A ordem do array é a ordem da tela: a primeira faixa de vídeo fica **por cima** das outras.
`role: "music"` marca a faixa como música (é abaixada quando alguém fala, se `audio.duck` estiver ligado).
A faixa de legendas automáticas tem `captions: true`.

### Clipes (campos comuns)

```jsonc
{
  "id": "c1", "kind": "video",          // video | image | audio | text | color
  "trackId": "t1", "mediaId": "m1",
  "start": 0,                            // onde começa na linha do tempo
  "duration": 12.5,                      // quanto dura na linha do tempo
  "in": 3.0,                             // de onde começa dentro do arquivo
  "speed": 1, "volume": 1, "muted": false,
  "fadeIn": 0, "fadeOut": 0,
  "enhance": false,                      // "Melhorar voz": tira ruído, comprime e dá clareza
  "transform": { "x": 0, "y": 0, "scale": 1, "rotation": 0, "opacity": 1, "flipH": false, "flipV": false,
                 "fit": "contain",       // contain | cover | blur (fundo desfocado)
                 "radius": 0, "border": 0, "borderColor": "#ffffff" },   // cantos arredondados e borda (0..1)
  "filters": { "brightness": 0, "contrast": 1, "saturation": 1, "sepia": 0, "hue": 0, "blur": 0 },
  "crop": { "l": 0, "t": 0, "r": 0, "b": 0 },                          // fração cortada de cada lado
  "chroma": { "enabled": false, "color": "#00ff00", "similarity": 0.3, "blend": 0.1 },
  "lut": null,                           // ou { "path": "C:/luts/filme.cube", "name": "filme.cube" }
  "keyframes": {},                       // animações (abaixo)
  "transition": null                     // transição na ENTRADA do clipe (abaixo)
}
```
Clipe de cor: `kind: "color"` com `"color": "#1e3a8a"`.

### Keyframes (animação)

Propriedades animáveis: `scale`, `x`, `y`, `rotation`, `opacity`, `volume`.
Tempo `t` relativo ao início do clipe; `e` é a suavização (`ease` padrão, ou `linear`).

```json
"keyframes": { "scale": [ { "t": 0, "v": 1 }, { "t": 6, "v": 1.2 } ],
               "volume": [ { "t": 0, "v": 1 }, { "t": 2, "v": 0.2, "e": "linear" } ] }
```

### Transições

Ficam no clipe **que entra** e misturam com o clipe encostado antes dele na mesma faixa
(o anterior continua passando durante a transição):

```json
"transition": { "type": "fade", "duration": 0.6 }
```
Tipos: `fade`, `black`, `white`, `slideleft`, `slideright`, `slideup`, `slidedown`,
`wipeleft`, `wiperight`, `wipeup`, `wipedown`, `zoom`, `circle`.

### Textos, legendas e modelos

```jsonc
{
  "kind": "text", "trackId": "t0", "start": 1, "duration": 3,
  "text": {
    "content": "Meu título", "font": "Arial Black", "size": 120,   // tamanho em px num quadro de 1080 de altura
    "color": "#ffffff", "bold": false, "italic": false, "align": "center",
    "stroke": 6, "strokeColor": "#000000",
    "bg": false, "bgColor": "#000000", "bgOpacity": 0.6,
    "shadow": true, "shadowColor": "#000000", "shadowBlur": 10,
    "x": 0.5, "y": 0.5, "lineHeight": 1.2,
    "anim": { "in": "pop", "inDur": 0.5, "out": "fade", "outDur": 0.4 },
    "style": "plain"                     // plain | lower | subscribe | endcard (modelos gráficos)
  }
}
```
- Animações de entrada: `fade`, `slideup`, `slidedown`, `slideleft`, `slideright`, `pop`, `zoom`, `typewriter`, `words`.
  Saída: `fade`, `slidedown`, `slideup`, `pop`, `zoom`.
- **Legenda palavra a palavra**: `"caption": true`, `"words": [{ "w": "Olá", "s": 0, "e": 0.4 }, …]` (tempos relativos ao
  clipe; as palavras precisam formar o `content`), `"captionMode": "karaoke" | "word" | "reveal" | "plain"`,
  `"hlColor": "#ffd400"`, `"hlBox": true`, `"hlBoxColor": "#7c5cff"`.
- `style: "lower"`: faixa de nome (1ª linha = nome, 2ª = cargo). `subscribe`: botão "Inscreva-se" animado.
  `endcard`: tela final com espaços para os elementos do YouTube (use 20 s no fim do vídeo).

## Exemplo mínimo

```json
{
  "version": 1, "name": "Exemplo",
  "settings": { "width": 1920, "height": 1080, "fps": 30, "background": "#000000", "aspect": "16:9" },
  "media": [ { "id": "m1", "path": "C:/videos/fala.mp4", "name": "fala.mp4", "type": "video", "duration": 60, "width": 1920, "height": 1080, "hasAudio": true } ],
  "tracks": [ { "id": "tt", "type": "video", "name": "Textos" }, { "id": "tv", "type": "video", "name": "Vídeo" } ],
  "clips": [
    { "id": "c1", "kind": "video", "trackId": "tv", "mediaId": "m1", "start": 0, "duration": 60, "in": 0,
      "keyframes": { "scale": [ { "t": 0, "v": 1 }, { "t": 60, "v": 1.1 } ] } },
    { "id": "c2", "kind": "text", "trackId": "tt", "start": 0.5, "duration": 3,
      "text": { "content": "COMO EDITAR VÍDEOS", "font": "Impact", "size": 130, "y": 0.2, "stroke": 8, "anim": { "in": "pop" } } }
  ],
  "markers": [ { "id": "k1", "t": 0, "label": "Introdução" } ]
}
```
Campos que faltarem recebem os valores padrão ao abrir.

```
npm start -- --render exemplo.vedproj --out exemplo.mp4 --cortar-silencios --legendas karaoke --loudnorm --gpu
```
