/* Kitsune Zero · tus estadísticas: una pastilla de la columna (entre los accesos directos y los ajustes) que abre un
 * panel con dónde pasas el tiempo, cuántas búsquedas haces y en qué se te va (Risco, 9-11). Desde el 23-11, con logros.
 * Desde el 08-12, una hoja de cristal que brota de su pastilla y flota sobre la ventana (Risco: «el tema de las stats,
 * viendo la estética de todo el navegador, me parece extremadamente feo»): primero cuánto y cómo va el periodo, luego en
 * qué, dónde y lo que has estudiado, y los logros en una fila. Sin rejillas de casillas ni cifras sueltas en tarjetas.
 *
 * Cómo se cuenta (uno para todas las ventanas):
 * - Tiempo: cada 5 s, a la web (su dominio) de la pestaña que se ve en la ventana con el foco, si la persona está
 *   ahí (ha tocado el teclado o el ratón en los últimos 2 min) o la pestaña suena (un vídeo, música). Las ventanas
 *   privadas no cuentan, ni las páginas internas.
 * - Búsquedas: cada página de resultados de un buscador instalado (Services.search.parseSubmissionURL). No se
 *   guarda qué se buscó.
 * - Webs: cada página nueva que se abre en una pestaña.
 * - Estudio: el tiempo, con la ventana en modo Estudio. Y lo que suman otras piezas con sumar(): notas, subrayados,
 *   citas y pomodoros. De las notas solo se cuenta cuántas; nada de lo que dicen.
 * Se guarda en el perfil (kitsune-zero-estadisticas.json), solo en este ordenador; se puede apagar y borrar desde
 * el propio panel o desde los ajustes. Lo puro (sumar, resumir, categorías) está en zero-stats.mjs.
 */
import { setInterval, clearInterval } from 'resource://gre/modules/Timer.sys.mjs';
import { prefName } from './zero-config.sys.mjs';
import { animates } from './zero-motion.sys.mjs';
import { dayKey, emptyData, sanitize, addTime, addSearch, addPage, addCount, merge, prune, summarize, compare, byMonth, shares, axis, siteName, formatDuration, CATEGORIES } from './zero-stats.mjs';
import { estado, medidas, nuevos } from './zero-logros.mjs';

const HTML = 'http://www.w3.org/1999/xhtml';
const FILE = 'kitsune-zero-estadisticas.json';
const PREF = 'stats';          // contar o no (de serie, sí)
const SPAN_PREF = 'stats.span'; // lo último que se miró: 1, 7, 30 o 365 días
const TICK = 5;                // segundos entre cuenta y cuenta
const IDLE = 120_000;          // sin tocar nada en 2 min, ya no se está mirando
const SAVE_EVERY = 60_000;
const state = new WeakMap();

// El contador, uno para todas las ventanas.
const tracker = { host: null, data: null, loading: null, timer: null, saveTimer: null, dirty: false, windows: new Set(), listeners: new Set(), lastSearch: '' };

const el = (doc, tag, attrs = {}, kids = []) => {
  const node = doc.createElementNS(HTML, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...kids);
  return node;
};

function enabled(host) {
  try { return host.prefs.getBoolPref(prefName(host.prefix, PREF), true); } catch { return true; }
}
const path = () => PathUtils.join(Services.dirsvc.get('ProfD', Ci.nsIFile).path, FILE);

async function load() {
  tracker.loading ??= (async () => {
    try {
      tracker.data = sanitize(await IOUtils.readJSON(path()));
    } catch (error) {
      tracker.data = emptyData();
      // Si hay archivo y no se entiende, se aparta antes de empezar de nuevo: un año de historial no se pisa.
      if (!(DOMException.isInstance(error) && error.name === 'NotFoundError')) {
        console.error('Kitsune Zero: las estadísticas no se pueden leer', error);
        tracker.readOnly = true;
        try { await IOUtils.copy(path(), `${path()}.ilegible-${dayKey()}`); tracker.readOnly = false; } catch { /* ni copiarlo: no se guarda nada esta vez */ }
      }
    }
    prune(tracker.data, dayKey());
  })();
  return tracker.loading;
}

async function save() {
  if (!tracker.dirty || !tracker.data || tracker.readOnly) return;
  tracker.dirty = false;
  try { await IOUtils.writeJSON(path(), tracker.data, { tmpPath: `${path()}.tmp` }); } catch { tracker.dirty = true; }
}

function changed() {
  tracker.dirty = true;
  for (const fn of tracker.listeners) { try { fn(); } catch { /* un panel cerrado */ } }
}

/** Los logros que se acaban de conseguir: se apuntan y la isla de la ventana que se usa lo dice, de uno en uno. */
function achievements() {
  if (!tracker.data) return;
  const found = nuevos(tracker.data, dayKey());
  if (!found.length) return;
  tracker.dirty = true;
  const win = Services.focus.activeWindow ?? [...tracker.windows][0], st = win && state.get(win);
  if (!st?.island) return;
  found.slice(0, 3).forEach((item, i) => win.setTimeout(() => st.island.alert(st.t(item.es, item.en), st.t('Logro conseguido', 'Achievement unlocked'), 4200), i * 4600));
}

/** Suma a un contador (estudio, pomos, notas, subrayados, citas). Lo usan las demás piezas. */
export function sumar(key, n = 1) {
  if (!tracker.host || !enabled(tracker.host)) return;
  void load().then(() => {
    if (!addCount(tracker.data, dayKey(), key, n)) return;
    changed();
    achievements();
  });
}

function isPrivate(win) {
  try { return ChromeUtils.importESModule('resource://gre/modules/PrivateBrowsingUtils.sys.mjs').PrivateBrowsingUtils.isWindowPrivate(win); } catch { return false; }
}

/** El dominio que cuenta de una dirección (www.youtube.com → youtube.com; las plataformas de clase, enteras:
 *  campus.digitechfp.com), o null si no es una web. */
export function siteOf(uri) {
  try {
    if (!/^https?$/.test(uri.scheme)) return null;
    let base = null;
    try { base = Services.eTLD.getBaseDomain(uri); } catch { /* una IP o un nombre suelto: el nombre */ }
    return siteName(uri.host, base);
  } catch { return null; }
}

/** El servicio de búsqueda: desde Gecko 158 ya no está en Services (Services.search), sino en su módulo. */
export function searchService() {
  return Services.search ?? ChromeUtils.importESModule('moz-src:///toolkit/components/search/SearchService.sys.mjs').SearchService;
}

function tick(forced = null) {
  if (!tracker.data || !tracker.host || !enabled(tracker.host)) return;
  const win = forced ?? Services.focus.activeWindow;
  if (!win || !tracker.windows.has(win) || isPrivate(win) || win.windowState === win.STATE_MINIMIZED) return;
  const tab = win.gBrowser?.selectedTab;
  let idle = 0;
  try { idle = Cc['@mozilla.org/widget/useridleservice;1'].getService(Ci.nsIUserIdleService).idleTime; } catch { /* sin servicio: se cuenta */ }
  if (idle > IDLE && !(tab?.hasAttribute('soundplaying') && !tab.hasAttribute('muted'))) return;
  const site = siteOf(win.gBrowser.selectedBrowser?.currentURI);
  const today = dayKey();
  let some = !!site && addTime(tracker.data, today, site, TICK, new Date().getHours());
  if (site && win.document.documentElement.hasAttribute('zero-estudio')) { addCount(tracker.data, today, 'estudio', TICK); some = true; }
  if (some) changed();
}

/** Una página nueva en una pestaña: cuenta como web visitada y, si es la de resultados de un buscador, como
 *  búsqueda (la misma dirección dos veces seguidas, una). */
function visited(win, uri) {
  if (!tracker.data || !enabled(tracker.host) || isPrivate(win) || !/^https?$/.test(uri?.scheme ?? '')) return;
  const today = dayKey();
  addPage(tracker.data, today);
  try {
    const found = searchService().parseSubmissionURL(uri.spec);
    if (found?.engine && found.terms && tracker.lastSearch !== uri.spec) { addSearch(tracker.data, today); tracker.lastSearch = uri.spec; }
  } catch { /* el buscador aún no está listo */ }
  changed();
}

function startTracking(win, host) {
  tracker.host ??= host;
  tracker.windows.add(win);
  void load();
  tracker.timer ??= setInterval(tick, TICK * 1000);
  tracker.saveTimer ??= setInterval(() => { achievements(); void save(); }, SAVE_EVERY);
  void load().then(achievements);
  if (!tracker.quit) {
    tracker.quit = { observe: () => void save() };
    Services.obs.addObserver(tracker.quit, 'quit-application-granted');
  }
}

function stopTracking(win) {
  tracker.windows.delete(win);
  void save();
  if (tracker.windows.size) return;
  clearInterval(tracker.timer); clearInterval(tracker.saveTimer);
  tracker.timer = tracker.saveTimer = null;
  if (tracker.quit) { try { Services.obs.removeObserver(tracker.quit, 'quit-application-granted'); } catch { /* ya no estaba */ } tracker.quit = null; }
}

/** Todo lo contado, para la copia de Kitsune; y juntarlo con lo de una. */
export async function todo() {
  await load();
  if (tracker.readOnly) throw new Error('ilegible');
  return tracker.data;
}
export async function traer(valor) {
  await load();
  const days = merge(tracker.data, sanitize(valor));
  tracker.dirty = true;
  await save();
  changed();
  return days;
}

/** Borra todo lo contado (desde el panel o los ajustes). */
export async function forget() {
  tracker.data = emptyData();
  tracker.dirty = true;
  await save();
  changed();
}

/** Para las pruebas: lo contado ahora mismo y contar ya una vuelta. */
export const _debug = { tick: win => tick(win), visited, data: () => tracker.data, save, load, file: () => path() };

// ---------------------------------------------------------------- el panel: una hoja de cristal que brota de su pastilla

const ICON = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect x="2" y="8" width="3" height="6" rx="1.2"/><rect x="6.5" y="4" width="3" height="10" rx="1.2"/><rect x="11" y="1.5" width="3" height="12.5" rx="1.2"/></svg>');
const SPANS = [1, 7, 30, 365];
const locale = t => t('es-ES', 'en-GB');
const dateOf = day => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d); };
const cap = text => (text ? text[0].toUpperCase() + text.slice(1) : text);
const brief = (fmt, date) => fmt.format(date).replace('.', '');
const pending = new WeakMap();   // las listas que están cambiando: su temporizador
const icons = new Map();         // web → la dirección con favicon, o null (una vez por sesión)

/** Las columnas de la gráfica: las horas de hoy, los días de la semana o del mes, o los meses del año. Cada una con su
 *  tiempo, lo que fue en modo Estudio, su etiqueta de debajo y lo que dice al pasar por encima. */
function columns(sum, span, t) {
  const fmt = options => new Intl.DateTimeFormat(locale(t), options);
  if (span === 1) {
    const now = new Date().getHours();
    return sum.hours.map((seconds, h) => ({ seconds, estudio: 0, now: h === now, tick: h % 6 === 0 ? `${h} h` : '', label: t(`De ${h}:00 a ${h + 1}:00`, `${h}:00 to ${h + 1}:00`) }));
  }
  if (span === 365) {
    const months = byMonth(sum.days).slice(-12), long = fmt({ month: 'long', year: 'numeric' }), short = fmt({ month: 'short' });
    return months.map(({ month, seconds, estudio }, i) => {
      const date = dateOf(`${month}-01`);
      return { seconds, estudio, now: i === months.length - 1, tick: brief(short, date), label: cap(long.format(date)) };
    });
  }
  const weekday = fmt({ weekday: 'short' }), dayMonth = fmt({ day: 'numeric', month: 'short' }), long = fmt({ weekday: 'long', day: 'numeric', month: 'long' });
  const n = sum.days.length;
  return sum.days.map(({ day, seconds, estudio }, i) => {
    const date = dateOf(day), last = i === n - 1;
    const tick = last ? t('hoy', 'today') : span === 7 ? brief(weekday, date) : (n - 1 - i) % 7 === 0 ? brief(dayMonth, date) : '';
    return { seconds, estudio, now: last, tick, label: cap(long.format(date)) };
  });
}

/** Cambia un texto fundiendo el de antes en el nuevo (las cifras se asientan; nada cambia de golpe). */
function swap(win, st, box, text) {
  const live = [...box.children].filter(node => !node.hasAttribute('leaving'));
  if (!st.fresh && live.length === 1 && live[0].textContent === text) return;
  for (const node of live) node.setAttribute('leaving', '');
  if (st.fresh || !animates(win)) for (const node of [...box.children]) node.remove();
  else win.setTimeout(() => { for (const node of box.querySelectorAll(':scope > [leaving]')) node.remove(); }, 460);
  box.append(el(win.document, 'span', {}, [text]));
}

/** Pinta una lista: si son los mismos elementos en el mismo orden, los actualiza (las barras cambian de tamaño); si no,
 *  lo de antes se funde y entra lo nuevo (con su animación de entrada, de CSS). */
function keyed(win, st, box, items, keyOf, make, update) {
  const keys = items.map(keyOf).join('\n');
  if (!st.fresh && box.dataset.keys === keys && !pending.has(box)) {
    [...box.children].forEach((node, i) => update(node, items[i], i));
    return;
  }
  box.dataset.keys = keys;
  const nodes = items.map((item, i) => { const node = make(item, i); node.style.setProperty('--i', String(i)); update(node, item, i); return node; });
  win.clearTimeout(pending.get(box));
  pending.delete(box);
  const old = [...box.children];
  if (st.fresh || !old.length || !animates(win)) { box.replaceChildren(...nodes); return; }
  for (const node of old) node.setAttribute('leaving', '');
  pending.set(box, win.setTimeout(() => { pending.delete(box); box.replaceChildren(...nodes); }, 170));
}

const tip = (node, value, label) => { node.dataset.tip = value; node.dataset.tipLabel = label; };

/** El favicon de una web, si Kitsune lo tiene (con o sin «www.»); si no, su inicial sobre un color suyo. */
function setIcon(win, box, site) {
  const letter = () => {
    const hue = [...site].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 360, 7);
    box.replaceChildren(site[0].toUpperCase());
    box.setAttribute('letter', '');
    box.style.setProperty('--zero-stats-hue', String(hue));
  };
  const show = url => {
    if (!url) { letter(); return; }
    const img = el(win.document, 'img', { src: `page-icon:${url}`, alt: '' });
    img.addEventListener('error', letter, { once: true });
    box.removeAttribute('letter');
    box.replaceChildren(img);
  };
  if (icons.has(site)) { show(icons.get(site)); return; }
  letter();
  void (async () => {
    let found = null;
    try {
      const { PlacesUtils } = ChromeUtils.importESModule('resource://gre/modules/PlacesUtils.sys.mjs');
      for (const url of [`https://${site}/`, `https://www.${site}/`, `http://${site}/`]) {
        if (await PlacesUtils.favicons.getFaviconForPage(Services.io.newURI(url))) { found = url; break; }
      }
    } catch { /* sin Places: la inicial */ }
    icons.set(site, found);
    if (found && box.isConnected && box.dataset.site === site) show(found);
  })();
}

function render(win, st) {
  if (!st.root.hasAttribute('open')) return;
  const { t } = st, doc = win.document;
  const nf = new Intl.NumberFormat(locale(t));
  const plural = (n, one, many) => `${nf.format(n)} ${n === 1 ? one : many}`;
  st.root.toggleAttribute('off', !enabled(st.host));
  paintSpans(st);
  const data = tracker.data ?? emptyData(), today = dayKey(), span = st.span;
  const sum = summarize(data, today, span);

  // Lo primero: cuánto, cuánto de ello estudiando y cómo va frente a lo de antes (el año no se compara: no hay otro).
  swap(win, st, st.total, formatDuration(sum.total, t));
  st.totalWhat.textContent = { 1: t('en la web hoy', 'online today'), 7: t('en la web estos 7 días', 'online these 7 days'), 30: t('en la web estos 30 días', 'online these 30 days'), 365: t('en la web este año', 'online this year') }[span];
  swap(win, st, st.study, formatDuration(sum.counters.estudio, t));
  const { cambio } = span === 365 ? { cambio: null } : compare(data, today, span, span === 1 ? new Date().getHours() : null);
  const pct = cambio === null ? null : Math.round(Math.abs(cambio) * 100);
  const before = { 1: t('que ayer a estas horas', 'than yesterday by now'), 7: t('que los 7 días anteriores', 'than the 7 days before'), 30: t('que los 30 días anteriores', 'than the 30 days before') }[span];
  swap(win, st, st.delta, pct === null ? '' : pct === 0 ? t(`Lo mismo ${before}`, `The same ${before}`) : `${pct} % ${cambio < 0 ? t('menos', 'less') : t('más', 'more')} ${before}`);

  // La gráfica: columnas finas desde una línea; abajo, lo que fue en modo Estudio.
  const cols = columns(sum, span, t);
  const { top, ticks } = axis(Math.max(0, ...cols.map(c => c.seconds)));
  keyed(win, st, st.grid, ticks, v => `${v}/${top}`,
    () => el(doc, 'span', {}, [el(doc, 'small')]),
    (node, v) => { node.style.setProperty('--y', (v / top).toFixed(4)); node.firstChild.textContent = formatDuration(v, t); });
  st.cols.style.setProperty('--n', String(cols.length));
  keyed(win, st, st.cols, cols, () => `${span}:${cols.length}:${cols[0]?.label}`,
    () => el(doc, 'span', { class: 'zero-stats-day', role: 'listitem', tabindex: '0' }, [el(doc, 'span', { class: 'zero-stats-bar' }, [el(doc, 'i', { class: 'zero-stats-rest' }), el(doc, 'i', { class: 'zero-stats-studied' })])]),
    (node, col) => {
      const studied = Math.min(col.estudio, col.seconds), value = col.seconds ? formatDuration(col.seconds, t) : t('Nada', 'Nothing');
      // El alto de la columna y, dentro, qué parte fue estudiando (las dos partes suman 1: con flex-grow menor que 1
      // no llenarían la columna).
      node.style.setProperty('--h', (col.seconds / top).toFixed(4));
      node.style.setProperty('--s', col.seconds ? (studied / col.seconds).toFixed(4) : '0');
      node.style.setProperty('--r', col.seconds ? (1 - studied / col.seconds).toFixed(4) : '0');
      node.toggleAttribute('some', col.seconds > 0);
      node.toggleAttribute('both', studied > 0 && col.seconds - studied > 0);
      node.toggleAttribute('now', col.now);
      node.dataset.tick = col.tick;
      const extra = studied >= 60 ? ` · ${formatDuration(studied, t)} ${t('en modo Estudio', 'in Study mode')}` : '';
      tip(node, value, `${col.label}${extra}`);
      node.setAttribute('aria-label', `${col.label}: ${value}${extra}`);
    });

  // En qué: una barra partida (cada categoría con su color, como mucho cuatro y «Lo demás») y su leyenda.
  const name = id => { const info = CATEGORIES.find(c => c.id === id); return t(info?.es ?? id, info?.en ?? id); };
  const what = shares(sum.categories);
  const percent = share => (share < 0.005 ? '<1 %' : `${Math.round(share * 100)} %`);
  const nameOf = item => (item.id === 'rest' ? t('Lo demás', 'Everything else') : name(item.id));
  const detailOf = item => (item.id === 'rest' ? item.folded.slice(0, 4).map(f => name(f.id)).join(', ') : '');
  keyed(win, st, st.split, what, item => item.id,
    item => el(doc, 'i', { 'data-hue': item.hue }),
    (node, item) => {
      node.style.setProperty('--w', item.share.toFixed(4));
      tip(node, formatDuration(item.seconds, t), `${nameOf(item)} · ${percent(item.share)}${detailOf(item) ? ` (${detailOf(item)})` : ''}`);
    });
  st.split.setAttribute('aria-label', what.map(item => `${nameOf(item)}: ${percent(item.share)}`).join(', '));
  keyed(win, st, st.legend, what, item => item.id,
    item => el(doc, 'li', { 'data-hue': item.hue }, [el(doc, 'i', { 'aria-hidden': 'true' }), el(doc, 'span', { class: 'zero-stats-name' }), el(doc, 'span', { class: 'zero-stats-value' })]),
    (node, item) => {
      node.children[1].textContent = nameOf(item);
      node.children[2].textContent = percent(item.share);
      tip(node, formatDuration(item.seconds, t), detailOf(item) || nameOf(item));
    });
  st.whatBox.toggleAttribute('empty', !what.length);

  // Dónde: las cinco webs con más tiempo, con su icono y una barra del color de la luz.
  const sites = sum.sites.slice(0, 5), most = sites[0]?.seconds || 1;
  keyed(win, st, st.sites, sites, item => item.site,
    item => {
      const icon = el(doc, 'span', { class: 'zero-stats-icon', 'aria-hidden': 'true', 'data-site': item.site });
      setIcon(win, icon, item.site);
      return el(doc, 'li', {}, [icon, el(doc, 'span', { class: 'zero-stats-name' }, [item.site]), el(doc, 'span', { class: 'zero-stats-value' }), el(doc, 'i', { class: 'zero-stats-track', 'aria-hidden': 'true' }, [el(doc, 'b')])]);
    },
    (node, item) => {
      node.children[2].textContent = formatDuration(item.seconds, t);
      node.style.setProperty('--w', Math.max(0.02, item.seconds / most).toFixed(4));
      node.setAttribute('aria-label', `${item.site}: ${formatDuration(item.seconds, t)}`);
    });
  st.whereBox.toggleAttribute('empty', !sites.length);

  // Estudiando: lo que suman el pomodoro, el bloc y el rotulador, y la racha.
  const racha = medidas(data, today).racha;
  const studyRows = [
    ['pomos', 'reloj', sum.counters.pomos, t('pomodoro', 'pomodoro'), t('pomodoros', 'pomodoros')],
    ['notas', 'nota', sum.counters.notas, t('nota nueva', 'new note'), t('notas nuevas', 'new notes')],
    ['subrayados', 'rotulador', sum.counters.subrayados, t('subrayado', 'highlight'), t('subrayados', 'highlights')],
    ['citas', 'cita', sum.counters.citas, t('cita al bloc', 'quote kept'), t('citas al bloc', 'quotes kept')],
    ...(racha >= 2 ? [['racha', 'llama', racha, t('día seguido', 'day in a row'), t('días seguidos', 'days in a row')]] : []),
  ];
  keyed(win, st, st.studyList, studyRows, row => row[0],
    row => el(doc, 'li', { 'data-icono': row[1] }, [el(doc, 'i', { 'aria-hidden': 'true' }), el(doc, 'b', { class: 'zero-stats-swap' }), el(doc, 'span')]),
    (node, [, , n, one, many]) => {
      swap(win, st, node.children[1], nf.format(n));
      node.children[2].textContent = n === 1 ? one : many;
      node.toggleAttribute('zero', !n);
      node.setAttribute('aria-label', plural(n, one, many));
    });

  // Los logros: una fila de medallas, siempre en el mismo orden; las conseguidas, de metal, y la siguiente, marcada.
  const logros = estado(data, today), got = logros.filter(item => item.dia).length;
  const next = logros.filter(item => !item.dia).sort((a, b) => b.parte - a.parte)[0];
  st.achCount.textContent = t(`${got} de ${logros.length}`, `${got} of ${logros.length}`);
  const dateFmt = new Intl.DateTimeFormat(locale(t), { day: 'numeric', month: 'long' });
  keyed(win, st, st.achievements, logros, item => item.id,
    item => el(doc, 'span', { class: 'zero-logro', role: 'listitem', tabindex: '0', 'data-icono': item.icono, 'data-grado': item.grado }, [el(doc, 'i', { 'aria-hidden': 'true' })]),
    (node, item) => {
      const amount = item.unidad === 'tiempo' ? `${formatDuration(item.lleva, t)} ${t('de', 'of')} ${formatDuration(item.meta, t)}` : `${nf.format(Math.floor(item.lleva))} ${t('de', 'of')} ${nf.format(item.meta)}`;
      const when = item.dia ? t(`Conseguido el ${dateFmt.format(dateOf(item.dia))}`, `Unlocked on ${dateFmt.format(dateOf(item.dia))}`) : amount;
      node.style.setProperty('--p', item.parte.toFixed(3));
      node.toggleAttribute('hecho', !!item.dia);
      node.toggleAttribute('next', item === next && item.parte > 0);
      tip(node, t(item.es, item.en), `${t(item.porque, item.why)} · ${when}`);
      node.setAttribute('aria-label', `${t(item.es, item.en)}. ${t(item.porque, item.why)}. ${when}`);
    });

  st.counts.textContent = `${plural(sum.searches, t('búsqueda', 'search'), t('búsquedas', 'searches'))} · ${plural(sum.pages, t('web abierta', 'page opened'), t('webs abiertas', 'pages opened'))}`;
  st.fresh = false;
}

/** La pastilla de la elegida en «Hoy · 7 días · 30 días · Un año»: se desliza de una a otra. */
function paintSpans(st) {
  for (const button of st.spans.querySelectorAll('button')) {
    const its = Number(button.dataset.span) === st.span;
    button.toggleAttribute('on', its);
    button.setAttribute('aria-checked', String(its));
    if (its) { st.thumb.style.translate = `${button.offsetLeft}px 0`; st.thumb.style.width = `${button.offsetWidth}px`; }
  }
}

/** De dónde brota la hoja: de su pastilla (el origen de la escala con todo el movimiento, y unos píxeles hacia ella con
 *  el suave). Con el tamaño de la hoja sin escalar (offset*), no el de la animación. */
function aim(win, st) {
  const r = st.button.getBoundingClientRect(), s = st.sheet;
  if (!r.width) return;
  const bx = r.left + r.width / 2, by = r.top + r.height / 2;
  s.style.setProperty('--zero-stats-origin', `${Math.round(bx - s.offsetLeft)}px ${Math.round(by - s.offsetTop)}px`);
  const dx = bx - (s.offsetLeft + s.offsetWidth / 2), dy = by - (s.offsetTop + s.offsetHeight / 2), len = Math.hypot(dx, dy) || 1;
  s.style.setProperty('--zero-stats-dx', `${(dx / len * 10).toFixed(1)}px`);
  s.style.setProperty('--zero-stats-dy', `${(dy / len * 10).toFixed(1)}px`);
}

/** Las cifras y las barras entran escalonadas al abrir (o al cambiar de periodo); luego, sin esperas. */
function settle(win, st, ms) {
  win.clearTimeout(st.settling);
  st.root.removeAttribute('settled');
  st.settling = win.setTimeout(() => st.root.setAttribute('settled', ''), ms);
}

async function open(win, st) {
  await load();
  if (st.root.hasAttribute('open')) return;
  aim(win, st);
  st.root.removeAttribute('changing');
  // Antes de pintar: render lee medidas (la pastilla del periodo) y eso fija ya las transiciones de lo nuevo.
  settle(win, st, 1600);
  st.root.setAttribute('open', '');
  st.button.setAttribute('aria-expanded', 'true');
  win.document.documentElement.setAttribute('zero-stats-open', '');
  st.fresh = true;
  st.thumb.setAttribute('still', '');
  render(win, st);
  win.requestAnimationFrame(() => win.requestAnimationFrame(() => st.thumb.removeAttribute('still')));
  st.body.scrollTop = 0;
  st.sheet.focus({ focusVisible: false });
}

function close(win, st) {
  if (!st.root.hasAttribute('open')) return;
  aim(win, st);
  st.root.removeAttribute('open');
  st.button.setAttribute('aria-expanded', 'false');
  win.document.documentElement.removeAttribute('zero-stats-open');
  showTip(win, st, null);
}

/** El valor de lo que está bajo el ratón (o con el foco), en una etiqueta de cristal encima. */
function showTip(win, st, node) {
  if (!node?.dataset?.tip) { st.tip.removeAttribute('open'); return; }
  // Ya a la vista, se desliza de una columna a otra; si no, aparece donde toca (sin venir de la última).
  st.tip.toggleAttribute('glide', st.tip.hasAttribute('open'));
  st.tipValue.textContent = node.dataset.tip;
  st.tipLabel.textContent = node.dataset.tipLabel ?? '';
  const target = node.querySelector('.zero-stats-bar') ?? node;
  const r = target.getBoundingClientRect(), w = st.tip.offsetWidth, h = st.tip.offsetHeight;
  const top = (node.classList.contains('zero-stats-day') && r.height < 4) ? node.getBoundingClientRect().bottom - 30 : r.top;
  st.tip.style.left = `${Math.round(Math.max(8, Math.min(win.innerWidth - w - 8, r.left + r.width / 2 - w / 2)))}px`;
  st.tip.style.top = `${Math.round(Math.max(8, top - h - 10))}px`;
  st.tip.setAttribute('open', '');
}

export function attach(win, ctx) {
  const doc = win.document, { host } = ctx;
  const dock = doc.getElementById('zero-dock');
  if (!dock || !host?.prefs) return;
  const t = host.t ?? (es => es);
  const st = { host, t, cleanups: [], span: 7, island: ctx.island, fresh: true };
  try { const saved = Number(host.prefs.getStringPref(prefName(host.prefix, SPAN_PREF), '7')); st.span = SPANS.includes(saved) ? saved : 7; } catch { /* de serie */ }
  state.set(win, st);
  const listen = (target, type, fn, options) => { target.addEventListener(type, fn, options); st.cleanups.push(() => target.removeEventListener(type, fn, options)); };
  startTracking(win, host);
  st.cleanups.push(() => stopTracking(win));
  listen(win, 'unload', () => detach(win), { once: true });
  ctx.settings?.add(settingsSection(host));

  const title = t('Tus estadísticas', 'Your stats');
  st.button = el(doc, 'button', { type: 'button', class: 'zero-stats-button', title, 'aria-label': title, 'aria-expanded': 'false', 'aria-controls': 'zero-stats' },
    [el(doc, 'span', { class: 'zero-fav', 'aria-hidden': 'true', style: `--zero-stats-icon: url("${ICON}")` })]);
  st.pill = el(doc, 'div', { id: 'zero-stats-pill', class: 'zero-pill', role: 'group', 'aria-label': title }, [st.button]);
  // Entre los accesos directos y lo de abajo (Risco, 9-11: «entre Kitsune y los accesos directos»).
  const after = doc.getElementById('zero-shortcuts');
  if (after?.parentNode === dock) after.after(st.pill); else dock.append(st.pill);

  st.thumb = el(doc, 'span', { class: 'zero-stats-thumb', 'aria-hidden': 'true' });
  st.spans = el(doc, 'span', { class: 'zero-stats-spans', role: 'radiogroup', 'aria-label': t('Cuánto tiempo', 'How long') },
    [st.thumb, ...[[1, t('Hoy', 'Today')], [7, t('7 días', '7 days')], [30, t('30 días', '30 days')], [365, t('Un año', 'One year')]].map(([span, label]) =>
      el(doc, 'button', { type: 'button', role: 'radio', 'data-span': String(span) }, [label]))]);
  const swapBox = (cls = '') => el(doc, 'span', { class: `zero-stats-swap ${cls}`.trim() });
  const key = hue => el(doc, 'i', { class: 'zero-stats-key', 'data-hue': hue, 'aria-hidden': 'true' });
  st.total = swapBox('zero-stats-total');
  st.totalWhat = el(doc, 'span', { class: 'zero-stats-what' });
  st.study = swapBox('zero-stats-studytime');
  st.delta = swapBox('zero-stats-delta');
  st.grid = el(doc, 'div', { class: 'zero-stats-grid', 'aria-hidden': 'true' });
  st.cols = el(doc, 'div', { class: 'zero-stats-cols', role: 'list', 'aria-label': t('Tiempo en la web', 'Time online') });
  st.split = el(doc, 'div', { class: 'zero-stats-split', role: 'img' });
  st.legend = el(doc, 'ul', { class: 'zero-stats-legend' });
  st.sites = el(doc, 'ul', { class: 'zero-stats-sites' });
  st.studyList = el(doc, 'ul', { class: 'zero-stats-studylist' });
  st.achCount = el(doc, 'small');
  st.achievements = el(doc, 'div', { class: 'zero-logros', role: 'list', 'aria-label': t('Logros', 'Achievements') });
  st.counts = el(doc, 'small', { class: 'zero-stats-counts' });
  st.toggle = el(doc, 'button', { type: 'button', class: 'zero-stats-action' });
  st.clear = el(doc, 'button', { type: 'button', class: 'zero-stats-action' }, [t('Borrar', 'Clear')]);
  st.close = el(doc, 'button', { type: 'button', class: 'zero-stats-close', title: t('Cerrar (Esc)', 'Close (Esc)'), 'aria-label': t('Cerrar', 'Close') });
  const empty = text => el(doc, 'p', { class: 'zero-stats-empty' }, [text]);
  st.whatBox = el(doc, 'section', { class: 'zero-stats-whatbox' }, [el(doc, 'h5', {}, [t('En qué', 'On what')]), st.split, st.legend, empty(t('Aún no hay nada contado.', 'Nothing counted yet.'))]);
  st.whereBox = el(doc, 'section', { class: 'zero-stats-wherebox' }, [el(doc, 'h5', {}, [t('Dónde', 'Where')]), st.sites, empty(t('Navega un poco y vuelve.', 'Browse a little and come back.'))]);
  st.body = el(doc, 'div', { class: 'zero-stats-body' }, [
    el(doc, 'div', { class: 'zero-stats-lead' }, [
      el(doc, 'p', { class: 'zero-stats-line' }, [key('time'), st.total, st.totalWhat]),
      el(doc, 'p', { class: 'zero-stats-line zero-stats-line-study' }, [key('study'), st.study, el(doc, 'span', { class: 'zero-stats-what' }, [t('en modo Estudio', 'in Study mode')])]),
      st.delta,
    ]),
    el(doc, 'div', { class: 'zero-stats-chart' }, [st.grid, st.cols]),
    el(doc, 'div', { class: 'zero-stats-three' }, [
      st.whatBox, st.whereBox,
      el(doc, 'section', { class: 'zero-stats-studybox' }, [el(doc, 'h5', {}, [t('Estudiando', 'Studying')]), st.studyList]),
    ]),
    el(doc, 'section', { class: 'zero-stats-logrosbox' }, [el(doc, 'h5', {}, [t('Logros', 'Achievements'), st.achCount]), st.achievements]),
    el(doc, 'footer', {}, [st.counts, el(doc, 'small', { class: 'zero-stats-local' }, [t('Solo en este ordenador', 'Only on this computer')]), st.toggle, st.clear]),
  ]);
  st.sheet = el(doc, 'div', { class: 'zero-stats-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'zero-stats-title', tabindex: '-1' }, [
    el(doc, 'header', {}, [el(doc, 'h4', { id: 'zero-stats-title' }, [title]), st.spans, st.close]),
    st.body,
  ]);
  st.root = el(doc, 'section', { id: 'zero-stats' }, [st.sheet]);
  st.tipValue = el(doc, 'b');
  st.tipLabel = el(doc, 'span');
  st.tip = el(doc, 'div', { id: 'zero-stats-tip', role: 'tooltip' }, [st.tipValue, st.tipLabel]);
  doc.body.append(st.root, st.tip);
  st.cleanups.push(() => { st.pill.remove(); st.root.remove(); st.tip.remove(); doc.documentElement.removeAttribute('zero-stats-open'); });
  const paintToggle = () => { st.toggle.textContent = enabled(host) ? t('Pausar', 'Pause') : t('Seguir contando', 'Resume'); };
  paintToggle();

  const back = () => { close(win, st); st.button.focus({ focusVisible: false }); };
  st.button.addEventListener('click', () => { if (st.root.hasAttribute('open')) close(win, st); else void open(win, st); });
  st.close.addEventListener('click', back);
  // Un clic fuera de la hoja (en el velo) la cierra.
  st.root.addEventListener('mousedown', event => { if (event.target === st.root && event.button === 0) back(); });
  st.spans.addEventListener('click', event => {
    const span = Number(event.target.closest('[data-span]')?.dataset.span);
    if (!span || span === st.span) return;
    st.span = span;
    try { host.prefs.setStringPref(prefName(host.prefix, SPAN_PREF), String(span)); } catch { /* sin ajustes */ }
    st.root.setAttribute('changing', '');
    settle(win, st, 1100);
    render(win, st);
  });
  st.sheet.addEventListener('mouseover', event => showTip(win, st, event.target.closest?.('[data-tip]')));
  st.sheet.addEventListener('mouseleave', () => showTip(win, st, null));
  st.sheet.addEventListener('focusin', event => showTip(win, st, event.target.closest?.('[data-tip]')));
  st.sheet.addEventListener('focusout', () => showTip(win, st, null));
  st.body.addEventListener('scroll', () => showTip(win, st, null), { passive: true });
  st.toggle.addEventListener('click', () => { try { host.prefs.setBoolPref(prefName(host.prefix, PREF), !enabled(host)); } catch { /* sin ajustes */ } });
  st.clear.addEventListener('click', () => {
    // Dos pasos: el primer clic pregunta.
    if (!st.clear.hasAttribute('sure')) { st.clear.setAttribute('sure', ''); st.clear.textContent = t('¿Borrar todo, también los logros?', 'Clear everything, achievements too?'); return; }
    st.clear.removeAttribute('sure'); st.clear.textContent = t('Borrar', 'Clear');
    void forget();
  });
  // Con el panel abierto, como mucho una vuelta cada dos segundos: se cuenta cada poco y no tiene que parpadear.
  const refresh = () => {
    if (!st.root.hasAttribute('open') || st.refreshing) return;
    st.refreshing = win.setTimeout(() => { st.refreshing = 0; if (!st.sheet.querySelector('[data-tip]:hover')) render(win, st); }, 2000);
  };
  tracker.listeners.add(refresh);
  st.cleanups.push(() => { tracker.listeners.delete(refresh); win.clearTimeout(st.refreshing); win.clearTimeout(st.settling); });
  const observer = { observe: () => { paintToggle(); render(win, st); } };
  host.prefs.addObserver(prefName(host.prefix, PREF), observer);
  st.cleanups.push(() => host.prefs.removeObserver(prefName(host.prefix, PREF), observer));
  listen(win, 'keydown', event => { if (event.key === 'Escape' && st.root.hasAttribute('open')) { event.preventDefault(); event.stopPropagation(); back(); } }, true);
  // Ir a otra pestaña, o pedir una nueva, cierra el panel: no tapa lo que se acaba de pedir.
  listen(win.gBrowser.tabContainer, 'TabSelect', () => close(win, st));

  // Las webs que se abren (y las búsquedas): las de todas las pestañas de la ventana.
  const progress = {
    onLocationChange(browser, webProgress, request, location, flags) {
      if (!webProgress?.isTopLevel || flags & Ci.nsIWebProgressListener.LOCATION_CHANGE_SAME_DOCUMENT) return;
      visited(win, location);
    },
  };
  win.gBrowser.addTabsProgressListener(progress);
  st.cleanups.push(() => win.gBrowser.removeTabsProgressListener(progress));
}

export function detach(win) {
  const st = state.get(win);
  if (!st) return;
  state.delete(win);
  for (const undo of st.cleanups.reverse()) { try { undo(); } catch { /* ya no estaba */ } }
}

/** La fila de los ajustes: contar o no. */
export function settingsSection(host) {
  return {
    id: 'stats',
    rows: [{
      kind: 'switch', id: PREF,
      label: host.t('Estadísticas', 'Stats'),
      detail: host.t('Cuenta dónde pasas el tiempo y cuántas búsquedas haces, solo en este ordenador.', 'Counts where your time goes and how many searches you make, only on this computer.'),
      get: () => enabled(host),
      set: on => host.prefs.setBoolPref(prefName(host.prefix, PREF), !!on),
      watch: fn => {
        const observer = { observe: () => fn() };
        host.prefs.addObserver(prefName(host.prefix, PREF), observer);
        return () => host.prefs.removeObserver(prefName(host.prefix, PREF), observer);
      },
    }],
  };
}
