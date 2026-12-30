// ==UserScript==
// @name         Proton Docs - foglio A4 GPT
// @namespace    GPT
// @version      5.3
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
  const MAX_INSERT = 5000, MAX_PAGES = 100;
  const LEXICAL_BATCH = 160;
  const ENTER_BATCH = 32;
  const SMOOTH_WHEEL = true, WHEEL_LOCK_MS = 170;
  const SCROLL_DURATION = 240, PAGE_TOP_OFFSET = GAP / 2;
  const SEL = '[data-lexical-editor="true"]';
  const EDITOR = SEL + '[contenteditable]';

  GM_addStyle(`
    @media screen {
      :root body ${EDITOR} {
        box-sizing: border-box !important;
        width: ${W}px !important;
        max-width: 100% !important;
        margin: ${GAP}px auto !important;
        margin-bottom: var(--a4-tail, ${GAP}px) !important;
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
  badge.id = 'proton-a4-gpt-badge';
  GM_addStyle('@media print { #proton-a4-gpt-badge { display: none !important; } }');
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

  // Leggi il layout naturale in blocco, calcola i salti in memoria,
  // applica la paginazione con al massimo due stylesheet.
  function paginate(force = false) {
    const ed = editorOf();
    if (!ed) return;
    if (ed !== lastEditor) {
      lastEditor = ed;
      signature = '';
      wanted = 2;
      document.documentElement.style.removeProperty?.('--a4-tail');
    }
    if (!badge.isConnected) document.body.append(badge);
    const blocks = [...ed.children];
    const sig = ed.offsetWidth + ':' + wanted + ':' + blocks.map(el => el.offsetHeight).join(',');
    if (!force && sig === signature && pushStyle.isConnected) return;
    signature = sig;

    pushStyle.textContent = '';
    metrics = paragraphMetrics(ed, blocks.at(-1));

    const origin = ed.getBoundingClientRect().top;
    const natural = blocks.map(el => {
      const r = el.getBoundingClientRect(), style = getComputedStyle(el);
      return {
        top: r.top - origin, bottom: r.bottom - origin, height: r.height,
        mt: number(style.marginTop), mb: number(style.marginBottom)
      };
    });

    const rules = [];
    let shift = 0;
    for (let i = 0; i < natural.length; i++) {
      const n = natural[i];
      const top = n.top + shift, b = n.bottom + shift;
      const page = Math.max(0, Math.floor(top / PITCH));
      let target = null;
      if (page > 0 && top < page * PITCH + MARGIN - 1) {
        target = page * PITCH + MARGIN;
      } else if (b > page * PITCH + H - MARGIN + 1 && n.height <= H - 2 * MARGIN) {
        target = (page + 1) * PITCH + MARGIN;
      }
      if (target === null) continue;
      const delta = target - top;
      let margin = n.mt + delta;
      const prev = natural[i - 1];
      // Stima l'effetto del collasso dei margini adiacenti.
      if (prev && n.mt >= 0 && prev.mb >= 0) {
        const gap = n.top - prev.bottom;
        if (Math.abs(gap - Math.max(n.mt, prev.mb)) < 1.5) {
          margin = gap + delta;
        }
      }
      rules.push({ index: i, target, margin });
      shift += delta;
    }

    const apply = () => {
      pushStyle.textContent = rules.length ? '@media screen {\n' +
        rules.map(r => `:root body ${EDITOR} > :nth-child(${r.index + 1}) { margin-top: ${r.margin}px !important; }`).join('\n') +
        '\n}' : '';
    };

    if (rules.length) {
      apply();
      // Una sola lettura dopo l'applicazione; corregge eventuali margini
      // collassati in modo diverso dal previsto.
      const o = ed.getBoundingClientRect().top;
      const actual = rules.map(r => blocks[r.index].getBoundingClientRect().top - o);
      let accumulated = 0, corrected = false;
      rules.forEach((r, i) => {
        const diff = r.target - actual[i] - accumulated;
        if (Math.abs(diff) <= 1) return;
        const margin = Math.max(natural[r.index].mt, r.margin + diff);
        accumulated += margin - r.margin;
        corrected ||= Math.abs(margin - r.margin) > 0.1;
        r.margin = margin;
      });
      if (corrected) apply();
    }

    const finalOrigin = ed.getBoundingClientRect().top;
    let lastPage = 0;
    for (const el of blocks) {
      const b = el.getBoundingClientRect().bottom - finalOrigin;
      lastPage = Math.max(lastPage, Math.floor((b - 1) / PITCH));
    }

    pages = Math.max(lastPage + 2, wanted);
    const height = `${pages * PITCH - GAP}px`;
    if (document.documentElement.style.getPropertyValue?.('--a4-height') !== height) {
      document.documentElement.style.setProperty('--a4-height', height);
    }
  }

  function updateBadge() {
    const ed = editorOf();
    if (ed) badge.textContent = `A4 v5.3 · ${pages} fogli · ${ed.children.length} blocchi` +
      (filling ? ' · inserimento… ' + result : result ? ' · ' + result : '');
  }

  // Non misurare tutti i paragrafi cinque volte al secondo a riposo.
  let watched = null, dirty = true;
  const changeObserver = typeof MutationObserver === 'function'
    ? new MutationObserver(() => { dirty = true; }) : null;
  const resizeObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => { dirty = true; }) : null;

  window.addEventListener('resize', () => { dirty = true; });
  window.addEventListener('load', event => {
    if (event.target && event.target.nodeType && watched?.contains(event.target)) dirty = true;
  }, true);
  document.fonts?.ready.then(() => { dirty = true; });

  setInterval(() => {
    if (filling) return;
    try {
      const ed = editorOf();
      if (ed !== watched) {
        changeObserver?.disconnect();
        resizeObserver?.disconnect();
        watched = ed;
        dirty = true;
        if (ed) {
          changeObserver?.observe(ed, {
            subtree: true, childList: true, characterData: true,
            attributes: true, attributeFilter: ['style', 'class', 'width', 'height']
          });
          resizeObserver?.observe(ed);
        }
      }
      if (dirty || !changeObserver) {
        dirty = false;
        paginate();
      }
      updateBadge();
    } catch (err) {
      signature = '';
      dirty = true;
      badge.textContent = 'A4 v5.3 errore: ' + err.message;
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

  function moveCaretToEnd(ed, last = ed.lastElementChild) {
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

  // Se una stima è andata oltre il punto desiderato, scegli la prima
  // riga vuota che raggiunge il clic, non necessariamente l'ultima.
  function moveCaretToY(ed, y) {
    const origin = ed.getBoundingClientRect().top;
    for (const block of ed.children) {
      if (block.getBoundingClientRect().bottom - origin >= y - 1) {
        return isSimple(block) && moveCaretToEnd(ed, block);
      }
    }
    return false;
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
      if (ed.childElementCount > previous) return true;
    }
    for (const delay of [0, 4, 12, 24]) {
      // Ripristina lo scroll solo se stiamo cedendo un task al browser.
      keepScroll();
      await pause(delay);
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
    while (!interrupted && isWritable(ed) && editorOf() === ed && count < MAX_INSERT && bottom(ed) < y - 1) {
      if (!isWritable(ed) || !isSimple(ed.lastElementChild)) break;
      const requested = estimate(ed, y, Math.min(LEXICAL_BATCH, MAX_INSERT - count));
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
      paginate();
      keepScroll();
      if (res.error || !isBlankP(ed.lastElementChild)) return { count, stop: true };
      result = '+' + count;
      updateBadge();
      if (bottom(ed) < y - 1 && count < MAX_INSERT) await pause(0);
    }
    return { count, stop: false };
  }

  // Disponibile solo scegliendo MODE='html'. Firefox/Lexical possono
  // ignorare o normalizzare i paragrafi vuoti: non è il metodo predefinito.
  async function tryHTML(ed, y, keepScroll) {
    const n = estimate(ed, y, Math.min(LEXICAL_BATCH, MAX_INSERT));
    const before = ed.childElementCount;
    const last = ed.lastElementChild;
    const markup = last.innerHTML;
    const ok = document.execCommand('insertHTML', false, '<p><br></p>'.repeat(n));
    const changed = await waitForBlocks(ed, before, keepScroll);
    if (changed) {
      paginate();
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
      paginate();
      keepScroll();
      if (stalled || made === 0 || !isBlankP(ed.lastElementChild)) break;
      result = '+' + count;
      updateBadge();
      if (bottom(ed) < y - 1 && count < MAX_INSERT) await pause(0);
    }
    return count;
  }

  // Coordinate di clic indipendenti dallo scroll e dal modello Lexical.
  let lastWheel = -Infinity, wheelTarget = null;
  let pointer = null, completedPointer = null, queuedFill = null;
  let cancelledByEscape = false;

  function stopWheel(sc) {
    // Interrompi anche un'animazione JS in corso. Il clic resta
    // ancorato al punto effettivamente visibile, non al target futuro.
    if (wheelTarget?.frame != null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(wheelTarget.frame);
    }
    wheelTarget = null;
    if (sc) {
      sc.scrollTo({ top: sc.scrollTop, left: sc.scrollLeft, behavior: 'instant' });
    }
    lastWheel = -Infinity;
  }

  function plainClick(e) {
    return e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey;
  }

  function blankTarget(ed, clientY) {
    const raw = clientY - ed.getBoundingClientRect().top;
    if (raw <= bottom(ed) + 30 || raw < 0 ||
        raw > ed.getBoundingClientRect().height + 1) return null;
    const y = writableY(raw);
    return y > bottom(ed) + 1 ? y : null;
  }

  function swallow(e) {
    e.preventDefault();
    e.stopImmediatePropagation?.();
  }

  // Il pointerdown sul vuoto non deve diventare una selezione del
  // testo esistente. Su testo e controlli, invece, nessuna interferenza.
  window.addEventListener('pointerdown', e => {
    if (wheelTarget) stopWheel(wheelTarget.sc);
    if (e.button !== 0 || e.pointerType === 'touch') return;
    if (filling) interrupted = true;
    queuedFill = null;
    pointer = null;
    completedPointer = null;
    const ed = editorOf();
    if (!isWritable(ed) || !ed.contains(e.target)) return;
    const sc = scrollerOf(ed);
    stopWheel(sc);
    const y = plainClick(e) && ed.lastElementChild
      ? blankTarget(ed, e.clientY) : null;

    pointer = {
      id: e.pointerId, ed, y, x: e.clientX, cy: e.clientY,
      moved: false
    };
    if (y !== null) swallow(e);
  }, { capture: true, passive: false });

  window.addEventListener('pointermove', e => {
    if (pointer?.id !== e.pointerId) return;
    if (typeof e.buttons === 'number' && !(e.buttons & 1)) { pointer = null; return; }
    if (Math.hypot(e.clientX - pointer.x, e.clientY - pointer.cy) > 7) {
      pointer.moved = true;
    }
  }, true);

  window.addEventListener('pointerup', e => {
    if (!pointer || pointer.id !== e.pointerId) return;
    const p = pointer;
    pointer = null;
    const blank = p.y !== null;
    completedPointer = {
      timestamp: performance.now(), x: e.clientX, y: e.clientY, blank
    };
    if (!blank) return;
    swallow(e);
    if (p.moved || Math.hypot(e.clientX - p.x, e.clientY - p.cy) > 7 ||
        !plainClick(e) || editorOf() !== p.ed ||
        !p.ed.contains(e.target)) return;
    return requestFill(p.ed, p.y);
  }, { capture: true, passive: false });

  window.addEventListener('pointercancel', () => { pointer = null; }, true);
  window.addEventListener('blur', () => { pointer = null; }, true);

  // Il click generato dopo pointerup non deve riposizionare il cursore.
  // Fallback per i browser/input che inviano solo click.
  window.addEventListener('click', e => {
    const p = completedPointer;
    completedPointer = null;
    if (p && performance.now() - p.timestamp < 700 &&
        Math.hypot(e.clientX - p.x, e.clientY - p.y) < 8) {
      if (p.blank) swallow(e);
      return;
    }
    if (!plainClick(e) || !getSelection()?.isCollapsed) return;
    const ed = editorOf();
    if (!isWritable(ed) || !ed.lastElementChild || !ed.contains(e.target)) return;
    stopWheel(scrollerOf(ed));
    const y = blankTarget(ed, e.clientY);
    if (y === null) return;
    swallow(e);
    return requestFill(ed, y);
  }, { capture: true, passive: false });

  // Evita che la digitazione finisca sulla vecchia pagina mentre si
  // completano i blocchi. Escape interrompe l'operazione.
  window.addEventListener('keydown', e => {
    if (!filling || !e.isTrusted) return;
    const ed = editorOf();
    if (e.key === 'Escape') {
      cancelledByEscape = true;
      interrupted = true;
      queuedFill = null;
      swallow(e);
    } else if (ed && ed.contains(e.target)) {
      swallow(e);
    }
  }, true);

  // Solo un riempimento alla volta; un nuovo clic sostituisce quello
  // precedente, senza lasciare lo script bloccato nello stato filling.
  async function requestFill(ed, y) {
    queuedFill = { ed, y };
    if (filling) { interrupted = true; return; }
    while (queuedFill && !filling) {
      const job = queuedFill;
      queuedFill = null;
      await fillAt(job.ed, job.y);
    }
  }

  async function fillAt(ed, y) {
    if (!isWritable(ed) || editorOf() !== ed || !ed.lastElementChild) return;
    if (!isSimple(ed.lastElementChild)) {
      result = 'aggiungi prima un paragrafo dopo l’ultimo blocco';
      updateBadge();
      return;
    }
    // Un inserimento precedente potrebbe aver già raggiunto il nuovo clic.
    if (y <= bottom(ed) + 1) {
      if (moveCaretToY(ed, y)) {
        result = 'cursore posizionato';
        updateBadge();
      }
      return;
    }

    const sc = scrollerOf(ed);
    if (!sc) return;
    filling = true;
    interrupted = false;
    cancelledByEscape = false;
    result = '';
    const begin = performance.now();
    const scrollTop = sc.scrollTop, scrollLeft = sc.scrollLeft;
    const keepScroll = () => {
      if (!interrupted && (sc.scrollTop !== scrollTop || sc.scrollLeft !== scrollLeft)) {
        sc.scrollTo({ top: scrollTop, left: scrollLeft, behavior: 'instant' });
      }
    };
    let count = 0, method = '', uncertain = false;

    // Nasconde solo il cursore durante i microtask/task, non il documento.
    // Evita anche che i paragrafi nuovi mostrino il loro cursore in movimento.
    try {
      quietStyle.textContent = `@media screen {
        :root body ${EDITOR}, :root body ${EDITOR} * { caret-color: transparent !important; }
      }`;
      paginate();
      if (!moveCaretToEnd(ed)) throw new Error('Impossibile posizionare il cursore');
      // Una sola attesa iniziale: sincronizza la selezione con Lexical.
      await pause(0);
      keepScroll();

      // In caso di click su margine o cambio del layout non inserire nulla.
      if (interrupted || !isWritable(ed) || editorOf() !== ed) {
        if (cancelledByEscape && ed.contains(document.activeElement)) ed.blur();
        result = 'interrotto';
        return;
      }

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
        paginate();
        if (!interrupted && bottom(ed) >= y - 1) {
          moveCaretToY(ed, y);
          keepScroll();
        } else if (!interrupted || cancelledByEscape) {
          // Nessun cursore lasciato attivo su una pagina fuori vista.
          if (ed.contains(document.activeElement)) ed.blur();
        }
      }

      const elapsed = Math.round(performance.now() - begin);
      const reached = isWritable(ed) && bottom(ed) >= y - 1;
      result = `${method || MODE}: +${count} · ${elapsed} ms` +
        (!reached ? ' · ' + (interrupted ? 'interrotto' : uncertain ? 'esito incerto: riclicca' : 'non raggiunto: riclicca') : '');
      console.info('[A4]', { method, count, elapsed, reached, uncertain, targetY: y });
    } catch (err) {
      signature = '';
      if (!interrupted && ed.contains(document.activeElement)) ed.blur();
      result = 'errore: ' + err.message;
      console.error('[A4]', err);
    } finally {
      filling = false;
      quietStyle.textContent = '';
      keepScroll();
      updateBadge();
    }
  }

  // ================================================================
  // ROTELLA: un solo punto di arresto per pagina, in alto.
  // ================================================================

  function scrollGeometry(ed, sc) {
    const er = ed.getBoundingClientRect();
    const isDocument = sc === document.scrollingElement;
    const sr = isDocument ? null : sc.getBoundingClientRect();

    // Le coordinate visuali possono differire dai pixel di scroll
    // in presenza di zoom/trasformazioni CSS.
    const scScale = !isDocument && sc.offsetHeight > 0
      ? sr.height / sc.offsetHeight || 1 : 1;
    const edScale = ed.offsetHeight > 0
      ? er.height / ed.offsetHeight || 1 : 1;
    const portTop = isDocument ? 0
      : Math.max(0, sr.top + (sc.clientTop || 0) * scScale);

    let visibleTop = portTop;
    const scrollPadding = number(getComputedStyle(sc).scrollPaddingTop);
    visibleTop += Math.max(0, scrollPadding * scScale);

    // Se Proton sovrappone una barra sticky/fixed allo scrollport,
    // allinea il foglio sotto la barra, non dietro di essa.
    if (typeof document.elementFromPoint === 'function' &&
        Number.isFinite(er.left) && Number.isFinite(er.width)) {
      const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
      const x = Math.max(1, Math.min(viewportWidth - 1, er.left + er.width / 2));
      const probe = Math.min(170, sc.clientHeight * scScale / 3);
      for (let dy = 1; dy <= probe; dy += 20) {
        const hit = document.elementFromPoint(x, portTop + dy);
        for (let n = hit; n && n !== document.body && n !== sc && n !== ed; n = n.parentElement) {
          if (n.contains(ed)) continue;
          const pos = getComputedStyle(n).position;
          if (pos !== 'fixed' && pos !== 'sticky') continue;
          const r = n.getBoundingClientRect();
          if (r.height > 0 && r.height <= 220 && r.top <= portTop + probe &&
              r.bottom > portTop && r.bottom <= portTop + probe + 80) {
            visibleTop = Math.max(visibleTop, r.bottom);
          }
        }
      }
    }

    return {
      // Primo foglio appena al di sotto del limite visibile.
      first: sc.scrollTop + (er.top - visibleTop - PAGE_TOP_OFFSET * edScale) / scScale,
      pitch: PITCH * edScale / scScale,
      max: Math.max(0, sc.scrollHeight - sc.clientHeight),
      scScale, edScale
    };
  }

  function pageTop(g, index) {
    return Math.max(0, Math.round(g.first + index * g.pitch));
  }

  function nextPageIndex(g, scrollTop, direction) {
    const position = (scrollTop - g.first) / g.pitch;
    // Piccole differenze di arrotondamento non fanno saltare un foglio.
    const epsilon = 5 / g.pitch;
    if (direction > 0) {
      return Math.max(0, Math.floor(position + epsilon)) + 1;
    }
    return Math.max(0, Math.ceil(position - epsilon) - 1);
  }

  function makePageReachable(ed, sc, index) {
    if (lastEditor !== ed) paginate();
    if (index >= pages) {
      if (index >= MAX_PAGES) return null;
      wanted = Math.max(wanted, index + 1);
      paginate();
      updateBadge();
    }

    let g = scrollGeometry(ed, sc);
    let top = pageTop(g, index);

    // Gli ultimi fogli devono raggiungere la stessa posizione degli altri,
    // anche su monitor alti. Aggiungi soltanto spazio dopo il documento.
    if (top > g.max + 1) {
      const style = document.documentElement.style;
      const existing = number(style.getPropertyValue?.('--a4-tail')) || GAP;
      const deficit = (top - g.max) * g.scScale / g.edScale;
      style.setProperty('--a4-tail', Math.ceil(existing + deficit + 4) + 'px');
      g = scrollGeometry(ed, sc);
      top = pageTop(g, index);
    }

    // Alcuni contenitori ignorano il margin-bottom nell'area di scroll.
    // Una pagina virtuale aggiuntiva rende raggiungibile l'ancora.
    for (let i = 0; top > g.max + 1 && pages < MAX_PAGES && i < 3; i++) {
      wanted = pages + 1;
      paginate();
      g = scrollGeometry(ed, sc);
      top = pageTop(g, index);
    }
    updateBadge();
    return { top: Math.min(top, g.max), index };
  }

  function snapToPage(ed, sc, destination) {
    if (wheelTarget?.frame != null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(wheelTarget.frame);
    }
    const start = sc.scrollTop, end = destination.top;
    const job = { ed, sc, index: destination.index, frame: null };
    wheelTarget = job;

    function finish() {
      if (wheelTarget !== job) return;
      // Ricalcola l'ultima coordinata dopo eventuali variazioni di layout.
      const g = scrollGeometry(ed, sc);
      const exact = Math.min(g.max, pageTop(g, job.index));
      sc.scrollTo({ top: exact, left: sc.scrollLeft, behavior: 'instant' });
      wheelTarget = null;
    }

    if (!SMOOTH_WHEEL || Math.abs(end - start) < 2 ||
        typeof requestAnimationFrame !== 'function') {
      finish();
      return;
    }

    const begun = performance.now();
    const frame = timestamp => {
      if (wheelTarget !== job) return;
      if (editorOf() !== ed || filling || pointer) {
        stopWheel(sc);
        return;
      }
      const t = Math.max(0, Math.min(1, (timestamp - begun) / SCROLL_DURATION));
      // Easing monotono, senza rimbalzi né overshoot.
      const eased = 1 - Math.pow(1 - t, 3);
      if (t >= 1) {
        finish();
      } else {
        sc.scrollTo({
          top: start + (end - start) * eased,
          left: sc.scrollLeft,
          behavior: 'instant'
        });
        job.frame = requestAnimationFrame(frame);
      }
    };
    job.frame = requestAnimationFrame(frame);
  }

  // Shift = scroll libero; Ctrl = zoom.
  // Un nuovo foglio viene aperto e raggiunto nello stesso scatto.
  window.addEventListener('wheel', e => {
    if (!e.deltaY) return;
    const ed = editorOf();
    if (!ed) return;
    const sc = scrollerOf(ed);
    if (!sc || !sc.contains(e.target)) return;

    if (e.ctrlKey || e.shiftKey) {
      if (wheelTarget) stopWheel(wheelTarget.sc);
      return;
    }

    // Recupera un pointerup eventualmente perso fuori dall'iframe.
    if (pointer && typeof e.buttons === 'number' && !(e.buttons & 1)) {
      pointer = null;
    }
    if (filling || pointer) {
      e.preventDefault();
      return;
    }

    const nowTime = performance.now();
    if (SMOOTH_WHEEL && nowTime - lastWheel < WHEEL_LOCK_MS) {
      e.preventDefault();
      return;
    }

    const direction = Math.sign(e.deltaY);
    if (lastEditor !== ed) paginate();
    const g = scrollGeometry(ed, sc);
    const index = wheelTarget?.ed === ed && wheelTarget.sc === sc
      ? Math.max(0, wheelTarget.index + direction)
      : nextPageIndex(g, sc.scrollTop, direction);

    const destination = makePageReachable(ed, sc, index);
    if (!destination) {
      e.preventDefault();
      return;
    }

    e.preventDefault();
    lastWheel = nowTime;
    snapToPage(ed, sc, destination);
  }, { passive: false, capture: true });
})();
