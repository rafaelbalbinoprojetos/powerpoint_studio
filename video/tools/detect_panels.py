"""Detecta os quadros (painéis) de uma página de sketchnote em grade, pelas calhas de papel claro.
Uso: python detect_panels.py pagina.png [debug.jpg] -> JSON com caixas normalizadas [x0,y0,x1,y1]."""
import sys, json
import cv2, numpy as np

def _segments(frac, thr, min_gutter, min_seg, lo, hi):
    """Divide [lo,hi) em segmentos de conteúdo separados por calhas (frac>=thr)."""
    gut = frac >= thr
    cuts, a = [], None
    for i in range(lo, hi + 1):
        v = gut[i] if i < hi else False
        if v and a is None: a = i
        if not v and a is not None:
            if i - a >= min_gutter: cuts.append((a, i))
            a = None
    edges = [lo] + [x for c in cuts for x in c] + [hi]
    segs = [(edges[k], edges[k + 1]) for k in range(0, len(edges), 2)]
    segs = [s for s in segs if s[1] - s[0] > 4]
    # junta segmentos estreitos demais ao vizinho
    changed = True
    while changed and len(segs) > 1:
        changed = False
        for k, (s0, s1) in enumerate(segs):
            if s1 - s0 < min_seg:
                j = k - 1 if k == len(segs) - 1 or (k > 0 and (segs[k - 1][1] - segs[k - 1][0]) < (segs[k + 1][1] - segs[k + 1][0])) else k + 1
                a, b = sorted((k, j))
                segs[a:b + 1] = [(segs[a][0], segs[b][1])]
                changed = True
                break
    return segs

def detect(path, debug=None):
    img = cv2.imdecode(np.fromfile(path, np.uint8), cv2.IMREAD_COLOR)
    H, W = img.shape[:2]
    paper = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) > 200
    x_lo, x_hi = int(W * .035), int(W * .985)
    rowfrac = paper[:, x_lo:x_hi].mean(1)
    bands = [b for b in _segments(rowfrac, .85, 3, int(H * .12), 0, H) if rowfrac[b[0]:b[1]].mean() < .6]
    boxes = []
    for (y0, y1) in bands:
        colfrac = paper[y0:y1].mean(0)
        for (x0, x1) in _segments(colfrac, .85, 3, int(W * .11), x_lo, x_hi):
            if colfrac[x0:x1].mean() > .7: continue
            rf = paper[y0:y1, x0:x1].mean(1)
            ys = np.where(rf < .85)[0]
            if len(ys) == 0: continue
            boxes.append((x0, y0 + ys[0], x1, y0 + ys[-1] + 1))
    if debug:
        d = img.copy()
        for i, (x0, y0, x1, y1) in enumerate(boxes):
            cv2.rectangle(d, (x0, y0), (x1, y1), (0, 0, 255), 3)
            cv2.putText(d, str(i + 1), (x0 + 8, y0 + 40), cv2.FONT_HERSHEY_SIMPLEX, 1.4, (0, 0, 255), 3)
        cv2.imencode('.jpg', d)[1].tofile(debug)
    return [[round(x0 / W, 4), round(y0 / H, 4), round(x1 / W, 4), round(y1 / H, 4)] for x0, y0, x1, y1 in boxes]

if __name__ == '__main__':
    print(json.dumps(detect(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)))
