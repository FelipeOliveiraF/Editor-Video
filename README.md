# Editor Felipe

Editor de vídeo para Windows, feito com Electron + FFmpeg, pensado para produzir vídeos de YouTube do começo ao fim.
Tudo roda no seu computador (inclusive a transcrição de fala).

## O que ele faz
- **Edição**: várias faixas, cortar/dividir, aparar, deslizar (slip) e rolar (roll) com Alt, linha do tempo magnética,
  seleção múltipla (Ctrl/Shift e laço), copiar/colar, velocidade, desfazer/refazer, salvamento automático.
- **Animação**: keyframes de tamanho, posição, rotação, opacidade e volume; movimentos prontos (Ken Burns, zoom de destaque, tremida).
- **Transições** entre clipes: dissolver, preto, branco, deslizar, cortina (wipe), zoom e círculo.
- **Visual**: filtros e presets, LUTs (.cube), chroma key (fundo verde/azul), recorte, picture-in-picture com cantos
  arredondados e borda, fundo desfocado para vídeos verticais.
- **Textos**: animações de entrada/saída, faixa de nome (lower third), botão "Inscreva-se", contagem, citações,
  abertura, encerramento e **tela final de 20 s**.
- **Fala**: transcrição local (whisper.cpp), **legendas automáticas palavra a palavra** (4 estilos), exportar .srt,
  **editar o vídeo apagando palavras** do texto, tirar "né/tipo/éé", **cortar silêncios** (estilo auto-editor).
- **Áudio**: tratamento de voz em 3 níveis (Leve, Padrão, Forte: tira ruído, iguala o volume, dá clareza), música abaixa sozinha quando há fala (ducking),
  volume padrão do YouTube (-14 LUFS), biblioteca de efeitos sonoros e músicas livres de direitos.
- **YouTube**: marcadores viram **capítulos** prontos para a descrição, **thumbnail** 1280×720, **Short 9:16** a partir de
  um trecho (I/O), área segura para Shorts.
- **Gravação**: tela, tela + webcam (já entra como PiP), webcam ou narração por cima do vídeo.
- **React**: grava a tela (o vídeo assistido) e a webcam ao mesmo tempo e monta sozinho em 6 layouts (clássico, clássico
  invertido, vídeo + você no canto, bolinha, lado a lado, Short 9:16). Também monta a partir de dois vídeos prontos.
  Troque o layout em Modelos › React.
- **Exportação**: MP4, MOV, WebM, GIF, MP3, WAV; até 4K; **placa de vídeo** (NVIDIA/Intel/AMD); **fila de exportação**;
  só o trecho marcado.
- **Linha de comando**: `--render projeto.vedproj --out video.mp4 --cortar-silencios --legendas karaoke --gpu`.
  Veja [docs/FORMATO-PROJETO.md](docs/FORMATO-PROJETO.md).

## Usar
Gere o instalador com `npm run dist` e use:
- **Instalar:** `dist/EditorFelipe-Instalador.exe`
- **Sem instalar:** `dist/EditorFelipe-Portatil.exe`

Na primeira vez que usar a transcrição, o editor baixa o whisper.cpp e o modelo de voz escolhido
(Rápido, 60 MB, ou Preciso, 190 MB).

## Desenvolver
```
npm install
npm start        # abre o app em modo desenvolvimento (F12 abre as ferramentas do Chromium)
npm run dist     # gera o instalador e a versão portátil em dist```

## Estrutura
- `main.js`: janela, arquivos, análise de áudio, transcrição, gravação, sons e exportação (FFmpeg); modo linha de comando
- `exporter.js`: monta o comando do FFmpeg a partir do projeto
- `src/js/geometry.js`: cálculos de posição, keyframes, transições e filtros usados pela prévia **e** pela exportação
- `src/js/render.js`: desenho de um quadro (prévia, textos, legendas e modelos gráficos)
- `src/js/state.js`: modelo do projeto, desfazer/refazer e operações de edição
- `src/js/preview.js`: prévia em tempo real e áudio da prévia
- `src/js/timeline.js`: linha do tempo
- `src/js/media.js`: painel da esquerda (mídia, texto, modelos, efeitos, sons, falas, cores)
- `src/js/inspector.js`: painel de propriedades
- `src/js/templates.js`: modelos prontos (abertura, inscreva-se, tela final…)
- `src/js/tools.js`: silêncios, transcrição, legendas, edição pelo texto, capítulos, Short, thumbnail e gravação
- `src/js/react.js`: modo React (layouts de vídeo + webcam, montar e trocar layout)
- `src/js/export.js`: janela e fila de exportação
- `src/js/app.js`: barra superior, atalhos, abrir/salvar, recuperação automática e modo linha de comando

Projetos são salvos como `.vedproj` (JSON que guarda os caminhos dos arquivos originais).

## Ideias e código que inspiraram
editly (transições e camadas), auto-editor (corte de silêncios), gl-transitions, OpenCut, Omniclip e whisper.cpp.
