/* Estúdio Motion · Vídeo
 * Motor de composição para vídeos narrados. Tudo é posicionado numa única timeline GSAP pausada,
 * e o tempo vem de fora (seek). Assim a prévia com áudio e o render quadro a quadro mostram exatamente o mesmo quadro.
 */
(function () {
  'use strict';
  const P = window.PROJETO, BASE = window.BASE;
  const FPS = P.video.fps || 30, DUR = P.video.duracao;
  const W = 1920, H = 1080;
  const RENDER = new URLSearchParams(location.search).has('render');
  if (RENDER) document.body.classList.add('render');
  gsap.ticker.lagSmoothing(0);
  gsap.ticker.sleep();                         // nada roda sozinho: só o seek move o tempo

  const $ = (s, r = document) => r.querySelector(s);
  const stage = $('#stage'), cenasEl = $('#cenas');
  const tema = P.tema || {};
  if (tema.acento) document.documentElement.style.setProperty('--ac', tema.acento);
  if (tema.sangue) document.documentElement.style.setProperty('--sangue', tema.sangue);
  if (tema.papel) document.documentElement.style.setProperty('--papel', tema.papel);
  $('#marca').textContent = P.canal || '';

  // ------------------------------------------------------------ utilidades
  let semente = 7;
  const rnd = () => ((semente = (semente * 16807) % 2147483647) / 2147483647);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const marcado = s => esc(s).replace(/\*([^*]+)\*/g, '<span class="ac">$1</span>');
  function h(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  /* Texto com *destaque* -> spans por palavra (para animar em cascata). */
  function palavras(s) {
    const out = [];
    String(s).split(/(\*[^*]+\*)/).forEach(seg => {
      if (!seg) return;
      const ac = seg.startsWith('*') && seg.endsWith('*');
      const t = ac ? seg.slice(1, -1) : seg;
      t.split(/(\s+)/).forEach(w => {
        if (!w) return;
        if (/^\s+$/.test(w)) out.push(' ');
        else out.push(`<span class="palavra${ac ? ' ac' : ''}">${esc(w)}</span>`);
      });
    });
    return out.join('');
  }
  const img = q => BASE + 'quadros/' + q + '.jpg';
  const imgBg = q => BASE + 'quadros/' + q + '_bg.jpg';
  const aspecto = q => (P.quadros[q] ? P.quadros[q].w / P.quadros[q].h : 1.3);

  const TL = gsap.timeline({ paused: true });
  const contadores = [];                        // números que contam (atualizados no seek)

  // ------------------------------------------------------------ blocos de construção
  function fundo(cam, q, op = 1, forte = false) {
    if (q) { const f = h('div', 'fundo'); f.style.backgroundImage = `url("${imgBg(q)}")`; f.style.opacity = op; cam.appendChild(f); }
    cam.appendChild(h('div', 'escuro' + (forte || !q ? ' forte' : '')));
  }
  function tom(cam, t) { if (t) cam.appendChild(h('div', 'tom ' + t)); }
  /* Cartão de papel com o quadro, encaixado (mantendo o aspecto) dentro da caixa. */
  function card(parent, q, box, rot = 0) {
    const a = aspecto(q), pad = 24;
    let w = box.w, hh = (box.w - pad) / a + pad;
    if (hh > box.h) { hh = box.h; w = (box.h - pad) * a + pad; }
    const el = h('div', 'card');
    Object.assign(el.style, { width: w + 'px', height: hh + 'px', left: (box.x + (box.w - w) / 2) + 'px', top: (box.y + (box.h - hh) / 2) + 'px' });
    const jan = h('div', 'janela'), im = h('img'); im.src = img(q); im.alt = '';
    jan.appendChild(im); el.appendChild(jan); parent.appendChild(el);
    gsap.set(el, { rotation: rot });
    return { el, im };
  }
  /* Movimento de câmera dentro do quadro (Ken Burns). */
  function kenBurns(im, modo, t, d) {
    const ox = 35 + rnd() * 30, oy = 30 + rnd() * 30;
    gsap.set(im, { transformOrigin: `${ox}% ${oy}%` });
    const M = {
      in: [{ scale: 1.04 }, { scale: 1.17 }], out: [{ scale: 1.18 }, { scale: 1.04 }],
      lento: [{ scale: 1.02 }, { scale: 1.09 }],
      esq: [{ scale: 1.14, xPercent: 3.5 }, { scale: 1.16, xPercent: -3.5 }],
      dir: [{ scale: 1.14, xPercent: -3.5 }, { scale: 1.16, xPercent: 3.5 }],
    };
    const [a, b] = M[modo] || M[rnd() > .5 ? 'in' : 'lento'];
    TL.fromTo(im, a, { ...b, duration: d + 1, ease: 'none' }, t);
  }
  function entraTexto(el, t, passo = .055) {
    const ws = el.querySelectorAll('.palavra');
    if (ws.length) TL.fromTo(ws, { y: 50, opacity: 0 }, { y: 0, opacity: 1, duration: .6, ease: 'power3.out', stagger: passo }, t);
    return t + ws.length * passo + .6;
  }
  function tremor(el, t, forca = 16, n = 12) {
    for (let i = 0; i < n; i++) {
      const k = 1 - i / n;
      TL.to(el, { x: (rnd() - .5) * 2 * forca * k, y: (rnd() - .5) * 2 * forca * k, duration: .045, ease: 'none', immediateRender: false }, t + i * .045);
    }
    TL.to(el, { x: 0, y: 0, duration: .06, ease: 'none', immediateRender: false }, t + n * .045);
  }
  function revela(el, t, d = .8) {
    TL.fromTo(el, { clipPath: 'inset(-10% 100% -10% 0%)' }, { clipPath: 'inset(-10% 0% -10% 0%)', duration: d, ease: 'expo.inOut' }, t);
  }
  function blocoTexto(cam, c, pos) {
    const b = h('div', 'bloco-txt'); Object.assign(b.style, pos);
    let k, ti;
    if (c.kicker) { k = h('div', 'kicker', esc(c.kicker)); b.appendChild(k); b.appendChild(h('br')); }
    if (c.titulo) { ti = h('div', 'titulo', palavras(c.titulo)); b.appendChild(ti); }
    cam.appendChild(b);
    return { b, k, ti };
  }
  function animaBloco(bt, t) {
    if (bt.k) TL.fromTo(bt.k, { x: -30, opacity: 0 }, { x: 0, opacity: 1, duration: .6, ease: 'power3.out' }, t);
    if (bt.ti) entraTexto(bt.ti, t + (bt.k ? .2 : 0));
  }
  function nomeTag(cam, c, pos, t) {
    const n = h('div', 'nome-tag'); Object.assign(n.style, pos);
    const nm = h('div', 'nm', esc(c.nome)), bar = h('div', 'bar'), fn = h('div', 'fn', esc(c.funcao || ''));
    n.append(nm, bar, fn); cam.appendChild(n);
    TL.fromTo(bar, { scaleX: 0 }, { scaleX: 1, duration: .6, ease: 'expo.out' }, t);
    revela(nm, t + .1, .7);
    TL.fromTo(fn, { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: .5, ease: 'power2.out' }, t + .45);
  }
  const svg = {
    like: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M2 21h4V9H2v12zm20-11a2 2 0 0 0-2-2h-6.3l1-4.6v-.3a1.5 1.5 0 0 0-.4-1L13.2 1 6.6 7.6A2 2 0 0 0 6 9v10a2 2 0 0 0 2 2h9a2 2 0 0 0 1.8-1.2l3-7.1c.1-.2.2-.5.2-.7v-2z"/></svg>',
    sino: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2zm6-6V11c0-3.1-1.6-5.6-4.5-6.3V4a1.5 1.5 0 0 0-3 0v.7C7.6 5.4 6 7.9 6 11v5l-2 2v1h16v-1l-2-2z"/></svg>',
    cursor: '<svg viewBox="0 0 24 24"><path d="M5 2l14 11-6.2.9 3.8 7.4-2.6 1.3-3.8-7.5L5 19z" fill="#fff" stroke="#000" stroke-width="1.2"/></svg>',
  };

  // ------------------------------------------------------------ tipos de cena
  const T = {};

  T.quadro = (cam, c, t, d) => {
    fundo(cam, c.quadro, .9);
    const lado = c.lado || (c.titulo || c.nome ? 'dir' : 'centro');
    const box = lado === 'dir' ? { x: 860, y: 110, w: 960, h: 720 } : lado === 'esq' ? { x: 100, y: 110, w: 960, h: 720 } : { x: 260, y: 80, w: 1400, h: 780 };
    const rot = (rnd() - .5) * 3.2;
    const { el, im } = card(cam, c.quadro, box, rot);
    tom(el.firstChild, c.tom);
    const dx = lado === 'esq' ? -160 : 160;
    TL.fromTo(el, { x: dx, opacity: 0, rotation: rot + (lado === 'esq' ? -5 : 5) }, { x: 0, opacity: 1, rotation: rot, duration: 1, ease: 'expo.out' }, t);
    TL.fromTo(el, { y: 8 }, { y: -12, duration: d + 1, ease: 'none' }, t);
    kenBurns(im, c.zoom, t, d);
    const pos = lado === 'dir' ? { left: '110px', top: '50%', transform: 'translateY(-62%)' } : { left: '1130px', top: '50%', transform: 'translateY(-62%)', width: '690px' };
    if (c.nome) nomeTag(cam, c, lado === 'esq' ? { left: '1130px', top: '300px', width: '690px' } : { left: '110px', top: '300px', width: '700px' }, t + .3);
    else if (c.titulo || c.kicker) animaBloco(blocoTexto(cam, c, pos), t + .3);
  };

  T.cheio = (cam, c, t, d) => {
    const ch = h('div', 'cheio'), im = h('img'); im.src = img(c.quadro); im.alt = '';
    ch.appendChild(im); cam.appendChild(ch); tom(ch, c.tom); ch.appendChild(h('div', 'grad'));
    kenBurns(im, c.zoom || 'in', t, d);
    if (c.titulo || c.kicker) animaBloco(blocoTexto(cam, c, { left: '110px', bottom: '290px', width: '1100px' }), t + .35);
    if (c.tremor) tremor(cam, t + .05, 22);
    if (c.escurece) { const p = h('div', 'preto'); cam.appendChild(p); TL.fromTo(p, { opacity: 0 }, { opacity: 1, duration: 1.6, ease: 'power1.in' }, t + d - 1.6); }
  };

  T.impacto = (cam, c, t, d) => {
    if (c.fundo) fundo(cam, c.fundo, .85, true); else cam.appendChild(h('div', 'escuro forte'));
    tom(cam, c.tom);
    const wrap = h('div', 'imp-wrap'); cam.appendChild(wrap);
    let primeiro = null;
    (c.linhas || []).forEach((ln, i) => {
      const at = ln.at != null ? ln.at : t + .08 + i * .55;
      if (primeiro == null) primeiro = at;
      const cls = 'imp' + (ln.grande ? ' grande' : '');
      if (ln.racha) {
        const box = h('div', cls + ' racha');
        const a = h('div', 'metade', marcado(ln.txt)), b = h('div', 'metade', marcado(ln.txt));
        Object.assign(b.style, { position: 'absolute', left: 0, right: 0, top: 0 });
        a.style.clipPath = 'inset(0 0 50% 0)'; b.style.clipPath = 'inset(50% 0 0 0)';
        box.append(a, b); wrap.appendChild(box);
        TL.fromTo(box, { opacity: 0, scale: 1.2 }, { opacity: 1, scale: 1, duration: .5, ease: 'expo.out' }, at);
        TL.fromTo(a, { x: 0, y: 0, rotation: 0 }, { x: -18, y: -16, rotation: -1.6, duration: .5, ease: 'power4.out' }, at + .7);
        TL.fromTo(b, { x: 0, y: 0, rotation: 0 }, { x: 18, y: 16, rotation: 1.6, duration: .5, ease: 'power4.out' }, at + .7);
        tremor(cam, at + .7, 10, 6);
      } else {
        const el = h('div', cls, marcado(ln.txt)); wrap.appendChild(el);
        if (c.gira) TL.fromTo(el, { rotation: -180, scale: .5, opacity: 0 }, { rotation: 0, scale: 1, opacity: 1, duration: 1, ease: 'expo.out' }, at);
        else TL.fromTo(el, { opacity: 0, scale: ln.grande ? 1.45 : 1.18, filter: 'blur(0px)' }, { opacity: 1, scale: 1, duration: ln.grande ? .45 : .55, ease: 'expo.out' }, at);
        if (ln.grande) tremor(cam, at + .12, 14, 8);
      }
    });
    if (c.tremor) tremor(cam, (primeiro || t) + .05, 20);
    if (c.congela) {
      const pz = h('div', 'pausa', '<i></i><i></i>'); cam.appendChild(pz);
      const ult = (c.linhas || []).reduce((m, l) => Math.max(m, l.at || 0), t);
      TL.fromTo(pz, { opacity: 0, scale: 1.6 }, { opacity: 1, scale: 1, duration: .3, ease: 'power3.out' }, ult);
    }
    TL.fromTo(wrap, { scale: 1 }, { scale: 1.05, duration: d + .5, ease: 'none' }, t);
  };

  T.titulo = (cam, c, t, d) => {
    const ch = h('div', 'cheio'), im = h('img'); im.src = img(c.fundo); ch.appendChild(im); cam.appendChild(ch);
    ch.style.opacity = .42; kenBurns(im, 'lento', t, d);
    cam.appendChild(h('div', 'escuro'));
    const w = h('div', 'tt-wrap'), tt = h('div', 'tt', esc(c.titulo)), sub = h('div', 'tt-sub', `<i></i><span>${esc(c.sub || '')}</span><i></i>`);
    w.append(tt, sub); cam.appendChild(w);
    revela(tt, t + .15, 1.1);
    TL.fromTo(tt, { letterSpacing: '.3em' }, { letterSpacing: '.06em', duration: 2.6, ease: 'expo.out' }, t + .15);
    TL.fromTo(sub.querySelectorAll('i'), { scaleX: 0 }, { scaleX: 1, duration: .8, ease: 'expo.out' }, t + 1);
    TL.fromTo(sub.querySelector('span'), { opacity: 0, letterSpacing: '1em' }, { opacity: 1, letterSpacing: '.5em', duration: 1.2, ease: 'expo.out' }, t + 1.1);
    TL.fromTo(w, { scale: 1 }, { scale: 1.06, duration: d, ease: 'none' }, t);
  };

  T.capitulo = (cam, c, t, d) => {
    const cont = h('div', 'cena'); cont.style.visibility = 'inherit'; cam.appendChild(cont);
    fundo(cont, c.fundo, .8);
    const num = h('div', 'cap-num', esc(c.num));
    const tx = h('div', 'cap-txt', `<div class="lbl">Capítulo</div><div class="nm">${esc(c.nome)}</div><div class="sb">${esc(c.sub || '')}</div>`);
    cont.append(num, tx);
    const wipe = h('div', 'wipe'); cam.appendChild(wipe);
    const raiz = cam.parentNode;                // transparente até a faixa cobrir a tela: a cena anterior aparece por baixo
    TL.fromTo(raiz, { backgroundColor: 'rgba(12,11,10,0)' }, { backgroundColor: 'rgba(12,11,10,1)', duration: .01 }, t + .38);
    TL.fromTo(cont, { opacity: 0 }, { opacity: 1, duration: .01 }, t + .38);
    TL.fromTo(wipe, { scaleX: 0, transformOrigin: '0% 50%' }, { scaleX: 1, duration: .38, ease: 'power3.in' }, t);
    TL.to(wipe, { scaleX: 0, transformOrigin: '100% 50%', duration: .5, ease: 'power3.out', immediateRender: false }, t + .4);
    TL.fromTo(num, { x: -140, opacity: 0 }, { x: 0, opacity: .95, duration: 1.1, ease: 'expo.out' }, t + .45);
    TL.to(num, { x: 40, duration: d, ease: 'none', immediateRender: false }, t + 1.55);
    TL.fromTo(tx.querySelector('.lbl'), { opacity: 0, x: -30 }, { opacity: 1, x: 0, duration: .5 }, t + .6);
    revela(tx.querySelector('.nm'), t + .7, .8);
    TL.fromTo(tx.querySelector('.sb'), { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: .6, ease: 'power2.out' }, t + 1.15);
  };
  T.capitulo.entrada = 'wipe';

  T.dia = (cam, c, t, d) => {
    fundo(cam, c.fundo, .8);
    const st = h('div', 'dia', `<div class="d1">DIA</div><div class="d2">${esc(c.num)}</div>`); cam.appendChild(st);
    st.style.transform = 'none';
    gsap.set(st, { xPercent: -50, yPercent: -50 });
    TL.fromTo(st, { scale: 2.6, opacity: 0, rotation: -16 }, { scale: 1, opacity: 1, rotation: -6, duration: .32, ease: 'power4.in' }, t + .15);
    tremor(cam, t + .48, 18, 8);
    const sb = h('div', 'dia-sub', 'Seattle'); cam.appendChild(sb);
    TL.fromTo(sb, { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: .5 }, t + .75);
  };

  T.duo = (cam, c, t, d) => {
    fundo(cam, c.quadros[0], .7);
    const top = c.titulo ? 250 : 150, alt = c.titulo ? 560 : 650;
    if (c.titulo) {
      const ti = h('div', 'titulo', palavras(c.titulo)); Object.assign(ti.style, { position: 'absolute', left: 0, right: 0, top: '70px', textAlign: 'center', fontSize: '96px' });
      cam.appendChild(ti); entraTexto(ti, t + .5);
    }
    c.quadros.forEach((q, i) => {
      const rot = i ? 2.2 : -2.2;
      const { el, im } = card(cam, q, { x: i ? 990 : 110, y: top, w: 820, h: alt }, rot);
      if (c.rotulos && c.rotulos[i]) el.appendChild(h('div', 'rot', esc(c.rotulos[i])));
      TL.fromTo(el, { x: i ? 220 : -220, opacity: 0, rotation: rot * 3 }, { x: 0, opacity: 1, rotation: rot, duration: 1, ease: 'expo.out' }, t + i * .22);
      kenBurns(im, i ? 'dir' : 'esq', t, d);
    });
  };

  T.lista = (cam, c, t, d) => {
    if (c.fundo) fundo(cam, c.fundo, .6, true); else cam.appendChild(h('div', 'escuro forte'));
    const itens = c.itens || [];
    const quando = (it, i) => it.at != null ? it.at : t + .3 + i * .6;
    if (c.titulo && c.estilo !== 'palavras') {
      const ti = h('div', 'lst-tit', esc(c.titulo)); cam.appendChild(ti);
      TL.fromTo(ti, { opacity: 0, x: -30 }, { opacity: 1, x: 0, duration: .5 }, t + .1);
    }
    if (c.estilo === 'cards') {
      const box = h('div', 'lst-cards'); cam.appendChild(box);
      itens.forEach((it, i) => {
        const col = h('div', 'lst-card'); box.appendChild(col);
        const rot = (i - 1) * 2.5;
        const { el, im } = card(col, it.quadro, { x: 0, y: 0, w: 460, h: 420 }, rot);
        Object.assign(el.style, { position: 'relative', left: 0, top: 0, width: '460px', height: '420px' });
        col.appendChild(h('div', 'ct', esc(it.txt))); col.appendChild(h('div', 'cs', esc(it.sub || '')));
        TL.fromTo(col, { y: 140, opacity: 0, rotation: rot * 2 }, { y: 0, opacity: 1, rotation: 0, duration: .8, ease: 'expo.out' }, quando(it, i));
        kenBurns(im, 'lento', t, d);
      });
    } else if (c.estilo === 'tags') {
      if (c.fundo) {
        const rot = 2.4, { el, im } = card(cam, c.fundo, { x: 1000, y: 140, w: 820, h: 660 }, rot);
        TL.fromTo(el, { x: 180, opacity: 0, rotation: 8 }, { x: 0, opacity: 1, rotation: rot, duration: 1, ease: 'expo.out' }, t);
        kenBurns(im, 'in', t, d);
      }
      const box = h('div', 'lst-tags'); cam.appendChild(box);
      if (!c.titulo) box.style.top = '170px';
      itens.forEach((it, i) => {
        const tg = h('div', 'tag', `<b></b><span>${marcado(it.txt)}</span>`); box.appendChild(tg);
        TL.fromTo(tg, { x: -90, opacity: 0 }, { x: 0, opacity: 1, duration: .55, ease: 'expo.out' }, quando(it, i));
        TL.fromTo(tg.querySelector('b'), { scale: 0, rotation: -90 }, { scale: 1, rotation: 45, duration: .5, ease: 'back.out(3)' }, quando(it, i) + .1);
      });
    } else {
      const box = h('div', 'lst-pal'); cam.appendChild(box);
      const els = itens.map(it => { const e = h('div', 'pal', marcado(it.txt)); box.appendChild(e); return e; });
      els.forEach((e, i) => {
        TL.fromTo(e, { opacity: 0, scale: 1.35 }, { opacity: 1, scale: 1, duration: .45, ease: 'expo.out' }, quando(itens[i], i));
        if (i + 1 < els.length) TL.to(e, { opacity: .32, duration: .3, immediateRender: false }, quando(itens[i + 1], i + 1));
      });
      els.forEach(e => { if (els.length > 3) e.style.fontSize = '118px'; });
    }
  };

  T.elenco = (cam, c, t, d) => {
    if (c.fundo) fundo(cam, c.fundo, .55, true); else cam.appendChild(h('div', 'escuro forte'));
    if (c.titulo) { const ti = h('div', 'elenco-tit', esc(c.titulo)); cam.appendChild(ti); TL.fromTo(ti, { opacity: 0, letterSpacing: '.9em' }, { opacity: 1, letterSpacing: '.45em', duration: .8, ease: 'expo.out' }, t + .1); }
    const box = h('div', 'elenco'); cam.appendChild(box);
    (c.cards || []).forEach((it, i) => {
      const at = it.at != null ? it.at : t + .25 + i * .4;
      const p = h('div', 'pessoa' + (it.quadro ? '' : ' sem-foto')); box.appendChild(p);
      if (it.quadro) {
        const rot = (i % 2 ? 1 : -1) * 2;
        const { el, im } = card(p, it.quadro, { x: 0, y: 0, w: 400, h: 500 }, rot);
        Object.assign(el.style, { position: 'relative', left: 0, top: 0, width: '400px', height: '500px' });
        p.appendChild(h('div', 'nm', esc(it.nome))); p.appendChild(h('div', 'sb', esc(it.sub || '')));
        TL.fromTo(p, { y: 120, opacity: 0 }, { y: 0, opacity: 1, duration: .8, ease: 'expo.out' }, at);
        kenBurns(im, 'lento', t, d);
      } else {
        const nm = h('div', 'nm', esc(it.nome)), bar = h('div', 'bar'), sb = h('div', 'sb', esc(it.sub || ''));
        p.append(nm, bar, sb);
        TL.fromTo(bar, { scaleX: 0 }, { scaleX: 1, duration: .6, ease: 'expo.out' }, at);
        revela(nm, at + .1, .7);
        TL.fromTo(sb, { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: .5 }, at + .45);
      }
    });
  };

  T.citacao = (cam, c, t, d) => {
    fundo(cam, c.fundo, .55, true);
    const w = h('div', 'cit-wrap'); cam.appendChild(w);
    const as = h('div', 'cit-aspas', '“'), tx = h('div', 'cit', palavras(c.txt)); w.append(as, tx);
    TL.fromTo(as, { scale: 0, opacity: 0, transformOrigin: '0% 100%' }, { scale: 1, opacity: 1, duration: .6, ease: 'back.out(2)' }, t + .1);
    const fim = entraTexto(tx, t + .3, .07);
    if (c.autor) { const a = h('div', 'cit-autor', '— ' + esc(c.autor)); w.appendChild(a); TL.fromTo(a, { opacity: 0, x: -20 }, { opacity: 1, x: 0, duration: .5 }, fim); }
    TL.fromTo(w, { scale: 1 }, { scale: 1.04, duration: d, ease: 'none' }, t);
  };

  T.numero = (cam, c, t, d) => {
    if (c.fundo) fundo(cam, c.fundo, .45, true); else cam.appendChild(h('div', 'escuro forte'));
    const br = h('div', 'brilho'); cam.appendChild(br);
    TL.fromTo(br, { scale: .6, opacity: 0 }, { scale: 1, opacity: 1, duration: 1.5, ease: 'power2.out' }, t);
    const w = h('div', 'num-wrap'); cam.appendChild(w);
    const k = h('div', 'num-k', esc(c.kicker || '')); w.appendChild(k);
    TL.fromTo(k, { opacity: 0, letterSpacing: '1em' }, { opacity: 1, letterSpacing: '.5em', duration: .8, ease: 'expo.out' }, t + .1);
    let fim = t + .6;
    if (c.valor != null) {
      const v = h('div', 'num-v'); w.appendChild(v);
      const at = c.at_valor != null ? c.at_valor : t + .3;
      contadores.push({ el: v, t0: at, d: 1.6, valor: c.valor, pre: c.prefixo || '', suf: c.sufixo || '' });
      TL.fromTo(v, { opacity: 0, scale: .7 }, { opacity: 1, scale: 1, duration: .6, ease: 'expo.out' }, t + .3);
      TL.fromTo(v, { scale: 1 }, { keyframes: [{ scale: 1.08, duration: .2 }, { scale: 1, duration: .5 }], immediateRender: false }, at + 1.5);
      fim = t + .8;
    } else {
      const v = h('div', 'num-t', esc(c.texto || '')); w.appendChild(v);
      revela(v, t + .35, .9);
      TL.fromTo(v, { scale: 1.15 }, { scale: 1, duration: 1.2, ease: 'expo.out' }, t + .35);
      fim = t + 1;
    }
    if (c.rotulo) { const r = h('div', 'num-r', esc(c.rotulo)); w.appendChild(r); TL.fromTo(r, { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: .6, ease: 'power2.out' }, fim); }
  };

  T.versus = (cam, c, t, d) => {
    cam.appendChild(h('div', 'escuro forte'));
    const vs = h('div', 'vs'); cam.appendChild(vs);
    const A = h('div', '', `<div class="vr">${esc(c.rotulo_a || '')}</div><div class="vt">${esc(c.a)}<span class="risco"></span></div>`);
    const B = h('div', '', `<div class="vr">${esc(c.rotulo_b || '')}</div><div class="vt">${esc(c.b)}</div>`);
    const meio = h('div', 'meio');
    vs.append(A, B, meio);
    const tb = c.at_b != null ? c.at_b : t + 1.2;
    TL.fromTo(A, { opacity: 0, scale: 1.3 }, { opacity: 1, scale: 1, duration: .5, ease: 'expo.out' }, t + .1);
    TL.fromTo(meio, { scaleY: 0 }, { scaleY: 1, duration: .6, ease: 'expo.out' }, t + .3);
    TL.fromTo(B, { opacity: 0, scale: 1.3 }, { opacity: 1, scale: 1, duration: .5, ease: 'expo.out' }, tb);
    if (c.risca_a) {
      TL.to(A.querySelector('.risco'), { scaleX: 1, duration: .35, ease: 'power2.out' }, tb - .15);
      TL.to(A, { opacity: .4, duration: .3, immediateRender: false }, tb);
    }
    if (String(c.a).length + String(c.b).length > 22) vs.querySelectorAll('.vt').forEach(e => e.style.fontSize = '104px');
  };

  T.cta = (cam, c, t, d) => {
    cam.appendChild(h('div', 'escuro forte'));
    const w = h('div', 'cta'); cam.appendChild(w);
    const nome = (P.canal || '').replace(/(É ESSE\?)/, '<span class="ac">$1</span>');
    const can = h('div', 'cta-canal', nome); w.appendChild(can);
    const bts = h('div', 'cta-bts', `<div class="bt like">${svg.like}<span>Like</span></div><div class="bt insc"><span>Inscreva-se</span><div class="ok"><span>Inscrito</span></div></div><div class="bt sino">${svg.sino}</div>`);
    w.appendChild(bts);
    revela(can, t + .1, .8);
    TL.fromTo(bts.children, { y: 60, opacity: 0 }, { y: 0, opacity: 1, duration: .6, ease: 'expo.out', stagger: .12 }, t + .5);
    const like = bts.querySelector('.like svg');
    TL.fromTo(like, { scale: 1, rotation: 0 }, { keyframes: [{ scale: 1.5, rotation: -18, duration: .18 }, { scale: 1, rotation: 0, duration: .3 }] }, t + 1.3);
    const cur = h('div', 'cursor', svg.cursor); cam.appendChild(cur);
    const ins = c.at_inscreve != null ? c.at_inscreve : t + 2;
    TL.fromTo(cur, { left: 1500, top: 1000, opacity: 0 }, { left: 1010, top: 610, opacity: 1, duration: .7, ease: 'power2.inOut' }, ins - .7);
    TL.fromTo(bts.querySelector('.insc'), { scale: 1 }, { keyframes: [{ scale: .9, duration: .1 }, { scale: 1, duration: .2 }] }, ins);
    TL.fromTo(bts.querySelector('.ok'), { opacity: 0 }, { opacity: 1, duration: .15 }, ins + .05);
    const sino = c.at_sino != null ? c.at_sino : ins + 2;
    TL.to(cur, { left: 1300, top: 610, duration: .5, ease: 'power2.inOut', immediateRender: false }, sino - .5);
    TL.fromTo(bts.querySelector('.sino svg'), { rotation: 0 }, { keyframes: [-22, 20, -16, 12, -6, 0].map(r => ({ rotation: r, duration: .09 })) }, sino);
    TL.to(cur, { opacity: 0, duration: .4, immediateRender: false }, sino + .8);
  };

  T.proximos = (cam, c, t, d) => {
    cam.appendChild(h('div', 'escuro forte'));
    const ti = h('div', 'prox-t', 'E agora, <span class="ac">qual trem?</span>'); cam.appendChild(ti);
    revela(ti, t + .1, .7);
    const box = h('div', 'prox'); cam.appendChild(box);
    (c.cards || []).forEach((it, i) => {
      const el = h('div', '', `<div><span class="q">${['A gente encara', 'Vai pra', 'Ou mergulha no'][i] || ''}</span>${esc(it.txt)}</div>`); box.appendChild(el);
      TL.fromTo(el, { y: 90, opacity: 0 }, { y: 0, opacity: 1, duration: .7, ease: 'expo.out' }, it.at != null ? it.at : t + .4 + i * .4);
    });
  };

  T.fim = (cam, c, t, d) => {
    cam.appendChild(h('div', 'escuro forte'));
    const w = h('div', 'fim-wrap'); cam.appendChild(w);
    const can = h('div', 'fim-canal', (P.canal || '').replace(/(É ESSE\?)/, '<span class="ac">$1</span>'));
    const tx = h('div', 'fim-txt', marcado(c.txt || '')); w.append(can, tx);
    revela(can, t + .1, .8);
    TL.fromTo(tx, { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: .6 }, t + .6);
    const p = h('div', 'preto'); cam.appendChild(p);
    TL.fromTo(p, { opacity: 0 }, { opacity: 1, duration: 1.2, ease: 'power1.in' }, t + d - 1.2);
  };

  // ------------------------------------------------------------ transições
  const ENTRADA = { quadro: 'desliza', cheio: 'fade', impacto: 'corte', titulo: 'flash', capitulo: 'wipe', dia: 'flash', duo: 'fade',
    lista: 'fade', elenco: 'fade', citacao: 'fade', numero: 'fade', versus: 'corte', cta: 'fade', proximos: 'fade', fim: 'fade' };
  const DUR_TR = { corte: 0, fade: .6, flash: .5, empurra: .7, whip: .45, zoom: .6, desliza: .5, wipe: .9 };
  const flash = $('#flash');
  function transicao(tipo, el, prev, t) {
    switch (tipo) {
      case 'fade': case 'desliza': TL.fromTo(el, { opacity: 0 }, { opacity: 1, duration: DUR_TR[tipo], ease: 'power1.inOut' }, t); break;
      case 'flash':
        TL.fromTo(flash, { opacity: .95 }, { opacity: 0, duration: .55, ease: 'power2.out', immediateRender: false }, t);
        TL.fromTo(el, { scale: 1.07 }, { scale: 1, duration: .9, ease: 'expo.out' }, t); break;
      case 'zoom': TL.fromTo(el, { scale: 1.35, opacity: 0 }, { scale: 1, opacity: 1, duration: .6, ease: 'expo.out' }, t); break;
      case 'empurra':
        TL.fromTo(el, { x: W }, { x: 0, duration: .7, ease: 'expo.inOut' }, t);
        if (prev) TL.to(prev, { x: -W * .4, opacity: .2, duration: .7, ease: 'expo.inOut', immediateRender: false }, t); break;
      case 'whip':
        TL.fromTo(el, { x: W, skewX: -14 }, { x: 0, skewX: 0, duration: .45, ease: 'power3.out' }, t);
        if (prev) TL.to(prev, { x: -W, skewX: 14, duration: .45, ease: 'power3.in', immediateRender: false }, t - .05); break;
    }
  }

  // ------------------------------------------------------------ montagem
  const cenas = P.cenas;
  let prevEl = null;
  cenas.forEach((c, i) => {
    const el = h('div', 'cena raiz'); el.style.zIndex = i + 1; el.dataset.i = i;
    const cam = h('div', 'cena'); cam.style.visibility = 'inherit'; el.appendChild(cam);
    cenasEl.appendChild(el);
    const t = c.t, d = c.fim - c.t;
    const tipo = c.transicao || (T[c.tipo] && T[c.tipo].entrada) || ENTRADA[c.tipo] || 'fade';
    c._tr = tipo;
    gsap.set(el, { visibility: 'hidden' });
    TL.set(el, { visibility: 'visible' }, t);
    const prox = cenas[i + 1];
    const sobra = prox ? DUR_TR[prox.transicao || (T[prox.tipo] && T[prox.tipo].entrada) || ENTRADA[prox.tipo] || 'fade'] || 0 : 0;
    TL.set(el, { visibility: 'hidden' }, c.fim + sobra + .02);
    if (!T[c.tipo]) { console.warn('tipo desconhecido', c.tipo); return; }
    semente = 1000 + i * 7919;
    T[c.tipo](cam, c, t, d);
    if (i > 0) transicao(tipo, el, prevEl, t);
    prevEl = el;
  });
  TL.set({}, {}, DUR);

  // ------------------------------------------------------------ HUD, legenda, grão (calculados a cada quadro)
  const caps = P.capitulos || [];
  const barra = $('#barra'), fill = $('#barra-fill'), hud = $('#hud');
  caps.forEach((c, i) => { if (i) { const m = h('i'); m.style.left = (c.t / DUR * 100) + '%'; barra.appendChild(m); } });
  const SEM_HUD = new Set(['titulo', 'capitulo', 'cta', 'proximos', 'fim', 'dia']);
  const SEM_LEG = new Set(['impacto', 'citacao', 'versus', 'titulo', 'fim', 'capitulo', 'dia']);
  const leg = $('#legenda'), grao = $('#grao'), marca = $('#marca');
  const L = P.legendas;
  let legAtual = -1, capAtual = -1;

  function busca(arr, t, campo = 't') {   // último índice com arr[i][campo] <= t
    let lo = 0, hi = arr.length - 1, r = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (arr[m][campo] <= t) { r = m; lo = m + 1; } else hi = m - 1; }
    return r;
  }
  const cenaEm = t => cenas[Math.max(0, busca(cenas, t))];
  function suave(t, teste) {               // média de um teste booleano numa janela de 0,3 s -> fade
    let s = 0; for (let k = 0; k < 6; k++) s += teste(t - k * .06) ? 1 : 0; return s / 6;
  }
  function dinamico(t) {
    // HUD
    const hudOn = x => x >= (caps[1] ? caps[1].t : 0) && !SEM_HUD.has(cenaEm(x).tipo);
    hud.style.opacity = suave(t, hudOn);
    fill.style.width = Math.min(100, t / DUR * 100) + '%';
    const ci = busca(caps, t);
    if (ci !== capAtual && ci >= 0) { capAtual = ci; $('#cap-num').textContent = String(ci).padStart(2, '0'); $('#cap-nome').textContent = caps[ci].nome; }
    marca.style.opacity = 1 - suave(t, x => ['cta', 'fim', 'proximos', 'titulo'].includes(cenaEm(x).tipo));
    // legenda
    const li = busca(L, t, 's');
    const ce = cenaEm(t);
    const ativa = li >= 0 && t < L[li].e && !SEM_LEG.has(ce.tipo) && !(ce.tipo === 'lista' && ce.estilo === 'palavras');
    if (!ativa) { if (legAtual !== -1) { leg.innerHTML = ''; legAtual = -1; } }
    else {
      if (li !== legAtual) {
        legAtual = li;
        leg.innerHTML = '<div class="bloco">' + L[li].p.map(p => `<span class="w">${esc(p.w)}</span>`).join('') + '</div>';
      }
      const ws = leg.querySelectorAll('.w'), ps = L[li].p;
      for (let k = 0; k < ps.length; k++) {
        const cur = ps[k].s <= t && (k + 1 >= ps.length || ps[k + 1].s > t);
        ws[k].className = 'w' + (ps[k].s > t ? ' fut' : cur ? ' cur' : '');
      }
      const u = Math.min(1, (t - L[li].s) / .12);
      leg.firstChild.style.opacity = u; leg.firstChild.style.display = 'inline-block'; leg.firstChild.style.transform = `translateY(${(1 - u) * 14}px)`;
    }
    // contadores
    contadores.forEach(k => {
      const u = Math.max(0, Math.min(1, (t - k.t0) / k.d)), e = 1 - Math.pow(1 - u, 3);
      k.el.textContent = k.pre + Math.round(k.valor * e).toLocaleString('pt-BR') + k.suf;
    });
    // grão
    const f = Math.floor(t * FPS);
    grao.style.backgroundImage = `url("${BASE}grao/${f % 6}.png")`;
    grao.style.backgroundPosition = `${(f * 137) % 512}px ${(f * 251) % 512}px`;
  }

  function seek(t) { t = Math.max(0, Math.min(DUR, t)); TL.seek(t, true); dinamico(t); }

  // ------------------------------------------------------------ pronto (fontes + imagens)
  const pronto = (async () => {
    await Promise.all(['400 100px Anton', '700 40px Caveat', '800 40px Manrope', 'italic 500 40px Fraunces'].map(f => document.fonts.load(f).catch(() => 0)));
    await document.fonts.ready;
    const imgs = [...document.images];
    await Promise.all(imgs.map(i => i.decode().catch(() => 0)));
    const pre = new Set(); cenas.forEach(c => [c.fundo, c.quadro, ...(c.quadros || [])].forEach(q => q && pre.add(imgBg(q))));
    for (let k = 0; k < 6; k++) pre.add(BASE + 'grao/' + k + '.png');
    await Promise.all([...pre].map(src => new Promise(r => { const i = new Image(); i.onload = i.onerror = r; i.src = src; })));
    seek(0);
    return true;
  })();
  window.__studio = { pronto, seek, duracao: DUR, fps: FPS, cenas: cenas.map(c => ({ t: c.t, tipo: c.tipo })) };

  // ------------------------------------------------------------ prévia com áudio
  if (RENDER) return;
  const audio = $('#audio'); audio.src = BASE + P.audio;
  const btn = $('#play'), scrub = $('#scrub'), tempo = $('#tempo'), lista = $('#cenas-lista');
  const fmt = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  cenas.forEach((c, i) => { const o = h('option', '', `${fmt(c.t)} · ${c.tipo}${c.titulo || c.nome ? ' · ' + String(c.titulo || c.nome).replace(/\*/g, '') : ''}`); o.value = c.t; lista.appendChild(o); });
  function escala() { const vw = innerWidth, vh = innerHeight - 56; stage.style.transform = `scale(${Math.min(vw / W, vh / H)})`; }
  addEventListener('resize', escala); escala();
  let tocando = false;
  function quadro() { if (!tocando) return; seek(audio.currentTime); atualizaUI(); requestAnimationFrame(quadro); }
  function atualizaUI() { tempo.textContent = fmt(audio.currentTime) + ' / ' + fmt(DUR); scrub.value = audio.currentTime / DUR * 1000; }
  function tocar() { if (tocando) { audio.pause(); tocando = false; btn.textContent = '▶'; } else { audio.play(); tocando = true; btn.textContent = '❚❚'; requestAnimationFrame(quadro); } }
  btn.onclick = tocar;
  addEventListener('keydown', e => { if (e.code === 'Space') { e.preventDefault(); tocar(); } });
  scrub.oninput = () => { audio.currentTime = scrub.value / 1000 * DUR; seek(audio.currentTime); atualizaUI(); };
  lista.onchange = () => { audio.currentTime = +lista.value; seek(audio.currentTime); atualizaUI(); };
  pronto.then(() => { const t0 = +(new URLSearchParams(location.search).get('t') || 0); audio.currentTime = t0; seek(t0); atualizaUI(); });
})();
