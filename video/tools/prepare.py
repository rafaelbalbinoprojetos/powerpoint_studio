"""
prepare.py: prepara um projeto do Studio para o player e o render.

Lê  projetos/<nome>/projeto.json  (direção: capítulos e cenas)
    projetos/<nome>/quadros.json  (recortes das páginas de sketchnote)
Gera projetos/<nome>/build/
    quadros/<id>.jpg     quadro ampliado e nitidez ajustada
    quadros/<id>_bg.jpg  versão desfocada e escura para o fundo
    grao/0..5.png        textura de grão de filme
    audio.<ext>          narração
    data.js              window.PROJETO = {...} (cenas com tempos resolvidos e legendas)

Uso: python prepare.py projetos/tlou2
"""
import json, re, sys, shutil, unicodedata, difflib
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter, ImageEnhance, ImageOps

ESCALA = 4            # ampliação dos quadros
BG_LARG = 960         # largura do fundo desfocado


# ---------------------------------------------------------------- texto
def norm(w):
    w = unicodedata.normalize('NFKD', w.lower())
    w = ''.join(c for c in w if not unicodedata.combining(c))
    return re.sub(r'[^a-z0-9]', '', w)


def palavras_do_roteiro(texto):
    """Remove marcações [assim] e devolve as palavras na ordem, com a pontuação colada."""
    texto = re.sub(r'\[[^\]]*\]', ' ', texto)
    texto = texto.replace('—', ' — ').replace('…', '… ')
    out = []
    for w in texto.split():
        if norm(w) or w in ('—',):
            out.append(w)
    # junta travessão solto à palavra anterior
    res = []
    for w in out:
        if w == '—' and res:
            res[-1] += ' —'
        else:
            res.append(w)
    return res


def alinhar(roteiro, whisper):
    """Atribui tempos (do Whisper) às palavras do roteiro. Devolve [{w,s,e}]."""
    a = [norm(w) for w in roteiro]
    b = [norm(x['word']) for x in whisper]
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    t = [None] * len(roteiro)
    for op, i0, i1, j0, j1 in sm.get_opcodes():
        if op == 'equal':
            for k in range(i1 - i0):
                t[i0 + k] = (whisper[j0 + k]['start'], whisper[j0 + k]['end'])
        elif op == 'replace':
            s, e = whisper[j0]['start'], whisper[j1 - 1]['end']
            n = i1 - i0
            for k in range(n):
                t[i0 + k] = (s + (e - s) * k / n, s + (e - s) * (k + 1) / n)
    # interpola palavras sem tempo (inseridas no roteiro e ausentes no áudio)
    i = 0
    while i < len(t):
        if t[i] is None:
            j = i
            while j < len(t) and t[j] is None: j += 1
            s = t[i - 1][1] if i > 0 else 0.0
            e = t[j][0] if j < len(t) else s + 0.3 * (j - i)
            n = j - i
            for k in range(n):
                t[i + k] = (s + (e - s) * k / n, s + (e - s) * (k + 1) / n)
            i = j
        else:
            i += 1
    return [{'w': w, 's': round(s, 3), 'e': round(max(e, s + 0.05), 3)} for w, (s, e) in zip(roteiro, t)]


def blocos_de_legenda(pal, max_pal=7, max_car=38):
    """Agrupa palavras em blocos curtos: quebra em pontuação forte, pausas e limites de tamanho."""
    blocos, cur = [], []
    for i, p in enumerate(pal):
        cur.append(p)
        txt = ' '.join(x['w'] for x in cur)
        prox = pal[i + 1] if i + 1 < len(pal) else None
        pausa = prox and prox['s'] - p['e'] > 0.45
        forte = re.search(r'[.!?…:]["”]?$', p['w'])
        media = re.search(r'[,;—]$', p['w']) and len(cur) >= 3
        if not prox or forte or pausa or media or len(cur) >= max_pal or len(txt) >= max_car:
            blocos.append(cur); cur = []
    out = []
    for k, b in enumerate(blocos):
        s, e = b[0]['s'], b[-1]['e']
        prox_s = blocos[k + 1][0]['s'] if k + 1 < len(blocos) else e + 1.0
        e = min(max(e + 0.25, s + 0.8), prox_s)    # segura a legenda um pouco após a última palavra
        out.append({'s': round(s, 3), 'e': round(e, 3), 'p': [{'w': x['w'], 's': x['s']} for x in b]})
    return out


# ---------------------------------------------------------------- tempos das cenas
def resolver_tempo(v, pal):
    """Número = segundos. Texto "frase@dica" = início da primeira ocorrência da frase a partir da dica."""
    if isinstance(v, (int, float)):
        return float(v)
    frase, _, dica = v.partition('@')
    alvo = [norm(x) for x in frase.split() if norm(x)]
    dica = float(dica or 0) - 1.0
    for i in range(len(pal) - len(alvo) + 1):
        if pal[i]['s'] < dica: continue
        if [norm(pal[i + k]['w']) for k in range(len(alvo))] == alvo:
            return pal[i]['s']
    raise ValueError(f'Âncora não encontrada no roteiro: {v!r}')


def resolver_cenas(proj, pal, total):
    cenas = proj['cenas']
    for c in cenas:
        c['t'] = round(resolver_tempo(c['t'], pal), 3)
        for k in list(c):
            if k.startswith('at_'):
                c[k] = round(resolver_tempo(c[k], pal), 3)
        for chave in ('itens', 'linhas', 'cards'):
            for it in c.get(chave, []) or []:
                if 'at' in it:
                    it['at'] = round(resolver_tempo(it['at'], pal), 3)
    cenas.sort(key=lambda c: c['t'])
    for i, c in enumerate(cenas):
        c['fim'] = cenas[i + 1]['t'] if i + 1 < len(cenas) else total
        if c['fim'] - c['t'] < 0.4:
            raise ValueError(f"Cena curta demais em {c['t']}s ({c.get('tipo')})")
    for cap in proj.get('capitulos', []):
        cap['t'] = round(resolver_tempo(cap['t'], pal), 3)
    return cenas


# ---------------------------------------------------------------- imagens
def recortar_quadros(proj, quadros, pasta, build):
    destino = build / 'quadros'
    destino.mkdir(parents=True, exist_ok=True)
    paginas = {f'p{i + 1}': Image.open(p).convert('RGB') for i, p in enumerate(proj['fonte']['paginas'])}
    usados = set()
    for c in proj['cenas']:
        for k in ('quadro', 'fundo'):
            if c.get(k): usados.add(c[k])
        for q in c.get('quadros', []) or []: usados.add(q)
        for it in (c.get('itens') or []) + (c.get('cards') or []):
            if it.get('quadro'): usados.add(it['quadro'])
    info = {}
    for pag, caixas in quadros.items():
        if pag.startswith('_'): continue
        img = paginas[pag]
        for qid, (x0, y0, x1, y1) in caixas.items():
            info[qid] = {'w': x1 - x0, 'h': y1 - y0}
            if qid not in usados: continue
            alvo, alvo_bg = destino / f'{qid}.jpg', destino / f'{qid}_bg.jpg'
            if alvo.exists() and alvo_bg.exists(): continue
            q = img.crop((x0, y0, x1, y1))
            g = q.resize((q.width * ESCALA, q.height * ESCALA), Image.LANCZOS)
            g = g.filter(ImageFilter.UnsharpMask(radius=2.2, percent=90, threshold=2))
            g = ImageEnhance.Contrast(g).enhance(1.08)
            g.save(alvo, quality=92)
            r = BG_LARG / q.width
            bg = q.resize((BG_LARG, int(q.height * r)), Image.BICUBIC).filter(ImageFilter.GaussianBlur(18))
            bg = ImageEnhance.Brightness(bg).enhance(0.55)
            bg.save(alvo_bg, quality=85)
    faltando = usados - set(info)
    if faltando:
        raise ValueError(f'Quadros sem recorte: {sorted(faltando)}')
    return {k: v for k, v in info.items() if k in usados}


def gerar_grao(build, n=6, tam=512):
    d = build / 'grao'
    d.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(11)
    for i in range(n):
        f = d / f'{i}.png'
        if f.exists(): continue
        g = rng.normal(128, 38, (tam, tam)).clip(0, 255).astype(np.uint8)
        Image.fromarray(g, 'L').filter(ImageFilter.GaussianBlur(0.6)).save(f)


# ---------------------------------------------------------------- principal
def main(pasta):
    pasta = Path(pasta).resolve()
    proj = json.loads((pasta / 'projeto.json').read_text(encoding='utf-8'))
    quadros = json.loads((pasta / 'quadros.json').read_text(encoding='utf-8'))
    build = pasta / 'build'
    build.mkdir(exist_ok=True)
    fonte = proj['fonte']

    trans = json.loads(Path(fonte['transcricao']).read_text(encoding='utf-8'))
    whisper = [w for s in trans['segments'] for w in s.get('words', [])]
    total = float(proj.get('video', {}).get('duracao') or trans.get('duration'))
    pal = alinhar(palavras_do_roteiro(Path(fonte['roteiro']).read_text(encoding='utf-8')), whisper)
    legendas = blocos_de_legenda(pal)
    cenas = resolver_cenas(proj, pal, total)
    info = recortar_quadros(proj, quadros, pasta, build)
    gerar_grao(build)

    audio = Path(fonte['audio'])
    destino_audio = build / ('audio' + audio.suffix.lower())
    if not destino_audio.exists() or destino_audio.stat().st_size != audio.stat().st_size:
        shutil.copyfile(audio, destino_audio)

    dados = {
        'titulo': proj['titulo'], 'canal': proj.get('canal', ''),
        'video': {'w': 1920, 'h': 1080, 'fps': 30, **proj.get('video', {}), 'duracao': total},
        'tema': proj.get('tema', {}), 'audio': destino_audio.name,
        'capitulos': proj.get('capitulos', []), 'cenas': cenas, 'quadros': info, 'legendas': legendas,
    }
    (build / 'data.js').write_text('window.PROJETO = ' + json.dumps(dados, ensure_ascii=False) + ';\n', encoding='utf-8')
    (build / 'palavras.json').write_text(json.dumps(pal, ensure_ascii=False, indent=0), encoding='utf-8')
    print(f'{len(cenas)} cenas, {len(legendas)} legendas, {len(info)} quadros, {total:.1f}s -> {build}')


if __name__ == '__main__':
    main(sys.argv[1])
