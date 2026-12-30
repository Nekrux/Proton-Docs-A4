// ==UserScript==
// @name         Proton Docs - foglio A4
// @namespace    kevin.local
// @version      4.0
// @description  Foglio A4 a schermo, rotella = una pagina
// @match        https://docs-editor.proton.me/*
// @grant        GM_addStyle
// ==/UserScript==

(() => {
  'use strict';

  // Misure in px (A4 a 96 dpi): modifica qui
  const W = 794, H = 1123, GAP = 32, MARGIN = 85;
  const LINE = 1.5; // interlinea
  const PITCH = H + GAP;
  const SEL = '[data-lexical-editor="true"]';

  GM_addStyle(`
    @media screen {
      :root body ${SEL}[contenteditable] {
        box-sizing: border-box !important;
        width: ${W}px !important;
        max-width: 100% !important;
        margin: ${GAP}px auto !important;
        padding: ${MARGIN}px !important;
        min-height: var(--a4-height, ${2 * PITCH - GAP}px) !important;
        border-radius: 4px !important;
        line-height: ${LINE} !important;
        /* colori presi dal tema Catppuccin di Stylus */
        background: repeating-linear-gradient(to bottom,
          var(--interaction-weak, #313244) 0 ${H}px,
          var(--background-norm, #1e1e2e) ${H}px ${PITCH}px) border-box !important;
      }
      :root body ${SEL}[contenteditable] p { line-height: ${LINE} !important; }
    }
  `);

  let pages = 2;
  let signature = '';
  let wanted = 2; // fogli aperti scorrendo

  // Regole a parte: il DOM dell'editor (Lexical) non viene toccato
  const pushStyle = GM_addStyle('');

  // Contatore in basso a destra: dice se lo script gira e cosa vede
  const badge = document.createElement('div');
  badge.style.cssText = 'position:fixed;right:12px;bottom:8px;z-index:99999;font:12px sans-serif;color:#cdd6f4;background:#313244;padding:3px 8px;border-radius:4px;pointer-events:none';

  function paginate() {
    const ed = document.querySelector(SEL);
    if (!ed) return;
    if (!badge.isConnected) document.body.append(badge);
    const blocks = [...ed.children];
    const sig = ed.offsetWidth + ':' + wanted + ':' + blocks.map(el => el.offsetHeight).join(',');
    if (sig === signature && pushStyle.isConnected) return;
    signature = sig;

    pushStyle.textContent = '';
    let css = '';
    let lastPage = 0;

    blocks.forEach((el, i) => {
      const rect = () => {
        const r = el.getBoundingClientRect();
        const o = ed.getBoundingClientRect().top;
        return { top: r.top - o, bottom: r.bottom - o, height: r.height };
      };
      let r = rect();
      let page = Math.floor(r.top / PITCH);
      let target = null;
      if (page > 0 && r.top < page * PITCH + MARGIN - 1) {
        target = page * PITCH + MARGIN;           // caduto nello stacco
      } else if (r.bottom > page * PITCH + H - MARGIN + 1 && r.height <= H - 2 * MARGIN) {
        target = (page + 1) * PITCH + MARGIN;     // non ci sta: pagina dopo
      }
      if (target !== null) {
        let margin = parseFloat(getComputedStyle(el).marginTop) || 0;
        let rule = '';
        // due passate: i margini adiacenti si fondono
        for (let k = 0; k < 2; k++) {
          margin += target - r.top;
          rule = `@media screen { :root body ${SEL}[contenteditable] > :nth-child(${i + 1}) { margin-top: ${margin}px !important; } }\n`;
          pushStyle.textContent = css + rule;
          r = rect();
        }
        css += rule;
      }
      lastPage = Math.max(lastPage, Math.floor((r.bottom - 1) / PITCH));
    });

    pages = Math.max(lastPage + 2, wanted);
    document.documentElement.style.setProperty('--a4-height', `${pages * PITCH - GAP}px`);
  }

  setInterval(() => {
    try {
      paginate();
      const ed = document.querySelector(SEL);
      if (ed) badge.textContent = `A4 v4.0 · ${pages} fogli · ${ed.children.length} blocchi`;
    } catch (err) {
      signature = '';
      badge.textContent = `A4 v4.0 errore: ${err.message}`;
      if (!badge.isConnected) document.body?.append(badge);
    }
  }, 200);

  // Clic sul vuoto sotto il testo: aggiunge righe vuote fino a quel punto
  let filling = false;
  window.addEventListener('click', async (e) => {
    if (filling || e.button !== 0 || e.shiftKey || !getSelection().isCollapsed) return;
    const ed = document.querySelector(SEL);
    if (!ed?.lastElementChild || ed.contentEditable !== 'true' || !ed.contains(e.target)) return;
    const y = e.clientY - ed.getBoundingClientRect().top; // relativo al foglio, regge lo scroll
    const bottom = () => ed.lastElementChild.getBoundingClientRect().bottom - ed.getBoundingClientRect().top;
    if (y <= bottom() + 30) return;
    filling = true;

    ed.focus();
    const range = document.createRange();
    range.selectNodeContents(ed.lastElementChild);
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    await new Promise(r => setTimeout(r, 50));

    for (let i = 0; i < 120 && bottom() < y; i++) {
      document.execCommand('insertParagraph');
      await new Promise(r => setTimeout(r, 15));
      paginate();
    }
    filling = false;
  });

  function scrollerOf(el) {
    for (let n = el.parentElement; n; n = n.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(n).overflowY) && n.scrollHeight > n.clientHeight) return n;
    }
    return document.scrollingElement;
  }

  // Rotella: una pagina per scatto. Shift = scroll normale, Ctrl = zoom
  window.addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.shiftKey || !e.deltaY) return;
    const ed = document.querySelector(SEL);
    if (!ed) return;
    const sc = scrollerOf(ed);
    if (!sc.contains(e.target)) return;

    const scTop = sc === document.scrollingElement ? 0 : sc.getBoundingClientRect().top;
    const base = ed.getBoundingClientRect().top - scTop + sc.scrollTop - GAP / 2;
    const view = sc.clientHeight;
    const max = sc.scrollHeight - view;

    const stops = [0];
    for (let i = 0; i < pages; i++) {
      const top = base + i * PITCH;
      stops.push(top);
      // finestra più bassa del foglio: fermata anche sul fondo pagina
      if (PITCH > view) stops.push(top + PITCH - view);
    }
    const sorted = stops.map(s => Math.round(Math.min(max, Math.max(0, s)))).sort((a, b) => a - b);

    const now = sc.scrollTop;
    const next = e.deltaY > 0
      ? sorted.find(s => s > now + 4)
      : sorted.reverse().find(s => s < now - 4);
    if (next === undefined) {
      // in fondo: nasce un altro foglio
      if (e.deltaY > 0 && pages < 100) {
        e.preventDefault();
        wanted = pages + 1;
        paginate();
      }
      return;
    }

    e.preventDefault();
    sc.scrollTo({ top: next, behavior: 'instant' });
  }, { passive: false, capture: true });
})();
