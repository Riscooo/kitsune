/* Kitsune Zero · el raíl: las pestañas a la izquierda, en una cápsula de cristal de 36 px.
 *
 * Zero hace su propio raíl con gBrowser.visibleTabs (las pestañas de Gecko, arriba o al lado, se
 * esconden): así el efecto Dock y cada animación son suyos. Iconos redondos (el favicon o la
 * inicial), las fijadas arriba y, si el anfitrión tiene espacios y hay más de uno, sus iconos encima.
 * Al pasar el ratón se abre a 186 px con los títulos entrando uno tras otro. Con la web ampliada se
 * aparta y vuelve al acercar el ratón al borde izquierdo (#zero-edge).
 */
import { dockScales } from './zero-dock.mjs';
import { userOf, paintUser } from './zero-who.sys.mjs';
import { lightIcon } from './zero-icon.sys.mjs';
import { prefName, PREFS, WINDOW_ROWS, windowStep, windowFor } from './zero-config.sys.mjs';
import { isEmptyPage } from './zero-island.sys.mjs';
import { animates } from './zero-motion.sys.mjs';

// El icono de una pestaña vacía: el de la pestaña nueva del navegador. La que abre al arrancar (en blanco)
// no trae ninguno y salía la inicial de «Nueva pestaña» (Risco, 15-10).
const NEW_TAB_ICON = 'chrome://branding/content/icon32.png';

const HTML = 'http://www.w3.org/1999/xhtml';
const state = new WeakMap(); // ventana → { cleanups, items, … }

const el = (doc, tag, attributes = {}, children = []) => {
  const node = doc.createElementNS(HTML, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
};

const initialOf = label => ([...String(label ?? '').trim()][0] ?? '·').toLocaleUpperCase();

/** Un tono estable para la inicial de cada web (el mismo dominio, el mismo color). */
function hueOf(text) {
  let hash = 0;
  for (const char of String(text)) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return hash % 360;
}

function siteOf(tab) {
  try { return tab.linkedBrowser.currentURI.host || tab.label; } catch { return tab.label; }
}

function item(doc, kind, extra = {}) {
  return el(doc, 'button', { type: 'button', class: `zero-item ${kind}`, ...extra }, [
    el(doc, 'span', { class: 'zero-fav', 'aria-hidden': 'true' }),
    el(doc, 'span', { class: 'zero-tt' }),
  ]);
}

/** Una pestaña: una fila (no un botón, porque lleva dentro el de cerrar) que se maneja igual con el
 *  teclado: Intro o espacio la eligen y Supr la cierra. La × sale al pasar el ratón con el raíl abierto. */
function tabItem(doc, host) {
  return el(doc, 'div', { class: 'zero-item zero-tab', role: 'tab', tabindex: '0' }, [
    el(doc, 'span', { class: 'zero-fav', 'aria-hidden': 'true' }),
    el(doc, 'span', { class: 'zero-dot', 'aria-hidden': 'true' }),
    el(doc, 'span', { class: 'zero-rec', 'aria-hidden': 'true' }),
    el(doc, 'button', { type: 'button', class: 'zero-sound', tabindex: '-1', title: host.t('Silenciar o volver a oír', 'Mute or unmute'), 'aria-label': host.t('Silenciar o volver a oír', 'Mute or unmute') }),
    el(doc, 'span', { class: 'zero-tt' }),
    el(doc, 'button', { type: 'button', class: 'zero-close', tabindex: '-1', title: host.t('Cerrar pestaña', 'Close tab'), 'aria-label': host.t('Cerrar pestaña', 'Close tab') }),
  ]);
}

/** El icono: el favicon en un círculo claro, o la inicial sobre su color. */
function setFav(doc, fav, icon, letter, hue) {
  if (icon) {
    let img = fav.querySelector('img');
    if (!img) {
      img = el(doc, 'img', { alt: '' });
      img.addEventListener('error', () => { fav.dataset.broken = img.src; setFav(doc, fav, null, letter, hue); });
      img.addEventListener('load', () => { const light = lightIcon(doc, img); if (light !== null) fav.toggleAttribute('light-icon', light); });
      fav.replaceChildren(img);
    }
    if (fav.dataset.broken === icon) return setFav(doc, fav, null, letter, hue);
    if (img.getAttribute('src') !== icon) img.setAttribute('src', icon);
    fav.removeAttribute('letter');
    fav.style.removeProperty('--zero-fav-hue');
  } else {
    if (fav.textContent !== letter || fav.querySelector('img')) fav.replaceChildren(letter);
    fav.removeAttribute('light-icon');
    fav.setAttribute('letter', '');
    fav.style.setProperty('--zero-fav-hue', String(hue));
  }
}

/** Las pestañas «de paso» del anfitrión (en Kitsune, la vista rápida) no salen en el raíl. */
function passing(st, tab) {
  try { return !!st.host.tabs?.passing?.(tab); } catch { return false; }
}

/** La que se marca como elegida: la elegida o, si es de paso, la que tiene debajo (su vista dividida). */
function current(win, st) {
  const selected = win.gBrowser.selectedTab;
  if (!passing(st, selected)) return selected;
  return selected.splitview?.tabs?.find(tab => tab !== selected && !passing(st, tab)) ?? selected;
}

function fill(win, st, tab, node) {
  const doc = win.document;
  const label = tab.label || '';
  const title = node.querySelector('.zero-tt');
  if (title.textContent !== label) title.textContent = label;
  // El nombre, para los lectores de pantalla; sin title: el bocadillo nativo tapaba el raíl abierto,
  // que ya enseña los títulos.
  if (node.getAttribute('aria-label') !== label) node.setAttribute('aria-label', label);
  let icon = null;
  try { icon = win.gBrowser.getIcon?.(tab) ?? tab.getAttribute('image'); } catch { /* sin icono */ }
  if (!icon && isEmptyPage(win, tab.linkedBrowser?.currentURI?.spec ?? '')) icon = NEW_TAB_ICON;
  setFav(doc, node.querySelector('.zero-fav'), icon || null, initialOf(label), hueOf(siteOf(tab)));
  node.toggleAttribute('selected', tab === current(win, st));
  node.toggleAttribute('pinned', tab.pinned);
  node.toggleAttribute('busy', tab.hasAttribute('busy'));
  // Lo que suena (y lo silenciado), con su altavoz en el icono.
  node.toggleAttribute('soundplaying', tab.hasAttribute('soundplaying'));
  node.toggleAttribute('muted', tab.hasAttribute('muted'));
  // Una de fondo que cambia de título (un chat con mensajes nuevos) o pide atención: un punto, como las
  // fijadas de Kitsune. Al elegirla, Gecko lo quita.
  node.toggleAttribute('attention', tab.hasAttribute('attention') || tab.hasAttribute('titlechanged'));
  node.toggleAttribute('multiselected', !!tab.multiselected);
  // Usa la cámara, el micrófono o la pantalla: un punto de su color, como en la isla.
  const sharing = tab.getAttribute('sharing');
  const kind = sharing && (sharing === 'camera' || sharing === 'microphone' ? sharing : 'screen');
  if (kind) node.setAttribute('sharing', kind);
  else node.removeAttribute('sharing');
  // Lo que se ve en puntos e iconos, también para los lectores de pantalla.
  const t = st.host.t, says = [];
  if (tab.hasAttribute('soundplaying') && !tab.hasAttribute('muted')) says.push(t('suena', 'playing'));
  if (tab.hasAttribute('muted')) says.push(t('silenciada', 'muted'));
  if (kind) says.push({ camera: t('usa la cámara', 'using the camera'), microphone: t('usa el micrófono', 'using the microphone'), screen: t('comparte la pantalla', 'sharing the screen') }[kind]);
  if (node.hasAttribute('attention')) says.push(t('algo nuevo', 'something new'));
  if (tab.hasAttribute('pending')) says.push(t('descargada', 'unloaded'));
  if (says.length) node.setAttribute('aria-description', says.join(', '));
  else node.removeAttribute('aria-description');
  // Descargada de memoria: el icono apagado, como en la barra de pestañas (lo decide el CSS con las
  // mismas preferencias de Gecko).
  node.toggleAttribute('pending', tab.hasAttribute('pending'));
  node.toggleAttribute('discarded', tab.hasAttribute('discarded'));
  // De qué grupo es: una raya con su color al otro lado del icono.
  node.toggleAttribute('grouped', !!tab.group);
  if (tab.group) node.style.setProperty('--zero-group', `var(--tab-group-${tab.group.color || 'blue'})`);
  else node.style.removeProperty('--zero-group');
  // De qué usuario es: una raya con su color junto al icono (el base, sin raya).
  const who = userOf(win, tab);
  node.toggleAttribute('user', !!who);
  paintUser(node, who);
}

const calm = { duration: 460, easing: 'cubic-bezier(.32, .72, 0, 1)' };
// Sin movimiento solo si se eligió así (zero-motion «off»): con «reducir movimiento» también se funde y se abre.
const quiet = win => !animates(win);

function fadeIn(win, node) {
  if (quiet(win)) return;
  // La fila también crece desde cero, como encoge al irse: la columna, centrada, se abre poco a poco en vez de saltar
  // media fila de golpe (Risco, 08-12).
  const height = node.isConnected ? node.getBoundingClientRect().height : 0;
  const grow = height > 0 ? [{ height: '0px', marginBlock: '0px' }, { height: `${height}px` }] : [{}, {}];
  node.animate([{ opacity: 0, transform: 'scale(.6)', filter: 'blur(3px)', ...grow[0] }, { opacity: 1, transform: 'none', filter: 'none', ...grow[1] }], calm);
}

/** La que se va se encoge y se desvanece en su sitio; luego se quita. */
function fadeOut(win, node) {
  node.setAttribute('leaving', '');
  if (quiet(win)) { node.remove(); return; }
  const height = node.getBoundingClientRect().height;
  node.animate([{ opacity: 1, height: `${height}px` }, { opacity: 0, height: '0px', marginBlock: '0px' }], { duration: 280, easing: 'cubic-bezier(.4, 0, .2, 1)' })
    .finished.then(() => node.remove(), () => node.remove());
}

function renderSpaces(win, st) {
  const doc = win.document;
  const spaces = st.host.spaces;
  let list = [], current = null;
  try { list = spaces?.list(win) ?? []; current = spaces?.current(win) ?? null; } catch { list = []; }
  // Los espacios son ahora los perfiles, en su propia pastilla (zero-profiles): aquí, solo las pestañas.
  const show = false;
  st.spacesBox.hidden = !show;
  st.sep.hidden = !show;
  if (!show) { st.spacesBox.replaceChildren(); return 0; }
  const nodes = list.map((space, index) => {
    const node = st.spacesBox.querySelector(`[data-space="${win.CSS.escape(space.id)}"]`) ?? item(doc, 'zero-space', { 'data-space': space.id });
    node.querySelector('.zero-tt').textContent = space.name;
    node.setAttribute('aria-label', space.name);
    const fav = node.querySelector('.zero-fav');
    const glyph = space.icon || initialOf(space.name);
    if (fav.textContent !== glyph) fav.textContent = glyph;
    node.toggleAttribute('selected', space.id === current);
    node.style.setProperty('--i', String(index));
    return node;
  });
  st.spacesBox.replaceChildren(...nodes);
  return nodes.length;
}

function render(win, st) {
  const doc = win.document;
  const offset = renderSpaces(win, st);
  const shown = new Set(win.gBrowser.visibleTabs.filter(tab => !tab.closing && !passing(st, tab)));
  // En el orden de Gecko: cada grupo de pestañas con su fila (aunque esté plegado) y, detrás, las suyas
  // que se ven. Las de otro espacio (hidden) no cuentan, ni para su grupo.
  const order = [];
  let last = null;
  for (const tab of win.gBrowser.tabs) {
    if (tab.closing || tab.hidden || passing(st, tab)) continue;
    const group = tab.group ?? null;
    if (group && group !== last) order.push(group);
    last = group;
    if (shown.has(tab)) order.push(tab);
  }
  const live = [];
  order.forEach((entry, index) => {
    let node;
    if (shown.has(entry)) {
      const tab = entry;
      node = st.items.get(tab);
      if (!node) {
        node = tabItem(doc, st.host);
        st.items.set(tab, node);
        st.tabOf.set(node, tab);
        // El menú de pestaña de Gecko mira «.tab» en lo que se ha pulsado (la fila o lo de dentro).
        for (const part of [node, ...node.querySelectorAll('*')]) part.tab = tab;
      }
      fill(win, st, tab, node);
    } else {
      const group = entry;
      node = st.items.get(group);
      if (!node) {
        node = groupItem(doc, st.host);
        st.items.set(group, node);
        st.groupOf.set(node, group);
      }
      fillGroup(win, st, group, node);
    }
    node.style.setProperty('--i', String(offset + index));
    live.push(node);
  });
  // En orden, sin mover las que se están yendo.
  let cursor = st.tabsBox.firstChild;
  for (const node of live) {
    while (cursor?.hasAttribute('leaving')) cursor = cursor.nextSibling;
    if (cursor === node) { cursor = cursor.nextSibling; continue; }
    const fresh = !node.parentNode;
    st.tabsBox.insertBefore(node, cursor);
    if (fresh && st.fresh.has(st.tabOf.get(node))) fadeIn(win, node);
  }
  st.fresh.clear();
  const keep = new Set(order);
  for (const [entry, node] of st.items) {
    if (keep.has(entry)) continue;
    st.items.delete(entry);
    fadeOut(win, node);
  }
  st.add.style.setProperty('--i', String(offset + order.length));
  layoutWindow(win, st);
}

/* De 3 en 3 (ajuste de Zero; Risco, 9-11: «que me enseñe las 3 pestañas que tengo y yo con la rueda del ratón pueda
 * alternar de una a otra»): con más de tres filas, el raíl enseña tres; la rueda (o las flechas de arriba y abajo)
 * las pasa de una en una, y el «+» de pestaña nueva sigue siempre a la vista. La elegida siempre se ve. */
const windowRows = st => [...st.tabsBox.children].filter(node => !node.hasAttribute('leaving'));

function scrollWindow(win, st, instant = false) {
  const rows = windowRows(st);
  const top = rows[st.window.index]?.offsetTop ?? 0;
  st.tabsBox.scrollTo({ top, behavior: instant || quiet(win) ? 'instant' : 'smooth' });
  const up = st.window.index, down = Math.max(0, rows.length - WINDOW_ROWS - st.window.index);
  st.tabsBox.toggleAttribute('more-up', up > 0);
  st.tabsBox.toggleAttribute('more-down', down > 0);
  st.up.dataset.n = String(up); st.down.dataset.n = String(down);
  st.up.hidden = !up; st.down.hidden = !down;
  const t = st.host.t;
  st.up.setAttribute('aria-label', t(`${up} pestañas más arriba`, `${up} more tabs above`));
  st.down.setAttribute('aria-label', t(`${down} pestañas más abajo`, `${down} more tabs below`));
}

function layoutWindow(win, st, instant = false) {
  if (!st.window) return false;
  const rows = windowRows(st);
  const on = st.window.on && rows.length > WINDOW_ROWS;
  const was = st.rail.hasAttribute('zero-window');
  st.rail.toggleAttribute('zero-window', on);
  if (!on) {
    st.up.hidden = st.down.hidden = true;
    st.tabsBox.removeAttribute('more-up'); st.tabsBox.removeAttribute('more-down');
    if (was) st.tabsBox.scrollTop = 0;
    return false;
  }
  const selected = rows.findIndex(node => node.hasAttribute('selected'));
  st.window.index = windowFor(st.window.index, selected, rows.length);
  scrollWindow(win, st, instant || !was);
  return true;
}

function stepWindow(win, st, delta) {
  const rows = windowRows(st);
  const next = windowStep(st.window.index, delta, rows.length);
  if (next === st.window.index) return;
  st.window.index = next;
  scrollWindow(win, st);
}

/** Un grupo de pestañas de Gecko: una fila con un círculo de su color (su inicial; plegado, cuántas
 *  pestañas tiene) y su nombre. Un clic lo pliega o lo despliega. */
function groupItem(doc, host) {
  return el(doc, 'div', { class: 'zero-item zero-group', role: 'button', tabindex: '0' }, [
    el(doc, 'span', { class: 'zero-fav', 'aria-hidden': 'true' }),
    el(doc, 'span', { class: 'zero-tt' }),
  ]);
}

function fillGroup(win, st, group, node) {
  const name = group.label || st.host.t('Grupo', 'Group');
  const count = group.tabs.filter(tab => !tab.closing && !tab.hidden).length;
  const title = node.querySelector('.zero-tt');
  if (title.textContent !== name) title.textContent = name;
  node.setAttribute('aria-label', name);
  node.toggleAttribute('collapsed', !!group.collapsed);
  node.setAttribute('aria-expanded', String(!group.collapsed));
  const glyph = group.collapsed ? String(count) : initialOf(name);
  const fav = node.querySelector('.zero-fav');
  if (fav.textContent !== glyph) fav.textContent = glyph;
  node.style.setProperty('--zero-group', `var(--tab-group-${group.color || 'blue'})`);
}

// Las webs que caben en una vista dividida (las de Kitsune: kitsune-layout, MAX_SPLIT).
const MAX_SPLIT = 4;

/** Dónde caería una pestaña arrastrada sobre la web (Risco, 15-10: «que las páginas sean grabbeables para
 *  ponerlo en el espacio multitarea»): 'left' o 'right' (a ese lado de la de ahora, en una vista dividida),
 *  'add' (a la vista dividida que ya hay) o null (no se puede: es la misma, una fijada, ya hay cuatro, o el
 *  puntero sigue en el raíl, que abierto tapa el borde de la web). */
export function splitDrop({ point, card, rail, dragged, current, canSplit = true }) {
  if (!canSplit || !card || !dragged || !current || dragged === current || dragged.pinned || current.pinned) return null;
  const inside = (r, p) => !!r && p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;
  if (!inside(card, point) || inside(rail, point)) return null;
  const split = current.splitview;
  if (split) return split.tabs.length < MAX_SPLIT && !split.tabs.includes(dragged) ? 'add' : null;
  return point.x < card.left + card.width / 2 ? 'left' : 'right';
}

/** La tarjeta de la web que se ve (o de toda la vista dividida): #tabbrowser-tabpanels ocupa la ventana entera. */
function cardRect(doc) {
  const panels = doc.getElementById('tabbrowser-tabpanels');
  const rects = [...(panels?.querySelectorAll(':scope > :is(.deck-selected, .split-view-panel)') ?? [])]
    .map(panel => panel.getBoundingClientRect()).filter(r => r.width > 1 && r.height > 1);
  if (!rects.length) return null;
  const left = Math.min(...rects.map(r => r.left)), top = Math.min(...rects.map(r => r.top));
  const right = Math.max(...rects.map(r => r.right)), bottom = Math.max(...rects.map(r => r.bottom));
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

/** La pone al lado de la de ahora (o en su vista dividida), y la elige. */
function splitWith(win, tab, side) {
  const gBrowser = win.gBrowser, current = gBrowser.selectedTab;
  try {
    tab.splitview?.unsplitTabs?.();
    if (side === 'add') current.splitview.addTabs([tab]);
    else gBrowser.addTabSplitView(side === 'left' ? [tab, current] : [current, tab], { insertBefore: current, trigger: 'drag' });
    gBrowser.selectedTab = tab;
  } catch (error) { console.error('Zero: no se pudo dividir', error); }
}

/** Reordenar arrastrando (con el puntero, para cuidar la animación): pasados 6 px, la pestaña se
 *  levanta y sigue al ratón, las de su grupo (fijadas o no) le hacen hueco, y al soltarla Gecko la
 *  mueve. Un arrastre más corto es un clic. Llevada a la web de otra, se pone a su lado (vista dividida); lejos
 *  del raíl, fuera de esa web, a una ventana nueva. */
function reorder(win, st) {
  let drag = null;
  const DEAD = 6, TEAR = 80;
  const doc = win.document, t = st.host?.t ?? (es => es);
  // Mientras se arrastra sobre la web, el lado en que caería, en cristal sobre la tarjeta.
  const hint = el(doc, 'div', { id: 'zero-split-drop', 'aria-hidden': 'true' });
  doc.body.append(hint);
  st.cleanups.push(() => hint.remove());
  const showDrop = (side, card) => {
    if (!side) { hint.removeAttribute('side'); return; }
    if (hint.getAttribute('side') !== side) {
      hint.setAttribute('side', side);
      hint.dataset.label = side === 'add' ? t('Añadir a la vista dividida', 'Add to the split view') : t('Ponerla aquí, al lado', 'Put it here, side by side');
    }
    Object.assign(hint.style, { left: `${card.left}px`, top: `${card.top}px`, width: `${card.width}px`, height: `${card.height}px` });
  };
  st.rail.addEventListener('pointerdown', event => {
    st.dragged = false;
    if (event.button !== 0) return;
    const node = event.target.closest('.zero-tab');
    if (!node || node.hasAttribute('leaving') || event.target.closest('.zero-close, .zero-sound')) return;
    drag = { node, tab: st.tabOf.get(node), startY: event.clientY, startX: event.clientX, pointerId: event.pointerId, active: false };
  });
  st.rail.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.pointerId || !drag.tab) return;
    const dy = event.clientY - drag.startY;
    const dx = event.clientX - drag.startX;
    if (!drag.active) {
      if (Math.abs(dy) < DEAD && Math.abs(dx) < DEAD) return;
      drag.active = true;
      try { st.rail.setPointerCapture(event.pointerId); } catch { /* sin captura */ }
      st.rail.setAttribute('reordering', '');
      dock(st, null);
      drag.rows = [...st.tabsBox.children].filter(row => !row.hasAttribute('leaving') && st.tabOf.get(row)?.pinned === drag.tab.pinned);
      drag.index = drag.rows.indexOf(drag.node);
      drag.centers = drag.rows.map(row => { const r = row.getBoundingClientRect(); return r.top + r.height / 2; });
      drag.step = drag.rows.length > 1 ? (drag.centers.at(-1) - drag.centers[0]) / (drag.rows.length - 1) : 28;
      drag.node.setAttribute('dragging', '');
    }
    drag.node.style.transform = `translateY(${dy}px) scale(1.04)`;
    // Dónde caería: pasa al sitio de una vecina cuando su centro cruza el de ella.
    const center = drag.centers[drag.index] + dy;
    let target = drag.index;
    while (target > 0 && center < drag.centers[target - 1]) target--;
    while (target < drag.centers.length - 1 && center > drag.centers[target + 1]) target++;
    drag.target = target;
    // Lejos del raíl (a la derecha), soltarla la lleva a una ventana nueva, como sacarla de la barra de
    // pestañas en Kitsune; la fila lo avisa. Una fijada o la única pestaña, no.
    const card = cardRect(doc);
    drag.split = splitDrop({ point: { x: event.clientX, y: event.clientY }, card, rail: st.rail.getBoundingClientRect(), dragged: drag.tab, current: win.gBrowser.selectedTab,
      canSplit: typeof win.gBrowser.addTabSplitView === 'function' && !doc.documentElement.hasAttribute('zero-empty') });
    showDrop(drag.split, card);
    drag.outside = !drag.split && event.clientX - st.rail.getBoundingClientRect().right > TEAR && !drag.tab.pinned && win.gBrowser.visibleTabs.length > 1;
    drag.node.toggleAttribute('tearing', drag.outside);
    drag.rows.forEach((row, i) => {
      if (row === drag.node) return;
      const shift = target < drag.index && i >= target && i < drag.index ? drag.step
        : target > drag.index && i <= target && i > drag.index ? -drag.step : 0;
      row.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  });
  const end = event => {
    if (!drag || (event?.pointerId !== undefined && event.pointerId !== drag.pointerId)) return;
    const done = drag;
    drag = null;
    if (!done.active) return; // un clic: lo elige el clic
    st.dragged = true;        // y el clic que llega detrás de soltar no la elige
    // Sin transición al soltar: la fila ya está donde va y el orden nuevo llega a la vez.
    st.rail.setAttribute('settling', '');
    for (const row of done.rows) row.style.transform = '';
    done.node.removeAttribute('dragging');
    done.node.removeAttribute('tearing');
    st.rail.removeAttribute('reordering');
    showDrop(null);
    if (done.split && !done.tab.closing) {
      splitWith(win, done.tab, done.split);
    } else if (done.outside && !done.tab.closing) {
      win.gBrowser.replaceTabWithWindow(done.tab);
    } else if (done.target !== undefined && done.target !== done.index) {
      const anchor = st.tabOf.get(done.rows[done.target]);
      if (anchor && !done.tab.closing) {
        if (done.target < done.index) win.gBrowser.moveTabBefore(done.tab, anchor);
        else win.gBrowser.moveTabAfter(done.tab, anchor);
      }
    }
    win.requestAnimationFrame(() => win.requestAnimationFrame(() => st.rail?.removeAttribute('settling')));
  };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) st.rail.addEventListener(type, end);
}

/** Efecto Dock: cada icono crece según lo cerca que esté del ratón y aparta a sus vecinos. */
function dock(st, pointerY) {
  const nodes = [...st.rail.querySelectorAll('.zero-item:not([leaving], [hidden] > *)')];
  if (pointerY === null) { for (const node of nodes) node.style.removeProperty('--s'); return; }
  const centers = nodes.map(node => { const r = node.getBoundingClientRect(); return r.top + r.height / 2; });
  dockScales(centers, pointerY).forEach((scale, i) => nodes[i].style.setProperty('--s', scale.toFixed(3)));
}

export function attach(win, ctx) {
  const doc = win.document, { host } = ctx;
  const st = { host, cleanups: [], items: new Map(), tabOf: new WeakMap(), groupOf: new WeakMap(), fresh: new Set() };
  state.set(win, st);
  const listen = (target, type, fn, options) => { target.addEventListener(type, fn, options); st.cleanups.push(() => target.removeEventListener(type, fn, options)); };

  st.edge = el(doc, 'div', { id: 'zero-edge' });
  st.spacesBox = el(doc, 'div', { class: 'zero-spaces', role: 'tablist' });
  st.sep = el(doc, 'div', { class: 'zero-sep' });
  st.tabsBox = el(doc, 'div', { class: 'zero-tabs', role: 'tablist' });
  st.add = item(doc, 'zero-new', { 'aria-label': host.t('Nueva pestaña', 'New tab') });
  st.add.querySelector('.zero-fav').textContent = '+';
  st.add.querySelector('.zero-tt').textContent = host.t('Nueva pestaña', 'New tab');
  // De 3 en 3: cuántas quedan arriba y abajo, que también se pulsan para pasar.
  st.up = el(doc, 'button', { type: 'button', class: 'zero-window-more zero-window-up', hidden: 'true', tabindex: '-1' });
  st.down = el(doc, 'button', { type: 'button', class: 'zero-window-more zero-window-down', hidden: 'true', tabindex: '-1' });
  st.window = { on: false, index: 0, acc: 0 };
  st.rail = el(doc, 'nav', { id: 'zero-rail', 'aria-label': host.t('Pestañas', 'Tabs') }, [st.spacesBox, st.sep, st.up, st.tabsBox, st.down, st.add]);
  // La columna de pastillas de la izquierda (Risco, 15-10): el perfil y su modo arriba (zero-profiles), en
  // medio las pestañas y abajo los accesos directos; la columna se coloca y se aparta entera.
  st.dock = el(doc, 'div', { id: 'zero-dock' }, [st.rail]);
  doc.body.append(st.edge, st.dock);
  st.cleanups.push(() => { st.edge.remove(); st.dock.remove(); });

  const close = tab => { if (tab && !tab.closing) win.gBrowser.removeTab(tab, { animate: true }); };
  st.rail.addEventListener('click', event => {
    if (st.dragged) { st.dragged = false; return; } // venía de arrastrar
    if (event.target.closest('.zero-window-more')) { stepWindow(win, st, event.target.closest('.zero-window-up') ? -1 : 1); return; }
    const node = event.target.closest('.zero-item');
    if (!node || node.hasAttribute('leaving')) return;
    // La ×: cierra esa pestaña sin elegirla; el altavoz la silencia o le devuelve el sonido.
    if (event.target.closest('.zero-close')) { event.stopPropagation(); close(st.tabOf.get(node)); return; }
    if (event.target.closest('.zero-sound')) { event.stopPropagation(); st.tabOf.get(node)?.toggleMuteAudio(); return; }
    if (node.classList.contains('zero-space')) { void Promise.resolve(host.spaces?.select(win, node.dataset.space)).catch(() => {}); return; }
    const group = st.groupOf.get(node);
    if (group) { group.collapsed = !group.collapsed; return; }
    if (node === st.add) { (win.BrowserCommands?.openTab ?? win.BrowserOpenTab)?.call(win.BrowserCommands ?? win); return; }
    const tab = st.tabOf.get(node);
    if (!tab || tab.closing) return;
    // Varias a la vez, como en la barra de pestañas: Ctrl (⌘) + clic añade o quita una; Mayús + clic, un
    // tramo desde la última. El menú de pestaña de Gecko actúa luego sobre todas.
    const gb = win.gBrowser, accel = event.getModifierState('Accel');
    if (event.shiftKey) {
      const last = gb.lastMultiSelectedTab;
      if (!accel) { gb.selectedTab = last; gb.clearMultiSelectedTabs(); }
      gb.addRangeToMultiSelectedTabs(last, tab);
      return;
    }
    if (accel) {
      if (tab.multiselected) gb.removeFromMultiSelectedTabs(tab);
      else if (tab !== gb.selectedTab) { gb.addToMultiSelectedTabs(tab); gb.lastMultiSelectedTab = tab; }
      return;
    }
    gb.selectedTab = tab;
  });
  // Clic central: cierra la pestaña (como en la barra de pestañas).
  st.rail.addEventListener('auxclick', event => {
    if (event.button !== 1) return;
    const tab = st.tabOf.get(event.target.closest('.zero-tab'));
    if (tab && !tab.closing) { event.preventDefault(); close(tab); }
  });
  st.rail.addEventListener('mousedown', event => { if (event.button === 1) event.preventDefault(); }); // sin autodesplazamiento
  // Un enlace (o un texto con una dirección) soltado en el raíl se abre en una pestaña nueva, como en la
  // barra de pestañas de Kitsune, con los permisos de quien lo suelta. javascript: y data:, no.
  st.rail.addEventListener('dragover', event => {
    if (Services.droppedLinkHandler.canDropLink(event, true)) { event.preventDefault(); st.rail.setAttribute('dropping', ''); }
  });
  st.rail.addEventListener('dragleave', event => { if (!st.rail.contains(event.relatedTarget)) st.rail.removeAttribute('dropping'); });
  st.rail.addEventListener('drop', event => {
    st.rail.removeAttribute('dropping');
    let links = [];
    try { links = Services.droppedLinkHandler.dropLinks(event, true); } catch { /* nada que abrir */ }
    if (!links?.length) return;
    event.preventDefault();
    win.gBrowser.loadTabs(links.map(link => link.url), {
      inBackground: Services.prefs.getBoolPref('browser.tabs.loadInBackground', true) !== event.shiftKey,
      allowThirdPartyFixup: true,
      userContextId: win.gBrowser.selectedTab.getAttribute('usercontextid'),
      triggeringPrincipal: Services.droppedLinkHandler.getTriggeringPrincipal(event),
      policyContainer: Services.droppedLinkHandler.getPolicyContainer(event),
    });
  });
  // Clic derecho en una pestaña: el menú de pestaña de Gecko (recargar, fijar, mover a otro espacio…).
  st.rail.addEventListener('contextmenu', event => {
    const node = event.target.closest('.zero-tab');
    if (!node || !st.tabOf.get(node)) return;
    event.preventDefault();
    // Gecko carga los textos de este menú al abrirlo desde su barra de pestañas: desde el raíl también
    // (si no, salen filas vacías hasta que se abra allí una vez).
    win.gBrowser.translateTabContextMenu?.();
    doc.getElementById('tabContextMenu')?.openPopupAtScreen(event.screenX, event.screenY, true, event);
  });
  st.rail.addEventListener('keydown', event => {
    // Un grupo: Intro o espacio lo pliegan o lo despliegan.
    const group = st.groupOf.get(event.target.closest?.('.zero-group'));
    if (group && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); group.collapsed = !group.collapsed; return; }
    const node = event.target.closest?.('.zero-tab');
    if (!node) return;
    const tab = st.tabOf.get(node);
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (tab && !tab.closing) win.gBrowser.selectedTab = tab; }
    else if (event.key === 'Delete') { event.preventDefault(); close(tab); }
  });

  let frame = 0, pointerY = null;
  reorder(win, st);
  st.rail.addEventListener('mousemove', event => {
    if (st.rail.hasAttribute('reordering')) return; // arrastrando: el Dock se aparta
    pointerY = event.clientY;
    if (!frame) frame = win.requestAnimationFrame(() => { frame = 0; dock(st, pointerY); });
  });
  st.rail.addEventListener('mouseleave', () => { pointerY = null; win.cancelAnimationFrame(frame); frame = 0; dock(st, null); });

  // De 3 en 3: la rueda pasa de una en una (un trackpad manda muchos giros pequeños: se juntan).
  st.tabsBox.addEventListener('wheel', event => {
    if (!st.rail.hasAttribute('zero-window')) return;
    event.preventDefault();
    const now = win.performance.now();
    if (now - (st.window.at ?? 0) > 400) st.window.acc = 0;
    st.window.at = now;
    st.window.acc += event.deltaY * (event.deltaMode === 1 ? 24 : event.deltaMode === 2 ? 200 : 1);
    if (Math.abs(st.window.acc) < 24) return;
    if (now - (st.window.stepped ?? 0) < 90) return; // una rueda suave no se salta tres de golpe
    st.window.stepped = now;
    stepWindow(win, st, st.window.acc);
    st.window.acc = 0;
  }, { passive: false });
  if (host.prefs) {
    const name = prefName(host.prefix, PREFS.railWindow);
    const apply = () => { let on = false; try { on = host.prefs.getBoolPref(name, false); } catch { /* de serie */ } st.window.on = on; layoutWindow(win, st, true); };
    const observer = { observe: apply };
    host.prefs.addObserver(name, observer);
    st.cleanups.push(() => host.prefs.removeObserver(name, observer));
    st.window.on = (() => { try { return host.prefs.getBoolPref(name, false); } catch { return false; } })();
  }

  // «Pestañas: solo iconos» (ajuste de Zero): el raíl no se ensancha; el nombre de la que está bajo el
  // ratón sale en una etiqueta junto a su icono, como en el Dock.
  if (host.prefs) {
    const name = prefName(host.prefix, PREFS.railIcons);
    const apply = () => { let on = false; try { on = host.prefs.getBoolPref(name, false); } catch { /* de serie */ } st.rail.toggleAttribute('zero-icons', on); if (!on) hideTip(); };
    const observer = { observe: apply };
    host.prefs.addObserver(name, observer);
    st.cleanups.push(() => host.prefs.removeObserver(name, observer));
    apply();
  }
  st.tip = el(doc, 'div', { id: 'zero-rail-tip', 'aria-hidden': 'true' });
  doc.body.append(st.tip);
  st.cleanups.push(() => st.tip.remove());
  function hideTip() { st.tip?.removeAttribute('shown'); }
  const showTip = event => {
    if (!st.rail.hasAttribute('zero-icons') || st.rail.hasAttribute('reordering')) return;
    const node = event.target.closest?.('.zero-item');
    const label = node?.getAttribute('aria-label') || node?.querySelector('.zero-tt')?.textContent;
    if (!node || !label) { st.tipFor = null; hideTip(); return; }
    // Con el efecto Dock la fila se mueve un poco: la etiqueta la sigue mientras el ratón se mueve.
    const r = node.getBoundingClientRect(), rail = st.rail.getBoundingClientRect();
    if (st.tipFor !== node) { st.tipFor = node; st.tip.textContent = label; }
    st.tip.style.left = `${rail.right + 8}px`;
    st.tip.style.top = `${r.top + r.height / 2}px`;
    st.tip.setAttribute('shown', '');
  };
  st.rail.addEventListener('mouseover', showTip);
  st.rail.addEventListener('mousemove', showTip);
  st.rail.addEventListener('mouseleave', () => { st.tipFor = null; hideTip(); });

  const container = win.gBrowser.tabContainer;
  // Con muchas pestañas el raíl se desplaza: la elegida siempre a la vista, con un poco de aire.
  // Se mide con offsetTop y no con el rectángulo: la que acaba de abrirse aún entra encogida.
  const keepInView = (instant = false) => win.requestAnimationFrame(() => {
    if (layoutWindow(win, st, instant)) return; // de 3 en 3: la ventana va a la elegida
    const node = st.tabsBox.querySelector('.zero-tab[selected]:not([leaving])');
    if (!node || node.offsetParent !== st.rail) return;
    const air = 7, top = node.offsetTop - air, bottom = node.offsetTop + node.offsetHeight + air;
    const { scrollTop, clientHeight } = st.rail;
    const to = top < scrollTop ? top : bottom > scrollTop + clientHeight ? bottom - clientHeight : null;
    if (to !== null) st.rail.scrollTo({ top: to, behavior: instant || quiet(win) ? 'instant' : 'smooth' });
  });
  listen(container, 'TabSelect', () => keepInView());
  listen(container, 'TabOpen', event => { st.fresh.add(event.target); render(win, st); });
  // Al elegir otra, Gecko avisa a las dos que cambian (TabAttrModified, «selected») y se repintan solas:
  // repintar todas costaba más que un fotograma con muchas pestañas. Solo la vista rápida (las de paso,
  // que no salen en el raíl) y la vista dividida (se marca la de debajo) cambian qué filas se ven.
  listen(container, 'TabSelect', event => {
    if ([event.detail?.previousTab, win.gBrowser.selectedTab].some(tab => tab && (passing(st, tab) || tab.splitview))) render(win, st);
  });
  for (const type of ['TabClose', 'TabMove', 'TabPinned', 'TabUnpinned', 'TabShow', 'TabHide',
    'TabGroupCreate', 'TabGroupRemoved', 'TabGroupCollapse', 'TabGroupExpand', 'TabGrouped', 'TabUngrouped', 'TabGroupUpdate', 'TabGroupMoved']) {
    listen(container, type, () => render(win, st));
  }
  listen(container, 'TabAttrModified', event => {
    const node = st.items.get(event.target);
    if (node) fill(win, st, event.target, node);
  });
  // «titlechanged» lo pone Gecko sin avisar (justo después del cambio de título), y «multiselected» y
  // «pending» también: se miran los atributos.
  const attention = new win.MutationObserver(records => {
    for (const { target } of records) { const node = st.items.get(target); if (node) fill(win, st, target, node); }
  });
  attention.observe(container, { subtree: true, attributes: true, attributeFilter: ['titlechanged', 'attention', 'multiselected', 'pending', 'discarded'] });
  st.cleanups.push(() => attention.disconnect());
  const unwatch = host.spaces?.watch?.(win, () => { render(win, st); keepInView(true); });
  if (unwatch) st.cleanups.push(unwatch);

  render(win, st);
  keepInView(true);
}

export function detach(win) {
  const st = state.get(win);
  if (!st) return;
  state.delete(win);
  for (const undo of st.cleanups.reverse()) { try { undo(); } catch { /* ya no estaba */ } }
}
