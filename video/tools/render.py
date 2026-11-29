"""
render.py: renderiza um projeto do Studio em MP4 (Chrome headless + FFmpeg).

  python render.py projetos/tlou2                       # vídeo final 1080p
  python render.py projetos/tlou2 --previa              # 960x540, rápido
  python render.py projetos/tlou2 --de 80 --ate 130     # só um trecho
  python render.py projetos/tlou2 --fotos 12,45.5,90    # capturas soltas (PNG) para conferência

Cada processo abre o player com ?render, chama __studio.seek(t) e captura o quadro.
Os quadros vão direto para o FFmpeg (sem arquivos intermediários); no fim, os trechos são
concatenados e a narração entra normalizada (-14 LUFS, padrão do YouTube).
"""
import argparse, json, os, shutil, subprocess, sys, time
from multiprocessing import Process, Queue
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
STUDIO = RAIZ / 'studio' / 'index.html'
FFMPEG_PADRAO = r'D:\PROJETOS EPICBYTE\TUDO EM 1 MINUTO\tools\ffmpeg\bin\ffmpeg.exe'


def ffmpeg_bin():
    for c in (os.environ.get('FFMPEG_PATH'), FFMPEG_PADRAO, shutil.which('ffmpeg')):
        if c and Path(c).exists():
            return c
    sys.exit('FFmpeg não encontrado. Defina FFMPEG_PATH.')


def url_do_player(build):
    rel = os.path.relpath(build, STUDIO.parent).replace('\\', '/')
    return STUDIO.as_uri() + '?render&p=' + rel


def abrir(pw, build, escala):
    nav = pw.chromium.launch(channel='chrome', headless=True,
                             args=['--allow-file-access-from-files', '--disable-web-security', '--force-color-profile=srgb',
                                   '--hide-scrollbars', '--mute-audio'])
    pg = nav.new_page(viewport={'width': 1920, 'height': 1080}, device_scale_factor=escala)
    erros = []
    pg.on('pageerror', lambda e: erros.append(str(e)))
    pg.on('console', lambda m: m.type == 'error' and erros.append(m.text))
    pg.goto(url_do_player(build))
    pg.wait_for_function('window.__studio !== undefined', timeout=60000)
    pg.evaluate('window.__studio.pronto')
    if erros:
        print('Erros no player:', *erros[:5], sep='\n  ', file=sys.stderr)
    return nav, pg


def trabalhador(k, build, quadros, fps, escala, saida, q, ff):
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        nav, pg = abrir(pw, build, escala)
        w, h = int(1920 * escala), int(1080 * escala)
        proc = subprocess.Popen([ff, '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', str(fps), '-c:v', 'mjpeg', '-i', '-',
                                 '-vf', f'scale={w}:{h}:flags=lanczos:in_range=full:out_range=tv,format=yuv420p', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:v', 'libx264', '-preset', 'medium', '-threads', '3',
                                 '-x264-params', 'rc-lookahead=15', '-crf', '17', '-tune', 'film', '-r', str(fps), str(saida)], stdin=subprocess.PIPE)
        for n, f in enumerate(quadros):
            for tentativa in range(8):        # o Chrome às vezes recusa uma captura sob carga: tenta de novo
                try:
                    pg.evaluate(f'window.__studio.seek({f / fps:.5f})')
                    img = pg.screenshot(type='jpeg', quality=94, scale='device')
                    break
                except Exception as e:
                    if tentativa == 7: raise
                    time.sleep(.3 * (tentativa + 1))
            proc.stdin.write(img)
            if n % 30 == 0:
                q.put((k, n))
        proc.stdin.close(); proc.wait()
        q.put((k, len(quadros)))
        nav.close()


def fotos(build, tempos, destino):
    from playwright.sync_api import sync_playwright
    destino.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        nav, pg = abrir(pw, build, 1)
        for t in tempos:
            pg.evaluate(f'window.__studio.seek({t})')
            arq = destino / f'foto_{t:07.2f}.jpg'
            pg.screenshot(path=str(arq), type='jpeg', quality=88)
            print(arq)
        nav.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('projeto')
    ap.add_argument('--previa', action='store_true')
    ap.add_argument('--de', type=float, default=0)
    ap.add_argument('--ate', type=float, default=None)
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--fotos', default=None)
    ap.add_argument('--saida', default=None)
    a = ap.parse_args()

    pasta = Path(a.projeto).resolve()
    build = pasta / 'build'
    dados = json.loads((build / 'data.js').read_text(encoding='utf-8')[len('window.PROJETO = '):].rstrip().rstrip(';'))
    fps, dur = dados['video']['fps'], dados['video']['duracao']

    if a.fotos:
        fotos(build, [float(x) for x in a.fotos.split(',')], pasta / 'saida' / 'fotos')
        return

    ff = ffmpeg_bin()
    escala = .5 if a.previa else 1
    ate = min(a.ate or dur, dur)
    total = list(range(int(round(a.de * fps)), int(round(ate * fps))))
    n = max(1, min(a.workers, len(total) // 60 or 1))
    partes = [total[i * len(total) // n:(i + 1) * len(total) // n] for i in range(n)]
    tmp = pasta / 'saida' / 'tmp'
    shutil.rmtree(tmp, ignore_errors=True); tmp.mkdir(parents=True)
    q = Queue()
    procs = [Process(target=trabalhador, args=(k, build, partes[k], fps, escala, tmp / f'parte{k:02d}.mp4', q, ff)) for k in range(n)]
    t0 = time.time()
    for p in procs: p.start()
    feitos = [0] * n
    while any(p.is_alive() for p in procs) or not q.empty():
        try:
            k, m = q.get(timeout=2); feitos[k] = m
        except Exception:
            pass
        s = sum(feitos); el = time.time() - t0
        print(f'\r  {s}/{len(total)} quadros  {s / max(el, .1):.1f} q/s  {el / 60:.1f} min', end='', flush=True)
    print()
    for p in procs: p.join()
    if any(p.exitcode for p in procs):
        sys.exit('Falha em um dos processos de render.')

    lista = tmp / 'lista.txt'
    lista.write_text(''.join(f"file '{(tmp / f'parte{k:02d}.mp4').as_posix()}'\n" for k in range(n)), encoding='utf-8')
    nome = a.saida or (('previa' if a.previa else 'video') + (f'_{int(a.de)}-{int(ate)}' if a.de or a.ate else '') + '.mp4')
    final = pasta / 'saida' / nome
    audio = build / dados['audio']
    subprocess.run([ff, '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', str(lista),
                    '-ss', f'{a.de:.3f}', '-t', f'{ate - a.de:.3f}', '-i', str(audio),
                    '-map', '0:v', '-map', '1:a', '-c:v', 'copy',
                    '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000',
                    '-movflags', '+faststart', '-shortest', str(final)], check=True)
    shutil.rmtree(tmp, ignore_errors=True)
    print(f'Pronto: {final}  ({(time.time() - t0) / 60:.1f} min)')


if __name__ == '__main__':
    main()
