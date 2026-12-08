/* Kitsune Zero · las descargas: un botón redondo de cristal que surge a la derecha de la isla.
 *
 * Risco (08-12): «el tema de las descargas sigue molestando, así que cuando descarguemos algo, […] va a surgir a la
 * derecha de lo del buscador un icono de descargas y lo que descargues tendrá su propia rueda de descargándose, luego,
 * que sea un desplegable cuando pulses». Antes la isla se convertía en la descarga (nombre, porcentaje, barra) y dejaba
 * de ser la isla mientras duraba: ahora no la toca (su API de actividades sigue ahí, para quien la quiera).
 *
 * - El botón (#zero-downloads) surge del borde derecho de la isla al empezar una descarga y la sigue cuando ella cambia
 *   de ancho o de sitio (reposo, abierta, aviso, escribiendo, el buscador del centro). Lleva la flecha y, alrededor, la
 *   rueda de lo que lleva la tanda; al acabar la rueda se cierra y se dibuja un ✓. Se queda mientras baja algo o hay
 *   algo terminado sin ver; visto, se va solo al rato (LINGER_MS). Con la web ampliada (la isla escondida) va solo,
 *   arriba, mientras baja y un momento al acabar. Si el ratón está encima no se mueve hacia la izquierda: la isla, al
 *   dejar de tener el ratón, encoge, y el botón no se le escapa a quien va a pulsarlo.
 * - Al pulsarlo, el desplegable (#zero-downloads-sheet): cada descarga con el icono de su tipo dentro de su rueda, el
 *   nombre y lo que pesa o lo que queda; abrir, mostrar en la carpeta, cancelar, reintentar, seguir y quitar de la
 *   lista; y todas las descargas (la biblioteca de Gecko). Flechas, Inicio/Fin, Tab, Esc y clic fuera.
 * - El panel de descargas de Gecko no se abre solo en una ventana de Zero (la primera descarga, alwaysOpenPanel o una
 *   descarga bloqueada lo abrían): lo que pida abrirlo a mano abre este desplegable. Fuera de Zero, como siempre.
 * Lo que ya estaba terminado al entrar en Zero no se anuncia. Lo puro (estados, textos, tanda, cuándo se ve), en
 * zero-downloads.mjs.
 */
import { Downloads } from 'resource://gre/modules/Downloads.sys.mjs';
import { animates, travels } from './zero-motion.sys.mjs';
import {
  stateOf, isNews, detailOf, progressOf, joinBatch, buttonOf, kindOf, LINGER_MS, MOMENT_MS,
} from './zero-downloads.mjs';

const HTML = 'http://www.w3.org/1999/xhtml';
const SVG = 'http://www.w3.org/2000/svg';
const GAP = 8;          // entre la isla y el botón
const REST_TOP = 7;     // la isla en su sitio (zero.css): con la web ampliada, el botón se queda a esa altura
const CALM = 620;       // --zero-t-morph
const state = new WeakMap(); // ventana → st
const live = new Set();       // los st de todas las ventanas (lo visto en una, visto en todas)
const seen = new WeakSet();   // descargas ya vistas (en el desplegable de cualquier ventana)

// La isla escondida con la web ampliada (la misma regla que zero.css, sección «la isla»).
const ISLAND_AWAY = '#main-window[zero][zero-full]:not([zero-peek], [zero-empty]) #navigator-toolbox:not([zero-island="typing"], [zero-island="open"], [zero-island-alert])';

const el = (doc, tag, attributes = {}, children = []) => {
  const node = doc.createElementNS(HTML, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
};
const svg = (doc, tag, attributes = {}, children = []) => {
  const node = doc.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
};
/** Una rueda: la pista y el arco (de 0 a 100, empieza arriba). */
const ring = (doc, size, radius) => svg(doc, 'svg', { class: 'zero-dl-ring', viewBox: `0 0 ${size} ${size}`, 'aria-hidden': 'true' }, [
  svg(doc, 'circle', { class: 'zero-dl-track', cx: size / 2, cy: size / 2, r: radius, pathLength: '100' }),
  svg(doc, 'circle', { class: 'zero-dl-arc', cx: size / 2, cy: size / 2, r: radius, pathLength: '100' }),
]);
/** La flecha que baja a la bandeja, el ✓ que se dibuja y el aviso de algo que falló (trazos, del color del texto). */
const glyph = doc => svg(doc, 'svg', { class: 'zero-dl-glyph', viewBox: '0 0 16 16', 'aria-hidden': 'true' }, [
  svg(doc, 'g', { class: 'zero-dl-arrow' }, [svg(doc, 'path', { d: 'M8 2.6v7.2M4.9 6.9 8 10l3.1-3.1' })]),
  svg(doc, 'path', { class: 'zero-dl-tray', d: 'M3.4 13.1h9.2' }),
  svg(doc, 'path', { class: 'zero-dl-check', d: 'M3.9 8.3l2.75 2.75L12.1 5.4', pathLength: '1' }),
  svg(doc, 'g', { class: 'zero-dl-alert' }, [svg(doc, 'path', { d: 'M8 3.6v5.3', pathLength: '1' }), svg(doc, 'path', { class: 'zero-dl-dot', d: 'M8 12.1v.2' })]),
]);

const nameOf = download => { try { return PathUtils.filename(download.target.path); } catch { return download.source?.url ?? ''; } };
const hostOf = download => {
  try {
    const url = new URL(download.source.url);
    return /^(https?|ftp):$/.test(url.protocol) ? url.hostname.replace(/^www\./, '') : '';
  } catch { return ''; }
};

/** La foto plana de una descarga (lo que usa lo puro). */
function snapshot(st, download) {
  const entry = st.items.get(download);
  return {
    key: entry.key,
    state: stateOf(download),
    name: entry.name,
    current: download.currentBytes || 0,
    total: download.hasProgress ? download.totalBytes || 0 : 0,
    speed: download.speed || 0,
    host: entry.host,
    exists: download.succeeded ? download.target?.exists !== false : true,
    seen: seen.has(download) || st.ignored.has(download),
    batch: st.batch.has(download),
  };
}

export function attach(win, ctx) {
  const doc = win.document;
  const toolbox = doc.getElementById('navigator-toolbox');
  if (!toolbox || !doc.body) return;
  const root = doc.documentElement;
  const t = ctx.host?.t ?? (es => es);
  const lang = t('es', 'en');
  const st = {
    win, doc, toolbox, root, t, lang,
    items: new Map(),         // descarga → { key, name, host, row, parts… }
    order: [],                // las descargas, la más nueva primero
    batch: new Set(),
    ignored: new WeakSet(),   // lo que ya estaba terminado al entrar en Zero
    next: 0, open: false, pinned: false, hovering: false,
    lingerUntil: 0, momentUntil: 0, phase: 'idle', visible: false,
    cleanups: [], alive: true,
  };
  state.set(win, st);
  live.add(st);
  const listen = (target, type, fn, options) => { target.addEventListener(type, fn, options); st.cleanups.push(() => target.removeEventListener(type, fn, options)); };

  // ---------------------------------------------------------------- el botón
  const label = t('Descargas', 'Downloads');
  st.button = el(doc, 'button', {
    id: 'zero-downloads', type: 'button', title: label, 'aria-label': label,
    'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-controls': 'zero-downloads-sheet',
  }, [ring(doc, 32, 12.75), glyph(doc)]);
  st.button.addEventListener('mousedown', event => event.preventDefault()); // sin quitarle el foco a la web
  st.button.addEventListener('click', event => {
    const keyboard = event.detail === 0; // Intro o espacio
    if (st.open) close(st, { focus: keyboard });
    else open(st, { keyboard });
  });
  st.button.addEventListener('mouseenter', () => { st.hovering = true; pin(st); paint(st); });
  st.button.addEventListener('mouseleave', () => { st.hovering = false; unpin(st); lingerFrom(st); paint(st); });
  st.button.addEventListener('keydown', event => { if (event.key === 'ArrowDown' && !st.open) { event.preventDefault(); open(st, { keyboard: true }); } });
  // Lo que dice el botón a quien no lo ve: «descargado», «no se ha podido descargar».
  st.status = el(doc, 'span', { id: 'zero-downloads-status', role: 'status', 'aria-live': 'polite' });

  // ---------------------------------------------------------------- el desplegable
  st.list = el(doc, 'ul', { class: 'zero-dl-list', role: 'list', 'aria-label': label });
  st.clear = el(doc, 'button', { type: 'button', class: 'zero-dl-clear' }, [t('Limpiar', 'Clear')]);
  st.clear.title = t('Quitar de la lista lo terminado', 'Remove finished downloads from the list');
  st.clear.addEventListener('click', () => clearFinished(st));
  st.empty = el(doc, 'p', { class: 'zero-dl-empty' }, [t('La lista está vacía.', 'The list is empty.')]);
  const all = el(doc, 'button', { type: 'button', class: 'zero-dl-all' }, [el(doc, 'span', {}, [t('Todas las descargas', 'All downloads')])]);
  all.addEventListener('click', () => { close(st, { focus: false }); library(win); });
  st.sheet = el(doc, 'div', { id: 'zero-downloads-sheet', role: 'dialog', 'aria-label': label, tabindex: '-1' }, [
    el(doc, 'header', {}, [el(doc, 'h4', {}, [label]), st.clear]),
    st.list, st.empty,
    el(doc, 'footer', {}, [all]),
  ]);
  st.sheet.addEventListener('keydown', event => keys(st, event));
  st.sheet.addEventListener('mouseenter', () => { st.hovering = true; paint(st); });
  st.sheet.addEventListener('mouseleave', () => { st.hovering = false; lingerFrom(st); paint(st); });
  doc.body.append(st.button, st.sheet, st.status);
  st.cleanups.push(() => { st.button.remove(); st.sheet.remove(); st.status.remove(); toolbox.removeAttribute('zero-downloads'); });

  // Clic fuera y Esc lo cierran; también ir a otra ventana (al mostrar en la carpeta, por ejemplo).
  listen(win, 'mousedown', event => {
    if (st.open && !st.sheet.contains(event.target) && !st.button.contains(event.target)) close(st, { focus: false });
  }, true);
  listen(win, 'keydown', event => { if (event.key === 'Escape' && st.open) { event.preventDefault(); event.stopPropagation(); close(st); } }, true);
  listen(win, 'deactivate', () => { if (st.open) close(st, { focus: false }); });

  // ---------------------------------------------------------------- seguir a la isla
  // La isla cambia de ancho y de sitio con transiciones de CSS: mientras duran, el botón la sigue fotograma a
  // fotograma (lee dónde está y se pone a su derecha). Sin transiciones, nada corre.
  listen(toolbox, 'transitionrun', event => { if (event.target === toolbox) follow(st); });
  listen(toolbox, 'transitionend', event => { if (event.target === toolbox) follow(st); });
  listen(win, 'resize', () => follow(st));
  const watch = new win.MutationObserver(() => { follow(st); paint(st); });
  watch.observe(toolbox, { attributes: true, attributeFilter: ['zero-island', 'zero-island-alert', 'zero-icons'] });
  watch.observe(root, { attributes: true, attributeFilter: ['zero-empty', 'zero-full', 'zero-peek', 'inDOMFullscreen'] });
  st.cleanups.push(() => watch.disconnect());
  st.cleanups.push(() => { win.cancelAnimationFrame(st.frame); win.cancelAnimationFrame(st.painting); win.clearTimeout(st.timer); });

  // ---------------------------------------------------------------- el panel de Gecko, no
  // Gecko abre su panel solo (DownloadsPanel.showPanel() sin «a mano») con la primera descarga, con
  // browser.download.alwaysOpenPanel o con una descarga bloqueada; en Zero su botón no se ve y el panel salía
  // colgando de nada. En esta ventana, mientras es de Zero: lo automático no abre nada (ya surge el botón) y lo que
  // pide abrirlo a mano abre el desplegable. Al salir de Zero vuelve el de Gecko.
  try {
    const panel = win.DownloadsPanel;
    if (panel && typeof panel.showPanel === 'function') {
      const own = Object.prototype.hasOwnProperty.call(panel, 'showPanel');
      const original = panel.showPanel;
      panel.showPanel = (openedManually = false, isKeyPress = false) => {
        if (openedManually) open(st, { keyboard: !!isKeyPress, force: true });
      };
      st.cleanups.push(() => { if (own) panel.showPanel = original; else delete panel.showPanel; });
    }
  } catch (error) { console.error('Kitsune Zero: descargas', error); }

  // ---------------------------------------------------------------- las descargas
  st.view = {
    onDownloadAdded: download => added(st, download),
    onDownloadChanged: download => changed(st, download),
    onDownloadRemoved: download => removed(st, download),
  };
  let kind = Downloads.PUBLIC;
  try {
    const { PrivateBrowsingUtils } = ChromeUtils.importESModule('resource://gre/modules/PrivateBrowsingUtils.sys.mjs');
    if (PrivateBrowsingUtils.isWindowPrivate(win)) kind = Downloads.PRIVATE;
  } catch { /* sin privacidad: las públicas */ }
  Downloads.getList(kind).then(list => {
    if (!st.alive) return;
    st.downloads = list;
    // addView cuenta, en el momento, las que ya hay: las terminadas no se anuncian.
    st.replaying = true;
    try { return list.addView(st.view); } finally { st.replaying = false; paint(st); }
  }).catch(error => console.error('Kitsune Zero: descargas', error));
  paint(st);
}

export function detach(win) {
  const st = state.get(win);
  if (!st) return;
  state.delete(win);
  live.delete(st);
  st.alive = false;
  // En Gecko 158 removeView ya no devuelve una promesa (antes sí): se acepta lo uno y lo otro.
  try { Promise.resolve(st.downloads?.removeView(st.view)).catch(() => {}); } catch { /* ya no estaba */ }
  for (const undo of st.cleanups.reverse()) { try { undo(); } catch { /* ya no estaba */ } }
}

// ---------------------------------------------------------------- la lista

function added(st, download) {
  if (!st.alive || st.items.has(download)) return;
  const state0 = stateOf(download);
  if (st.replaying && state0 !== 'downloading') st.ignored.add(download);
  const entry = { key: `descarga-${st.next++}`, name: nameOf(download), host: hostOf(download), last: state0 };
  st.items.set(download, entry);
  st.order.unshift(download);
  entry.row = row(st, download, entry);
  st.list.prepend(entry.row);
  if (state0 === 'downloading') start(st, download);
  if (!st.replaying && st.open && animates(st.win)) grow(st, entry.row);
  paint(st);
}

function changed(st, download) {
  const entry = st.items.get(download);
  if (!entry || !st.alive) return;
  const now = stateOf(download), before = entry.last;
  entry.last = now;
  if (now !== before) {
    entry.name = nameOf(download); // el nombre definitivo puede llegar después (al elegir dónde guardar)
    if (now === 'downloading') start(st, download);
    if (isNews({ state: now })) {
      if (st.open) markSeen([download]);
      else if (floating(st)) st.momentUntil = Date.now() + MOMENT_MS;
      const name = entry.name;
      st.status.textContent = now === 'done' ? t2(st, `${name}, descargado`, `${name}, downloaded`)
        : now === 'blocked' ? t2(st, `${name}, bloqueada`, `${name}, blocked`)
        : t2(st, `${name}, no se ha podido descargar`, `${name}, download failed`);
    }
  }
  paint(st);
}

function removed(st, download) {
  const entry = st.items.get(download);
  if (!entry) return;
  st.items.delete(download);
  st.order = st.order.filter(other => other !== download);
  st.batch.delete(download);
  const node = entry.row;
  if (st.open && animates(st.win) && node.isConnected) shrink(st, node).then(() => node.remove());
  else node.remove();
  paint(st);
}

const t2 = (st, es, en) => (st.lang === 'en' ? en : es);

/** Empieza (o vuelve a) bajar: entra en la tanda y el botón da un pulso de luz si ya estaba a la vista. */
function start(st, download) {
  const keys = joinBatch(st.order.map(other => snapshot(st, other)), st.items.get(download).key);
  st.batch = new Set(st.order.filter(other => keys.includes(st.items.get(other).key)));
  seen.delete(download);
  st.ignored.delete(download);
  st.momentUntil = 0;
  if (st.visible && !st.replaying) pulse(st);
}

/** Lo que se ha visto en el desplegable, visto en todas las ventanas. */
function markSeen(downloads) {
  let any = false;
  for (const download of downloads) if (!seen.has(download)) { seen.add(download); any = true; }
  if (any) for (const other of live) paint(other);
}

function row(st, download, entry) {
  const { doc, t } = st;
  const item = el(doc, 'li', { class: 'zero-dl-item', role: 'listitem' });
  const main = el(doc, 'button', { type: 'button', class: 'zero-dl-main' });
  const file = el(doc, 'span', { class: 'zero-dl-file', 'aria-hidden': 'true' }, [
    ring(doc, 36, 16.5),
    el(doc, 'span', { class: 'zero-dl-type' }),
    svg(doc, 'svg', { class: 'zero-dl-badge', viewBox: '0 0 12 12' }, [
      svg(doc, 'circle', { cx: 6, cy: 6, r: 6 }),
      svg(doc, 'path', { class: 'zero-dl-badge-check', d: 'M3.4 6.2 5.2 8 8.7 4.4', pathLength: '1' }),
      svg(doc, 'path', { class: 'zero-dl-badge-alert', d: 'M6 3.2v3.4M6 8.6v.1' }),
    ]),
  ]);
  entry.name$ = el(doc, 'span', { class: 'zero-dl-name' });
  entry.detail$ = el(doc, 'span', { class: 'zero-dl-detail' });
  main.append(file, el(doc, 'span', { class: 'zero-dl-text' }, [entry.name$, entry.detail$]));
  main.addEventListener('click', () => {
    if (stateOf(download) !== 'done' || download.target?.exists === false) return;
    download.launch().catch(error => console.error('Kitsune Zero: abrir la descarga', error));
    close(st, { focus: false });
  });
  const action = (name, title, run) => {
    const button = el(doc, 'button', { type: 'button', class: 'zero-dl-act', 'data-action': name, title, 'aria-label': title });
    button.addEventListener('click', event => {
      event.stopPropagation();
      try { Promise.resolve(run()).catch(error => console.error('Kitsune Zero: descargas', error)); } catch (error) { console.error('Kitsune Zero: descargas', error); }
    });
    return button;
  };
  entry.actions = {
    folder: action('folder', t('Mostrar en la carpeta', 'Show in folder'), () => download.showContainingDirectory()),
    retry: action('retry', t('Reintentar', 'Retry'), () => download.start()),
    resume: action('resume', t('Seguir', 'Resume'), () => download.start()),
    cancel: action('cancel', t('Cancelar', 'Cancel'), () => {
      download.cancel().catch(() => {});
      return download.removePartialData().finally(() => download.target?.refresh?.());
    }),
    remove: action('remove', t('Quitar de la lista', 'Remove from list'), () => forget(st, download)),
  };
  item.append(main, el(doc, 'span', { class: 'zero-dl-actions' }, Object.values(entry.actions)));
  entry.main = main;
  entry.arc = file.querySelector('.zero-dl-arc');
  entry.kind = kindOf(entry.name);
  item.setAttribute('data-kind', entry.kind);
  return item;
}

/** Quitar de la lista (no borra el archivo): como «Quitar del historial» de Gecko, sin tocar el historial. */
async function forget(st, download) {
  if (stateOf(download) === 'blocked' && download.hasBlockedData) await download.confirmBlock().catch(() => {});
  const list = st.downloads ?? await Downloads.getList(Downloads.ALL);
  // Antes de que se vaya: el foco pasa a la de al lado (o al desplegable), para no perderse con el teclado.
  const entry = st.items.get(download);
  if (entry?.row.contains(st.doc.activeElement)) {
    const rows = [...st.list.children];
    const index = rows.indexOf(entry.row);
    const next = rows[index + 1] ?? rows[index - 1];
    (next?.querySelector('.zero-dl-main') ?? st.sheet).focus();
  }
  await list.remove(download);
  download.finalize(true).catch(() => {});
}

function clearFinished(st) {
  for (const download of [...st.order]) {
    const now = stateOf(download);
    if (now === 'done' || now === 'failed' || now === 'canceled' || now === 'blocked') forget(st, download).catch(() => {});
  }
  st.sheet.focus({ focusVisible: false });
}

function library(win) {
  try {
    if (win.BrowserCommands?.downloadsUI) win.BrowserCommands.downloadsUI();
    else win.PlacesCommandHook?.showPlacesOrganizer?.('Downloads');
  } catch (error) { console.error('Kitsune Zero: biblioteca de descargas', error); }
}

// ---------------------------------------------------------------- pintar

/** Repinta en el siguiente fotograma (Gecko avisa del progreso muchas veces por segundo). */
function paint(st) {
  if (!st.alive || st.painting) return;
  st.painting = st.win.requestAnimationFrame(() => { st.painting = 0; if (st.alive) draw(st); });
  // Con la ventana sin ver no hay fotogramas: un temporizador por si acaso.
  if (st.doc.hidden) st.win.setTimeout(() => { if (st.painting) { st.win.cancelAnimationFrame(st.painting); st.painting = 0; if (st.alive) draw(st); } }, 250);
}

const floating = st => st.toolbox.matches(ISLAND_AWAY);

function draw(st) {
  const { win, toolbox, button, t, lang } = st;
  const now = Date.now();
  const pairs = st.order.map(download => [download, snapshot(st, download)]);
  const snaps = pairs.map(([, snap]) => snap);
  const fullscreen = st.root.hasAttribute('inDOMFullscreen');
  const look = () => buttonOf(snaps, {
    open: st.open,
    lingering: Date.now() < st.lingerUntil || st.hovering,
    floating: floating(st),
    moment: now < st.momentUntil,
  });
  let shown = look();
  // De algo a nada que hacer (visto, cancelado): un rato más a la vista y luego se va, no de golpe.
  if (st.phase !== 'idle' && shown.phase === 'idle') { lingerFrom(st); shown = look(); }
  const visible = shown.visible && !fullscreen;
  if (visible && !st.visible) place(st, { now: true });
  if (visible !== st.visible) {
    st.visible = visible;
    button.toggleAttribute('shown', visible);
    // (en una ventana estrecha la isla le deja sitio: ver zero.css)
    toolbox.toggleAttribute('zero-downloads', visible);
    if (!visible && st.open) close(st, { focus: false });
    if (visible) follow(st);
  }
  if (st.phase !== shown.phase) {
    // De terminada a bajar otra vez: la rueda vuelve a cero sin desandar lo andado.
    if (shown.phase === 'active' && st.phase !== 'active') jump(st, st.button.querySelector('.zero-dl-arc'));
    button.setAttribute('data-phase', shown.phase);
    st.phase = shown.phase;
  }
  setArc(button.querySelector('.zero-dl-arc'), shown.progress, button);
  const percent = shown.progress === null ? '' : ` · ${Math.round(shown.progress * 100)} %`;
  const title = shown.phase === 'active' ? `${t('Descargando', 'Downloading')}${percent}`
    : shown.phase === 'done' ? t('Descargado: ábrelo aquí', 'Downloaded: open it here')
    : shown.phase === 'failed' ? t('Algo no se ha podido descargar', 'Something could not be downloaded')
    : shown.phase === 'paused' ? t('Descargas en pausa', 'Paused downloads')
    : t('Descargas', 'Downloads');
  if (button.title !== title) { button.title = title; button.setAttribute('aria-label', title); }

  // Las filas.
  for (const [download, snap] of pairs) {
    const entry = st.items.get(download);
    const node = entry.row;
    if (node.getAttribute('data-state') !== snap.state) node.setAttribute('data-state', snap.state);
    if (entry.name$.textContent !== snap.name) {
      entry.name$.textContent = snap.name;
      const kind = kindOf(snap.name);
      if (kind !== entry.kind) { entry.kind = kind; node.setAttribute('data-kind', kind); }
    }
    const detail = detailOf(snap, lang);
    if (entry.detail$.textContent !== detail) entry.detail$.textContent = detail;
    setArc(entry.arc, progressOf(snap), node);
    node.toggleAttribute('gone', snap.state === 'done' && !snap.exists);
    const openable = snap.state === 'done' && snap.exists;
    entry.main.toggleAttribute('openable', openable);
    const mainTitle = openable ? t('Abrir', 'Open') : '';
    if ((entry.main.getAttribute('title') ?? '') !== mainTitle) { if (mainTitle) entry.main.title = mainTitle; else entry.main.removeAttribute('title'); }
    const { folder, retry, resume, cancel, remove } = entry.actions;
    folder.hidden = !(snap.state === 'done' && snap.exists);
    retry.hidden = !(snap.state === 'failed' || snap.state === 'canceled');
    resume.hidden = snap.state !== 'paused';
    cancel.hidden = !(snap.state === 'downloading' || snap.state === 'paused');
    remove.hidden = snap.state === 'downloading' || snap.state === 'paused';
  }
  const finished = snaps.some(snap => snap.state !== 'downloading' && snap.state !== 'paused');
  st.clear.hidden = !finished;
  st.sheet.toggleAttribute('empty', !snaps.length);

  // Lo que espera a su hora: irse tras el rato de verlo, o esconderse tras el momento con la web ampliada.
  win.clearTimeout(st.timer);
  const wake = [st.lingerUntil, st.momentUntil].filter(time => time > now);
  if (wake.length) st.timer = win.setTimeout(() => paint(st), Math.min(...wake) - now + 30);
}

/** La rueda: el arco del 0 al 100 (o girando sin fin si no se sabe cuánto falta). */
function setArc(arc, progress, owner) {
  if (!arc) return;
  owner.toggleAttribute('spinning', progress === null);
  const offset = progress === null ? 72 : 100 - Math.round(progress * 1000) / 10;
  if (arc.style.strokeDashoffset !== String(offset)) arc.style.strokeDashoffset = String(offset);
}

/** La rueda vuelve a empezar sin animarse hacia atrás. */
function jump(st, arc) {
  if (!arc) return;
  arc.style.transition = 'none';
  arc.style.strokeDashoffset = '100';
  arc.getBoundingClientRect();
  st.win.requestAnimationFrame(() => { arc.style.transition = ''; });
}

function lingerFrom(st) {
  st.lingerUntil = Math.max(st.lingerUntil, Date.now() + LINGER_MS);
}

/** Un pulso de luz al llegar otra descarga con el botón ya a la vista. */
function pulse(st) {
  if (!animates(st.win)) return;
  st.button.removeAttribute('pulse');
  st.button.getBoundingClientRect();
  st.button.setAttribute('pulse', '');
  st.win.clearTimeout(st.pulseTimer);
  st.pulseTimer = st.win.setTimeout(() => st.button.removeAttribute('pulse'), 1200);
}

// ---------------------------------------------------------------- dónde va

/** Sigue a la isla mientras ella se mueve (y un poco más, por si empieza tarde). */
function follow(st, ms = 900) {
  if (!st.alive || !st.visible) return;
  st.followUntil = Math.max(st.followUntil ?? 0, st.win.performance.now() + ms);
  if (st.frame) return;
  const step = () => {
    st.frame = 0;
    if (!st.alive) return;
    place(st);
    const moving = st.toolbox.getAnimations().length > 0 || st.glide;
    if (moving || st.win.performance.now() < st.followUntil) st.frame = st.win.requestAnimationFrame(step);
  };
  st.frame = st.win.requestAnimationFrame(step);
}

/** A la derecha de la isla, centrado en su altura. Con la web ampliada y la isla escondida, a su altura de siempre.
 *  Con el ratón encima (o el desplegable abierto) no retrocede: solo se aparta si la isla crece hasta él. */
function place(st, { now = false } = {}) {
  const { win, toolbox, button, sheet } = st;
  const box = toolbox.getBoundingClientRect();
  const full = st.root.hasAttribute('zero-full');
  const target = box.right + GAP;
  const y = (full ? Math.max(box.top, REST_TOP) : box.top) + box.height / 2;
  let x = target;
  if (now) st.glide = null;
  else if (st.pinned && st.x !== undefined) x = Math.max(st.x, target);
  else if (st.glide) {
    const k = Math.min(1, (win.performance.now() - st.glide.start) / CALM);
    const ease = 1 - (1 - k) ** 4; // frena despacio, como --zero-calm
    x = st.glide.from + (target - st.glide.from) * ease;
    if (k >= 1) st.glide = null;
  }
  st.x = x;
  button.style.setProperty('--zero-dl-x', `${Math.round(x * 10) / 10}px`);
  button.style.setProperty('--zero-dl-y', `${Math.round(y * 10) / 10}px`);
  // El desplegable cuelga del botón, alineado por la derecha y sin salirse de la ventana.
  const size = button.offsetWidth || 32;
  const width = Math.min(352, win.innerWidth - 24);
  const left = Math.max(12, Math.min(x + size - width, win.innerWidth - 12 - width));
  sheet.style.setProperty('--zero-dl-left', `${Math.round(left)}px`);
  sheet.style.setProperty('--zero-dl-top', `${Math.round(y + size / 2 + 10)}px`);
  sheet.style.setProperty('--zero-dl-width', `${Math.round(width)}px`);
  sheet.style.setProperty('--zero-dl-origin', `${Math.round(x + size / 2 - left)}px`);
}

function pin(st) { st.pinned = true; st.glide = null; }
function unpin(st) {
  if (st.hovering || st.open) return;
  st.pinned = false;
  const target = st.toolbox.getBoundingClientRect().right + GAP;
  if (st.x !== undefined && Math.abs(st.x - target) > 0.5) { st.glide = { from: st.x, start: st.win.performance.now() }; follow(st, CALM + 60); }
}

// ---------------------------------------------------------------- abrir y cerrar

function open(st, { keyboard = false, force = false } = {}) {
  if (!st.alive || st.open) return;
  if (!st.visible && !force) return;
  st.open = true;
  pin(st);
  // Al abrirlo se ve todo lo terminado y lo que espera en pausa (y se comprueba que lo descargado sigue en su
  // carpeta, como hace Gecko).
  markSeen(st.order.filter(download => { const now = stateOf(download); return isNews({ state: now }) || now === 'paused'; }));
  for (const download of st.order) if (download.succeeded) download.refresh?.().catch(() => {});
  draw(st);
  place(st);
  st.button.setAttribute('aria-expanded', 'true');
  st.button.toggleAttribute('open', true);
  // Las filas entran una tras otra (poco: se nota la vida, no la espera).
  [...st.list.children].forEach((node, index) => node.style.setProperty('--zero-dl-i', String(Math.min(index, 6))));
  st.sheet.setAttribute('open', '');
  // Con el teclado, el foco a la primera descarga; con el ratón se queda donde estaba (la web no lo pierde).
  st.returnFocus = st.doc.activeElement;
  if (keyboard) (st.list.querySelector('.zero-dl-main') ?? st.sheet).focus({ focusVisible: true });
}

function close(st, { focus = true } = {}) {
  if (!st.open) return;
  st.open = false;
  st.sheet.removeAttribute('open');
  st.button.setAttribute('aria-expanded', 'false');
  st.button.removeAttribute('open');
  if (st.sheet.contains(st.doc.activeElement)) {
    // Con Esc o el teclado, al botón; si no, a donde estaba (la web), sin anillo de foco.
    const back = st.returnFocus;
    if (focus) st.button.focus({ focusVisible: true });
    else if (back?.isConnected && back !== st.doc.body && back !== st.doc.documentElement) back.focus({ focusVisible: false });
    else st.doc.activeElement.blur();
  }
  st.returnFocus = null;
  lingerFrom(st);
  unpin(st);
  paint(st);
}

/** El teclado dentro del desplegable: flechas entre descargas, Inicio y Fin, y Tab sin salirse. */
function keys(st, event) {
  const mains = [...st.list.querySelectorAll('.zero-dl-main')];
  const focusables = [...st.sheet.querySelectorAll('button:not([hidden])')].filter(node => node.offsetParent !== null || node.getClientRects().length);
  const active = st.doc.activeElement;
  const current = mains.findIndex(main => main.closest('.zero-dl-item')?.contains(active));
  const go = index => { event.preventDefault(); mains[(index + mains.length) % mains.length]?.focus({ focusVisible: true }); };
  if (event.key === 'ArrowDown' && mains.length) go(current + 1);
  else if (event.key === 'ArrowUp' && mains.length) go(current < 0 ? mains.length - 1 : current - 1);
  else if (event.key === 'Home' && mains.length) go(0);
  else if (event.key === 'End' && mains.length) go(mains.length - 1);
  else if ((event.key === 'ArrowRight' || event.key === 'ArrowLeft') && current >= 0) {
    // En una fila, a sus acciones y de vuelta.
    const rowButtons = [...mains[current].closest('.zero-dl-item').querySelectorAll('button:not([hidden])')];
    const at = rowButtons.indexOf(active);
    const next = rowButtons[at + (event.key === 'ArrowRight' ? 1 : -1)];
    if (next) { event.preventDefault(); next.focus({ focusVisible: true }); }
  } else if (event.key === 'Tab' && focusables.length) {
    const at = focusables.indexOf(active);
    const next = event.shiftKey ? (at <= 0 ? focusables.length - 1 : at - 1) : (at + 1) % focusables.length;
    event.preventDefault();
    focusables[next].focus({ focusVisible: true });
  }
}

// ---------------------------------------------------------------- entrar y salir de la lista

/** Una fila nueva con el desplegable abierto: se abre su hueco y entra. */
function grow(st, node) {
  const height = node.getBoundingClientRect().height;
  if (!height) return;
  node.animate([{ height: '0px', opacity: 0, transform: 'translateY(-4px)' }, { height: `${height}px`, opacity: 1, transform: 'none' }],
    { duration: travels(st.win) ? 520 : 420, easing: 'cubic-bezier(.32, .72, 0, 1)' });
}

/** Una fila que se quita: se funde y cierra su hueco. */
function shrink(st, node) {
  const height = node.getBoundingClientRect().height;
  node.style.overflow = 'clip';
  const animation = node.animate([{ height: `${height}px`, opacity: 1 }, { height: '0px', opacity: 0, transform: 'scale(.98)' }],
    { duration: 360, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'forwards' });
  return animation.finished.catch(() => {});
}
