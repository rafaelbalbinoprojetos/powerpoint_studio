# Estúdio Motion · Vídeo

Transforma a narração, o roteiro e as sketchnotes de uma obra do TUDO EM 1 MINUTO em um vídeo com cara de produção profissional:
- tipografia animada;
- capítulos com barra de progresso;
- legendas karaokê com o texto exato do roteiro;
- quadros em cartão de papel com câmera viva;
- cenas de impacto, citações, números, elenco e CTA.

## Como funciona

```
projeto.json (direção)  ─┐
quadros.json (recortes) ─┼─► tools/prepare.py ─► build/  ─► studio/index.html  (prévia ao vivo, com áudio)
roteiro + transcrição   ─┘                                └► tools/render.py   (MP4 1080p, áudio -14 LUFS)
```

- **`studio/`**: o player. Todas as animações ficam numa única timeline GSAP pausada, e o tempo vem de fora.
  - A prévia segue o áudio.
  - O render pede cada quadro pelo tempo (`__studio.seek(t)`).
  - Os dois mostram exatamente a mesma imagem.
- **`tools/prepare.py`**:
  - alinha o texto do roteiro aos tempos do Whisper, para a legenda sair escrita certo;
  - resolve as âncoras das cenas;
  - recorta, amplia e trata os quadros;
  - gera os fundos desfocados e o grão de filme.
- **`tools/render.py`**: Chrome headless em 4 processos, com os quadros indo direto para o FFmpeg. São cerca de 16 quadros por segundo, ou uns 17 minutos para 9 minutos de vídeo.
- **`tools/detect_panels.py`**: detector automático de quadros. Hoje erra parte dos recortes, então os quadros do tlou2 foram marcados à mão em `quadros.json`.

## Comandos

```powershell
cd video
.venv\Scripts\python tools\prepare.py projetos\tlou2
.venv\Scripts\python tools\render.py projetos\tlou2 --fotos 12,45,90     # capturas para conferir
.venv\Scripts\python tools\render.py projetos\tlou2 --de 80 --ate 140    # só um trecho
.venv\Scripts\python tools\render.py projetos\tlou2 --previa             # 540p, rápido
.venv\Scripts\python tools\render.py projetos\tlou2                      # final 1080p
```

**Prévia ao vivo:** abra `studio/index.html` no Chrome.
- Por padrão abre o tlou2. Para outro projeto, use `?p=../projetos/<nome>/build`.
- Espaço toca e pausa. A lista de cenas pula direto para qualquer cena.
- `&t=120` abre no segundo 120.

## A direção (`projeto.json`)

Cada cena tem `t` (início) e `tipo`. O `t` pode ser:
- **segundos:** `20.4`;
- **âncora no texto falado:** `"Joel é morto@61"`. É a primeira vez que a frase aparece no roteiro a partir de ~61 s. Se a narração for regravada, as cenas se reposicionam sozinhas.

| tipo | uso | campos principais |
|---|---|---|
| `quadro` | cartão com o quadro + texto ao lado | `quadro`, `lado` (esq/dir/centro), `kicker`, `titulo`, ou `nome` + `funcao` |
| `cheio` | quadro em tela cheia | `quadro`, `zoom` (in/out/lento/esq/dir), `titulo`, `tremor`, `escurece` |
| `impacto` | frase de efeito em tela | `linhas: [{txt, at, grande, racha}]`, `fundo`, `tremor`, `congela`, `gira` |
| `titulo` | abertura com o nome da obra | `titulo`, `sub`, `fundo` |
| `capitulo` | cartela de capítulo | `num`, `nome`, `sub`, `fundo` |
| `dia` | carimbo "DIA 1" | `num`, `fundo` |
| `duo` | dois quadros lado a lado | `quadros`, `rotulos`, `titulo` |
| `lista` | itens que entram no tempo da fala | `estilo` (cards/tags/palavras), `itens: [{txt, at, quadro}]` |
| `elenco` | personagens / pessoas | `cards: [{quadro, nome, sub, at}]`, `titulo` |
| `citacao` | frase entre aspas | `txt`, `autor`, `fundo` |
| `numero` | número que conta ou destaque | `valor`, `sufixo`, `at_valor`, ou `texto`; `rotulo` |
| `versus` | contraste A × B | `a`, `b`, `at_b`, `risca_a` |
| `cta` | like / inscreva-se / sino | `at_inscreve`, `at_sino` |
| `proximos` | próximos vídeos | `cards: [{txt, at}]` |
| `fim` | encerramento | `txt` |

Outros campos:
- **Transições** (`transicao`): `corte`, `fade`, `flash`, `empurra`, `whip`, `zoom`, `desliza`. Cada tipo tem uma padrão.
- **Tom de cor** (`tom`): `frio`, `quente`, `sangue`.
- **Destaque no texto:** `*assim*` fica na cor de acento.

## Próximos passos

1. **Diretor automático:** o Claude recebe roteiro, tempos e quadros e devolve o `projeto.json`. Este arquivo foi escrito à mão, mas no mesmo formato.
2. **Detecção de quadros mais confiável:** dá para pedir as caixas ao próprio Claude por visão, ou ao GPT na hora de gerar a grade.
3. **Trilha sonora e efeitos:** whoosh nas transições, impacto nos tremores, cama musical com ducking.
4. **Integração com o backend do TUDO EM 1 MINUTO:** virar uma "fonte visual" a mais na etapa Claude.
5. **Formato vertical:** um layout 9:16 para Shorts.
