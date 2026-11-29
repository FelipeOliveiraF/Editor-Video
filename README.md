# Editor de Vídeo

Editor de vídeo para Windows, feito com Electron + FFmpeg.

## Usar
- **Instalar:** `dist\Editor de Vídeo Setup 1.0.0.exe`
- **Sem instalar:** `dist\EditorDeVideo-Portatil-1.0.0.exe`

## Desenvolver
```
npm install
npm start        # abre o app em modo desenvolvimento (F12 abre as ferramentas do Chromium)
npm run dist     # gera o instalador e a versão portátil em dist\
```

## Estrutura
- `main.js`: janela, diálogos de arquivo, miniaturas, formas de onda, prévias leves e exportação (FFmpeg)
- `exporter.js`: monta o comando do FFmpeg a partir do projeto
- `src/js/geometry.js`: cálculos de posição e filtros usados pela prévia e pela exportação (garante que fiquem iguais)
- `src/js/state.js`: modelo do projeto, desfazer/refazer e operações de edição
- `src/js/preview.js`: prévia em tempo real (canvas), texto e arrastar na tela
- `src/js/timeline.js`: linha do tempo
- `src/js/media.js`: biblioteca de mídia, textos, efeitos e cores
- `src/js/inspector.js`: painel de propriedades
- `src/js/export.js`: janela de exportação
- `src/js/app.js`: barra superior, atalhos, abrir/salvar e recuperação automática

Projetos são salvos como `.vedproj` (JSON que guarda os caminhos dos arquivos originais).
