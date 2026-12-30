// ==UserScript==
// @name         Proton Docs - foglio A4
// @namespace    kevin.local
// @version      5.0
// @description  Fogli A4, scorrimento a pagina, clic sul vuoto con inserimento rapido
// @match        https://docs-editor.proton.me/*
// @grant        GM_addStyle
// @run-at       document-idle
// ==/UserScript==

(() => {
  'use strict';

  // "auto": Lexical se accessibile, altrimenti Enter ottimizzato.
  // "enter": solo execCommand('insertParagraph'), il metodo già funzionante.
  // "html": test sperimentale di insertHTML, solo su un documento di prova.
  const MODE = 'auto';
  const W = 794, H = 1123, GAP = 32, MARGIN = 85;
  const LINE = 1.5, PITCH = H + GAP;
  const MAX_INSERT = 120, MAX_PAGES = 100;
  const ENTER_BATCH = 16;
  const SEL = '[data-lexical-editor="true"]';
  const EDITOR = SEL + '[contenteditable]';

  GM_addStyle(`
    @media screen {
      :root body ${EDITOR} {
        box-sizing: border-box !important;
        width: ${W}px !important;
        max-width: 100% !important;
        margin: ${GAP}px auto !important;
        padding: ${MARGIN}px !important;
        min-height: var(--a4-height, ${2 * PITCH - GAP}px) !important;
        border-radius: 4px !important;
        line-height: ${LINE} !important;
        background: repeating-linear-gradient(to bottom,
          var(--interaction-weak, #313244) 0 ${H}px,
          var(--background-norm, #1e1e2e) ${H}px ${PITCH}px) border-box !important;
      }
      :root body ${EDITOR} p { line-height: ${LINE} !important; }
    }
  `);

  let pages = 2, wanted = 2, signature = '', filling = false;
  let lastEditor = null, metrics = null, result = '', interrupted = false;
  const pushStyle = GM_addStyle('');
  const quietStyle = GM_addStyle('');
  const badge = document.createElement('div');
  badge.style.cssText = 'position:fixed;right:12px;bottom:8px;z-index:99999;font:12px sans-serif;color:#cdd6f4;background:#313244;padding:3px 8px;border-radius:4px;pointer-events:none';

  const number = value => parseFloat(value) || 0;
  const editorOf = () => document.querySelector(SEL);
  const isWritable = ed => !!ed && ed.isConnected && ed.contentEditable === 'true';
  const isSimple = el => !!el && /^(P|H[1-6])$/.test(el.tagName);
  const isBlankP = el => !!el && el.tagName === 'P' &&
    !el.textContent.trim() && !el.querySelector('img,video,iframe,[contenteditable="false"]');
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  function rectOf(ed, el) {
    const r = el.getBoundingClientRect();
    const o = ed.getBoundingClientRect().top;
    return { top: r.top - o, bottom: r.bottom - o, height: r.height };
  }

  function bottom(ed) {
    return ed.lastElementChild ? rectOf(ed, ed.lastElementChild).bottom : MARGIN;
  }

  function paragraphMetrics(ed, last) {
    if (!last) return null;
    const s = getComputedStyle(last);
    const line = number(s.lineHeight) || number(s.fontSize) * LINE || 24;
    const box = number(s.paddingTop) + number(s.paddingBottom) +
      number(s.borderTopWidth) + number(s.borderBottomWidth);
    const marginTop = number(s.marginTop), marginBottom = number(s.marginBottom);
    // Somma prudenziale: se collassano, non aggiungiamo troppe righe.
    let spacing = Math.max(0, marginTop) + Math.max(0, marginBottom);
    const prev = last.previousElementSibling;
    if (isBlankP(last) && isBlankP(prev)) {
      spacing = Math.max(spacing,
        last.getBoundingClientRect().top - prev.getBoundingClientRect().bottom);
    }
    return {
      // Se l'ultimo blocco è un paragrafo normale, una riga vuota si
      // può stimare anche quando contiene testo: spesso basta un solo update.
      reliable: last.tagName === 'P',
      height: Math.max(1, isBlankP(last) ? last.getBoundingClientRect().height : line + box),
      spacing
    };
  }

  function paginate(force = false) {
    const ed = editorOf();
    if (!ed) return;
    if (ed !== lastEditor) {
      lastEditor = ed;
      signature = '';
      wanted = 2;
    }
    if (!badge.isConnected) document.body.append(badge);
    const blocks = [...ed.children];
    const sig = ed.offsetWidth + ':' + wanted + ':' + blocks.map(el => el.offsetHeight).join(',');
    if (!force && sig === signature && pushStyle.isConnected) return;
    signature = sig;

    pushStyle.textContent = '';
    // Misure naturali, prima dei margin-top artificiali.
    metrics = paragraphMetrics(ed, blocks.at(-1));

    let css = '', lastPage = 0;
    blocks.forEach((el, i) => {
      let r = rectOf(ed, el);
      const page = Math.max(0, Math.floor(r.top / PITCH));
      let target = null;
      if (page > 0 && r.top < page * PITCH + MARGIN - 1) {
        target = page * PITCH + MARGIN;
      } else if (r.bottom > page * PITCH + H - MARGIN + 1 &&
                 r.height <= H - 2 * MARGIN) {
        target = (page + 1) * PITCH + MARGIN;
      }
      if (target !== null) {
        let margin = number(getComputedStyle(el).marginTop);
        let rule = '';
        // Due passate per tenere conto del collasso dei margini.
        for (let k = 0; k < 2; k++) {
          margin += target - r.top;
          rule = `@media screen { :root body ${EDITOR} > :nth-child(${i + 1}) { margin-top: ${margin}px !important; } }\n`;
          pushStyle.textContent = css + rule;
          r = rectOf(ed, el);
        }
        css += rule;
      }
      lastPage = Math.max(lastPage, Math.floor((r.bottom - 1) / PITCH));
    });

    pages = Math.max(lastPage + 2, wanted);
    document.documentElement.style.setProperty('--a4-height', `${pages * PITCH - GAP}px`);
  }

  function updateBadge() {
    const ed = editorOf();
    if (ed) badge.textContent = `A4 v5.0 · ${pages} fogli · ${ed.children.length} blocchi` +
      (filling ? ' · inserimento…' : result ? ' · ' + result : '');
  }

  // Durante l'inserimento la paginazione è gestita dal codice del clic.
  setInterval(() => {
    if (filling) return;
    try {
      paginate();
      updateBadge();
    } catch (err) {
      signature = '';
      badge.textContent = 'A4 v5.0 errore: ' + err.message;
      if (!badge.isConnected) document.body?.append(badge);
    }
  }, 200);

  function writableY(y) {
    const page = Math.max(0, Math.floor(y / PITCH));
    // Nel margine ci si ferma all'ultima/prima riga scrivibile.
    return Math.max(page * PITCH + MARGIN + 1,
      Math.min(y, page * PITCH + H - MARGIN));
  }

  // Simula le righe in coordinate A4, compresi salti e margini.
  // Il numero è una stima prudenziale, poi si verifica il layout reale.
  function estimate(ed, y, limit) {
    if (!metrics?.reliable) return Math.min(1, limit);
    let b = bottom(ed), count = 0;
    const h = metrics.height, spacing = metrics.spacing;
    while (b < y - 1 && count < limit) {
      let top = b + spacing;
      const page = Math.max(0, Math.floor(top / PITCH));
      if (page > 0 && top < page * PITCH + MARGIN - 1) {
        top = page * PITCH + MARGIN;
      } else if (top + h > page * PITCH + H - MARGIN + 1) {
        top = (page + 1) * PITCH + MARGIN;
      }
      b = top + h;
      count++;
    }
    return Math.max(1, count);
  }

  function scrollerOf(el) {
    for (let n = el.parentElement; n; n = n.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(n).overflowY) &&
          n.scrollHeight > n.clientHeight) return n;
    }
    return document.scrollingElement;
  }

  function moveCaretToEnd(ed) {
    const last = ed.lastElementChild;
    if (!last || !isWritable(ed)) return false;
    ed.focus({ preventScroll: true });
    const selection = getSelection();
    if (!selection) return false;
    const range = document.createRange();
    range.selectNodeContents(last);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
  }

  function caretOnLastBlock(ed) {
    const sel = getSelection();
    const last = ed.lastElementChild;
    return !!(sel?.isCollapsed && last &&
      (last.contains(sel.anchorNode) ||
       (sel.anchorNode === ed && sel.anchorOffset === ed.childNodes.length)));
  }

  // Restituisce true quando Lexical (o il browser) ha davvero aggiunto blocchi.
  // Prima aspetta soltanto microtask: nessun frame/attesa fissa.
  // Se non basta, lascia elaborare alcuni task del browser.
  async function waitForBlocks(ed, previous, keepScroll) {
    for (let i = 0; i < 4; i++) {
      await Promise.resolve();
      keepScroll();
      if (ed.childElementCount > previous) return true;
    }
    for (const delay of [0, 4, 12, 24]) {
      await pause(delay);
      keepScroll();
      if (!isWritable(ed)) return false;
      if (ed.childElementCount > previous) return true;
    }
    return false;
  }

  // Accesso al modello Lexical dal sandbox di Firefox.
  // Non inietta script, non espone funzioni globali e non usa rete.
  function lexicalAccess(ed) {
    try {
      const raw = ed.wrappedJSObject || ed;
      const editor = raw.__lexicalEditor;
      if (!editor || typeof editor.update !== 'function' ||
          typeof editor.isEditable !== 'function' || !editor.isEditable()) {
        return null;
      }
      return { editor, bridge: !!ed.wrappedJSObject };
    } catch (err) {
      console.debug('[A4] Lexical non accessibile', err);
      return null;
    }
  }

  // La selezione è creata nel MODELLO, non letta da una selezione DOM
  // che potrebbe essere ancora obsoleta dopo il clic nel foglio vuoto.
  function lexicalInsert(access, count, merge) {
    const { editor, bridge } = access;
    let attempted = 0, error = null, ran = false;
    const update = () => {
      ran = true;
      try {
        const state = editor._pendingEditorState;
        const root = state?._nodeMap?.get('root');
        const last = root?.getLastChild();
        if (!last || typeof last.selectEnd !== 'function') {
          throw new Error('Modello o selezione Lexical non disponibile');
        }
        let selection = last.selectEnd();
        for (let i = 0; i < count; i++) {
          selection = editor._pendingEditorState?._selection || selection;
          if (!selection?.isCollapsed?.() || typeof selection.insertParagraph !== 'function') {
            throw new Error('RangeSelection non disponibile');
          }
          // Segna il tentativo prima della mutazione: niente retry ciechi.
          attempted++;
          selection.insertParagraph();
        }
      } catch (err) {
        error = String(err);
      }
    };
    try {
      const opts = { discrete: true, tag: merge ? 'history-merge' : 'history-push' };
      // In content scope Firefox deve poter chiamare il callback e leggere
      // le opzioni; in page scope si usano direttamente.
      if (bridge && typeof exportFunction === 'function' && typeof cloneInto === 'function') {
        const page = window.wrappedJSObject || window;
        editor.update(exportFunction(update, page), cloneInto(opts, page));
      } else {
        editor.update(update, opts);
      }
    } catch (err) {
      error = String(err);
    }
    if (error || !ran) console.debug('[A4] Lexical:', error || 'callback non eseguito');
    return { attempted, error, ran };
  }

  // Primo tentativo: una transazione nativa per tutte le righe stimate.
  async function tryLexical(ed, y, keepScroll) {
    const access = lexicalAccess(ed);
    if (!access) return { count: 0, stop: false };
    let count = 0;
    for (let round = 0; round < 4 && !interrupted && count < MAX_INSERT && bottom(ed) < y - 1; round++) {
      if (!isWritable(ed) || !isSimple(ed.lastElementChild)) break;
      const requested = estimate(ed, y, MAX_INSERT - count);
      const before = ed.childElementCount;
      const res = lexicalInsert(access, requested, count > 0);
      if (!res.attempted) return { count, stop: !res.ran && !res.error };
      const changed = await waitForBlocks(ed, before, keepScroll);
      if (!changed) {
        // La transazione potrebbe essere stata accettata ma non riconciliata.
        // Non ripetiamo alla cieca lo stesso inserimento con un altro metodo.
        return { count, stop: true };
      }
      count += ed.childElementCount - before;
      paginate(true);
      keepScroll();
      if (res.error || !isBlankP(ed.lastElementChild)) return { count, stop: true };
    }
    return { count, stop: false };
  }

  // Disponibile solo scegliendo MODE='html'. Firefox/Lexical possono
  // ignorare o normalizzare i paragrafi vuoti: non è il metodo predefinito.
  async function tryHTML(ed, y, keepScroll) {
    const n = estimate(ed, y, MAX_INSERT);
    const before = ed.childElementCount;
    const last = ed.lastElementChild;
    const markup = last.innerHTML;
    const ok = document.execCommand('insertHTML', false, '<p><br></p>'.repeat(n));
    const changed = await waitForBlocks(ed, before, keepScroll);
    if (changed) {
      paginate(true);
      keepScroll();
      return { count: ed.childElementCount - before, stop: !isBlankP(ed.lastElementChild) };
    }
    // Se il browser segnala successo o l'ultimo blocco è cambiato senza
    // aumentare il numero di blocchi, l'esito è ambiguo: fermati.
    return { count: 0, stop: ok || last !== ed.lastElementChild || last.innerHTML !== markup };
  }

  // Metodo collaudato dall'utente, ma senza setTimeout(15) ad ogni Enter.
  async function fillWithEnter(ed, y, keepScroll, already) {
    let count = already;
    while (!interrupted && isWritable(ed) && editorOf() === ed && count < MAX_INSERT && bottom(ed) < y - 1) {
      if (!isSimple(ed.lastElementChild)) break;
      const batch = estimate(ed, y, Math.min(ENTER_BATCH, MAX_INSERT - count));
      let made = 0, stalled = false;
      for (let i = 0; i < batch && !interrupted && count < MAX_INSERT; i++) {
        if (!isWritable(ed) || !isSimple(ed.lastElementChild)) break;
        if (!caretOnLastBlock(ed)) {
          if (!moveCaretToEnd(ed)) break;
          await Promise.resolve();
        }
        const before = ed.childElementCount;
        document.execCommand('insertParagraph', false, null);
        const changed = await waitForBlocks(ed, before, keepScroll);
        if (!changed) { stalled = true; break; }
        const added = ed.childElementCount - before;
        count += added;
        made += added;
        if (!isBlankP(ed.lastElementChild)) break;
      }
      paginate(true);
      keepScroll();
      if (stalled || made === 0 || !isBlankP(ed.lastElementChild)) break;
    }
    return count;
  }

  // Se l'utente interagisce durante un fallback lento, non spostare più
  // il suo cursore e non continuare a inserire paragrafi.
  for (const type of ['pointerdown', 'keydown']) {
    window.addEventListener(type, ev => {
      if (filling && ev.isTrusted) interrupted = true;
    }, true);
  }

  // Clic sul vuoto DOPO l'ultimo blocco: nessun clic sul testo esistente
  // viene intercettato. Margini e stacchi rimangono virtuali.
  window.addEventListener('click', async e => {
    const selection = getSelection();
    if (filling || e.button !== 0 || e.shiftKey || e.ctrlKey ||
        e.altKey || e.metaKey || !selection?.isCollapsed) return;
    const ed = editorOf();
    if (!isWritable(ed) || !ed.lastElementChild || !ed.contains(e.target)) return;
    const rawY = e.clientY - ed.getBoundingClientRect().top;
    if (rawY <= bottom(ed) + 30) return;

    if (!isSimple(ed.lastElementChild)) {
      result = 'aggiungi prima un paragrafo dopo l’ultimo blocco';
      updateBadge();
      return;
    }
    const y = writableY(rawY);
    if (y <= bottom(ed) + 1) return;
    e.preventDefault();
    filling = true;
    interrupted = false;
    result = '';
    const begin = performance.now();
    const sc = scrollerOf(ed);
    const scrollTop = sc.scrollTop, scrollLeft = sc.scrollLeft;
    const keepScroll = () => {
      if (!interrupted && (sc.scrollTop !== scrollTop || sc.scrollLeft !== scrollLeft)) {
        sc.scrollTo({ top: scrollTop, left: scrollLeft, behavior: 'instant' });
      }
    };
    let count = 0, method = '', uncertain = false;

    // Nasconde solo il cursore durante i microtask/task, non il documento.
    // Evita anche che i paragrafi nuovi mostrino il loro cursore in movimento.
    quietStyle.textContent = `@media screen {
      :root body ${EDITOR}, :root body ${EDITOR} * { caret-color: transparent !important; }
    }`;

    try {
      paginate(true);
      if (!moveCaretToEnd(ed)) throw new Error('Impossibile posizionare il cursore');
      // Una sola attesa iniziale: sincronizza la selezione con Lexical.
      await pause(0);
      keepScroll();

      // In caso di click su margine o cambio del layout non inserire nulla.
      if (interrupted || !isWritable(ed) || editorOf() !== ed) return;

      if (MODE === 'auto' || MODE === 'html') {
        const attempt = MODE === 'auto'
          ? await tryLexical(ed, y, keepScroll)
          : await tryHTML(ed, y, keepScroll);
        count = attempt.count;
        uncertain = attempt.stop;
        if (count || uncertain) method = MODE === 'auto' ? 'Lexical' : 'HTML';
      }

      if (!interrupted && !uncertain && bottom(ed) < y - 1 && count < MAX_INSERT) {
        if (!moveCaretToEnd(ed)) throw new Error('Selezione non disponibile');
        // Firefox può aggiornare selectionchange in un task separato.
        await pause(0);
        keepScroll();
        count = await fillWithEnter(ed, y, keepScroll, count);
        method = method ? method + '+Enter' : 'Enter';
      }

      if (isWritable(ed) && editorOf() === ed) {
        paginate(true);
        if (!interrupted) moveCaretToEnd(ed);
        keepScroll();
      }

      const elapsed = Math.round(performance.now() - begin);
      const reached = isWritable(ed) && bottom(ed) >= y - 1;
      result = `${method || MODE}: +${count} · ${elapsed} ms` +
        (!reached ? ' · ' + (interrupted ? 'interrotto' : uncertain ? 'esito incerto' : 'fermo prima del clic') : '');
      console.info('[A4]', { method, count, elapsed, reached, uncertain, targetY: y });
    } catch (err) {
      signature = '';
      result = 'errore: ' + err.message;
      console.error('[A4]', err);
    } finally {
      quietStyle.textContent = '';
      filling = false;
      keepScroll();
      updateBadge();
    }
  });

  // Rotella: una pagina per scatto. Shift = scroll normale, Ctrl = zoom.
  window.addEventListener('wheel', e => {
    if (e.ctrlKey || e.shiftKey || !e.deltaY || filling) return;
    const ed = editorOf();
    if (!ed) return;
    const sc = scrollerOf(ed);
    if (!sc.contains(e.target)) return;
    const scTop = sc === document.scrollingElement ? 0 : sc.getBoundingClientRect().top;
    const base = ed.getBoundingClientRect().top - scTop + sc.scrollTop - GAP / 2;
    const view = sc.clientHeight;
    const max = Math.max(0, sc.scrollHeight - view);
    const stops = [0];
    for (let i = 0; i < pages; i++) {
      const top = base + i * PITCH;
      stops.push(top);
      if (PITCH > view) stops.push(top + PITCH - view);
    }
    const sorted = [...new Set(stops.map(s => Math.round(Math.min(max, Math.max(0, s)))))]
      .sort((a, b) => a - b);
    const now = sc.scrollTop;
    const next = e.deltaY > 0 ? sorted.find(s => s > now + 4)
      : sorted.reverse().find(s => s < now - 4);
    if (next === undefined) {
      if (e.deltaY > 0 && pages < MAX_PAGES) {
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
