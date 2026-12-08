/* Kitsune Zero · la música, como en Opera.
 *
 * Decisión de Risco (15-10): «integrar que puedas enlazar tu cuenta de Spotify o lo que sea, como hace Opera,
 * y que si lo minimizas puedas tener un mini panel de control flotante que puedas poner donde quieras, que
 * siempre se superponga a no ser que lo cierres, pero que no se corte el audio».
 *
 * - En la pastilla de los accesos directos, arriba, un botón de música. La primera vez, la lista de servicios;
 *   el elegido se guarda (kitsune.zero.music.service: su nombre, o una dirección para otro cualquiera).
 * - El reproductor es la web del servicio, con tu cuenta, en un navegador propio dentro de un panel de cristal
 *   junto a la columna: la música sigue aunque se cambie de pestaña o se cierre el panel.
 * - Minimizado, un minirreproductor flotante que se arrastra a donde se quiera (kitsune.zero.music.mini: la esquina de
 *   arriba a la izquierda de la bola, en px) y queda encima de todo; cerrarlo no corta la música, y el botón vuelve a
 *   abrir el panel con la misma. Risco (08-12): «molaría que quedara como una bola, con la imagen de la canción que
 *   está sonando por encima, y que cuando pusieras el ratón por encima recuperase como la opacidad, y que saliera la
 *   cápsula». En reposo, una bola con la portada, algo transparente, y un aro fino con lo que lleva la canción; al
 *   pasar el ratón, opaca y crecida en cápsula (portada, título, artista, anterior, pausa, siguiente, abrir y cerrar)
 *   hacia el lado con sitio. La geometría y el aro, puros, en zero-music-mini.mjs.
 * - Lo que suena lo dice la propia web (MediaSession) al controlador de medios de Gecko.
 * - El panel tiene el ancho que pide la web del servicio (Spotify no baja de 800 px: con 380 se cortaba, Risco
 *   19-10); se estrecha o ensancha desde su borde derecho (kitsune.zero.music.width; doble clic, el de serie),
 *   y si queda más estrecho que la web, esta se ve entera pero más pequeña (zero-music-fit).
 * - La DRM (Risco, 22-10: con Spotify no sonaba nada): está apagada hasta que una web la pide, y la barra
 *   «Activar DRM» de Gecko solo sale en las pestañas. Si la pide la web del panel, el panel saca la suya (lo
 *   dice zero-drm-child); su botón la activa como el de Gecko, y cuando Widevine está instalado la web se recarga.
 * - En Windows, lo que se pone en la web de Spotify suena por su app (zero-spotify), y el minipanel lleva la app.
 * Va en Windows, macOS y Linux.
 */
import { prefName } from './zero-config.sys.mjs';
import { fitMusic, MUSIC_MIN_WIDTH } from './zero-music-fit.mjs';
import { MINI_BALL, parseMiniAt, clampBall, growSide, positionAt, progressAt } from './zero-music-mini.mjs';
import { animates } from './zero-motion.sys.mjs';
import { esSpotify } from './zero-spotify.mjs';
import { porLaApp, conectar, alEstado, tocar } from './zero-spotify.sys.mjs';
import { app as appSpotify } from './zero-spotify-app.sys.mjs';

const HTML = 'http://www.w3.org/1999/xhtml';
const SVG = 'http://www.w3.org/2000/svg';
// La bola espera un poco antes de crecer (pasar rozándola no la abre) y la cápsula, algo más antes de recogerse (si el
// ratón sale y vuelve enseguida, no parpadea).
const MINI_OPEN_DELAY = 70;
const MINI_CLOSE_DELAY = 450;
const SERVICE_PREF = 'music.service';
const MINI_PREF = 'music.mini';
const WIDTH_PREF = 'music.width';
const DRM_ACTOR = 'KitsuneZeroDrm';
// Widevine es la única DRM que Gecko descarga (las demás vienen con el sistema): su versión, al quedar instalada.
const WIDEVINE_PREF = 'media.gmp-widevinecdm.version';
// El ancho por debajo del cual la web de cada servicio se corta (medido el 19-10; 0, se adapta a cualquiera).
export const SERVICES = Object.freeze([
  ['spotify', 'Spotify', 'https://open.spotify.com/', 800],
  ['youtube-music', 'YouTube Music', 'https://music.youtube.com/', 0],
  ['apple-music', 'Apple Music', 'https://music.apple.com/', 0],
  ['soundcloud', 'SoundCloud', 'https://soundcloud.com/', 960],
  ['deezer', 'Deezer', 'https://www.deezer.com/', 0],
  ['tidal', 'Tidal', 'https://listen.tidal.com/', 0],
].map(([id, name, url, width]) => Object.freeze({ id, name, url, width })));
const EVENTS = ['activated', 'deactivated', 'metadatachange', 'playbackstatechange', 'supportedkeyschange', 'positionstatechange'];
const state = new WeakMap();

// En qué ha quedado la DRM que pide una web (lo dice zero-drm-child): solo cuenta la del panel de la música.
export class KitsuneZeroDrmParent extends JSWindowActorParent {
  receiveMessage({ name, data }) {
    if (name !== 'ZeroDrm:status') return;
    const browser = this.browsingContext.top?.embedderElement;
    // Gecko 157 llama documentGlobal a lo que antes era ownerGlobal.
    const st = browser && state.get(browser.documentGlobal ?? browser.ownerGlobal);
    if (st?.browser === browser) drmStatus(st, data?.status);
  }
}

let drmUsers = 0;

function useDrmActor() {
  if (drmUsers++ > 0) return;
  try {
    ChromeUtils.registerWindowActor(DRM_ACTOR, {
      parent: { esModuleURI: import.meta.url },
      child: { esModuleURI: new URL('./zero-drm-child.sys.mjs', import.meta.url).href, observers: ['mediakeys-request'] },
      allFrames: true,
      messageManagerGroups: ['browsers'],
      safeForUntrustedWebProcess: true, // solo dice en qué ha quedado la DRM: nada que la web pueda aprovechar
    });
  } catch { /* ya estaba */ }
}

function dropDrmActor() {
  if (--drmUsers > 0) return;
  drmUsers = 0;
  try { ChromeUtils.unregisterWindowActor(DRM_ACTOR); } catch { /* ya no estaba */ }
}

const el = (doc, tag, attrs = {}, kids = []) => {
  const node = doc.createElementNS(HTML, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...kids);
  return node;
};

/** El servicio elegido: { name, url }, o null. Vale el nombre de uno de la lista o una dirección http(s). */
export function serviceOf(value) {
  const known = SERVICES.find(service => service.id === value);
  if (known) return known;
  try {
    const url = new URL(value);
    // Una dirección de uno de la lista (una lista de Spotify, por ejemplo) pide el mismo ancho que él.
    const width = SERVICES.find(service => new URL(service.url).hostname === url.hostname)?.width ?? 0;
    if (/^https?:$/.test(url.protocol)) return { id: 'custom', name: url.hostname.replace(/^www\./, ''), url: url.href, width };
  } catch { /* nada */ }
  return null;
}

const readService = host => { try { return host.prefs.getStringPref(prefName(host.prefix, SERVICE_PREF), ''); } catch { return ''; } };
const readWidth = host => { try { return host.prefs.getIntPref(prefName(host.prefix, WIDTH_PREF), 0); } catch { return 0; } };

/** Abre la música desde `anchor` (su botón, o el altavoz del panel de sonido en la variante «Sobrio»): la
 *  primera vez, la lista de servicios; luego, el reproductor (o lo minimiza si ya está a la vista). */
export function openMusic(win, anchor) {
  const st = state.get(win);
  if (!st) return;
  if (anchor && anchor !== st.anchor) { st.anchor?.removeAttribute('on'); st.anchor = anchor; }
  const service = serviceOf(readService(st.host));
  if (!service) { if (st.services.hasAttribute('open')) closeServices(st); else openServices(win, st); return; }
  closeServices(st);
  ensurePanel(win, st, service);
  show(win, st, st.view === 'open' ? 'mini' : 'open');
}

/** Lo que suena en la música (para el panel de sonido): { service, title, artist, art, playing, live }, o null
 *  sin servicio elegido. */
export function musicNow(win) {
  const st = state.get(win);
  const service = st ? serviceOf(readService(st.host)) : null;
  if (!service) return null;
  const c = st.controller;
  let meta = null;
  try { meta = c?.isActive ? c.getMetadata() : null; } catch { /* la web no dice nada */ }
  return { service: service.name, title: meta?.title || '', artist: meta?.artist || '', art: meta?.artwork?.at(-1)?.src ?? null,
           playing: !!c?.isPlaying, live: !!c?.isActive };
}

/** Pausa/sigue ('play') o pasa de canción ('next', 'prev'). */
function drive(st, name) {
  const c = st?.controller;
  try {
    // Gecko 158 pide el motivo de la pausa (las versiones que no lo piden no lo miran).
    // Con la app de Spotify cerrada no hay a quién darle: se toca en la web, que la abre y se conecta.
    if (name === 'play' && conApp(st) && !c.isActive) tocar(st.browser);
    else if (name === 'play') { if (c.isPlaying) c.pause('user'); else c.play(); }
    else if (name === 'next') c.nextTrack();
    else if (name === 'prev') c.prevTrack();
  } catch { /* aún no suena nada */ }
}

/** Lo mismo, desde fuera (el panel de sonido). */
export function musicControl(win, name) { drive(state.get(win), name); }

/** ¿Suena por la app de Spotify? (solo su web, en Windows) */
const conApp = st => porLaApp() && esSpotify(st.serviceUrl);

function controllerOf(st) {
  if (conApp(st)) return appSpotify;
  try { return st.browser?.browsingContext?.mediaController ?? null; } catch { return null; }
}

/** El panel con el reproductor (se crea la primera vez y ya no se quita: la música no se corta). */
function ensurePanel(win, st, service) {
  const doc = win.document;
  if (st.panel && st.serviceUrl === service.url) return;
  if (!st.panel) {
    st.title = el(doc, 'span', { class: 'zero-music-name' });
    st.drmText = el(doc, 'span');
    st.drmButton = el(doc, 'button', { type: 'button' }, [st.t('Activar DRM', 'Enable DRM')]);
    st.drm = el(doc, 'div', { class: 'zero-music-drm', role: 'status', hidden: 'true' }, [st.drmText, st.drmButton]);
    st.panel = el(doc, 'section', { id: 'zero-music', 'aria-label': st.t('Música', 'Music') }, [
      el(doc, 'header', {}, [
        st.title,
        el(doc, 'button', { type: 'button', class: 'zero-music-change', title: st.t('Otro servicio', 'Another service'), 'aria-label': st.t('Otro servicio', 'Another service') }),
        el(doc, 'button', { type: 'button', class: 'zero-music-minimize', title: st.t('Minimizar', 'Minimize'), 'aria-label': st.t('Minimizar', 'Minimize') }),
      ]),
      st.drm,
    ]);
    st.panel.querySelector('.zero-music-minimize').addEventListener('click', () => show(win, st, 'mini'));
    st.panel.querySelector('.zero-music-change').addEventListener('click', () => { show(win, st, 'closed'); openServices(win, st); });
    st.drmButton.addEventListener('click', () => {
      if (st.drmView === 'sin-app') win.openTrustedLinkIn('https://www.spotify.com/download/', 'tab');
      else if (st.drmView === 'no-ha-ido') void conectar(st.browser);
      else enableDrm(st);
    });
    st.panel.append(resizeEdge(win, st));
    doc.body.append(st.panel);
    useDrmActor();
    st.cleanups.push(() => { stopDrmWait(st); dropDrmActor(); });
  }
  showDrm(st, null);
  st.browser?.remove();
  const browser = doc.createXULElement('browser');
  for (const [k, v] of Object.entries({ type: 'content', remote: 'true', maychangeremoteness: 'true', disableglobalhistory: 'true', messagemanagergroup: 'browsers', flex: '1' })) browser.setAttribute(k, v);
  browser.classList.add('zero-music-player');
  st.panel.append(browser);
  st.browser = browser;
  st.serviceUrl = service.url;
  st.need = service.width ?? 0;
  st.title.textContent = service.name;
  // Activo, como la pestaña elegida: se pinta y puede empezar a sonar sola (Firefox no deja a las de fondo).
  try { browser.docShellIsActive = true; } catch { /* sin esa propiedad */ }
  allowAutoplay(service.url);
  browser.loadURI(Services.io.newURI(service.url), { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
  watchController(win, st);
}

/** El reproductor que se ha elegido suena sin un clic dentro de su web. Con el autoplay con sonido bloqueado (lo de
 *  serie), un play() que no venga de un clic en la página falla: al abrir el panel (la web retoma lo que sonaba) o al
 *  usar el minipanel, la isla o las teclas multimedia, que son de Zero y no de la web. Spotify lo toma por una
 *  canción que no se puede poner y pasa a la siguiente (Risco, 12-11: «te pasa las 3 primeras canciones»). El
 *  permiso es del origen del servicio y solo para esta sesión. */
function allowAutoplay(url) {
  try {
    const principal = Services.scriptSecurityManager.createContentPrincipalFromOrigin(new URL(url).origin);
    Services.perms.addFromPrincipal(principal, 'autoplay-media', Ci.nsIPermissionManager.ALLOW_ACTION, Ci.nsIPermissionManager.EXPIRE_SESSION);
  } catch { /* una dirección sin origen */ }
}

/** La DRM que pide la web del panel: apagada, la barra para activarla; sin Widevine (Gecko ya lo está
 *  descargando), la barra lo dice y la web se recarga al quedar instalado; lista (cuando la web crea sus claves),
 *  sin barra. */
function drmStatus(st, status) {
  if (status === 'api-disabled' || status === 'cdm-disabled') showDrm(st, 'off');
  else if (status === 'cdm-not-installed') { showDrm(st, 'installing'); reloadWhenInstalled(st); }
  else if (status === 'available' || status === 'cdm-created') {
    if (st.drmView === 'off' || st.drmView === 'installing') showDrm(st, null);
  }
}

/** 'off' (apagada: el aviso y su botón), 'installing' (solo el aviso), lo de la app de Spotify ('conectando', 'abriendo',
 *  'sin-app', 'no-ha-ido') o null (sin barra). */
function showDrm(st, view) {
  st.drm.hidden = !view;
  st.drmView = view;
  if (!view) return;
  const name = st.title.textContent, t = st.t;
  const [text, button] = {
    off: [t(`${name} necesita la DRM (contenido protegido) para sonar.`, `${name} needs DRM (protected content) to play.`), t('Activar DRM', 'Enable DRM')],
    installing: [t('Instalando la DRM (Widevine)…', 'Installing DRM (Widevine)…'), null],
    conectando: [t('Conectando con la app de Spotify…', 'Connecting to the Spotify app…'), null],
    abriendo: [t('Abriendo la app de Spotify: tarda unos segundos…', 'Opening the Spotify app: it takes a few seconds…'), null],
    'sin-app': [t('Para que suene hace falta la app de Spotify (vale la gratuita).', 'To play, you need the Spotify app (the free one works).'), t('Descargarla', 'Get it')],
    'no-ha-ido': [t('No he podido conectar con la app de Spotify.', 'Could not connect to the Spotify app.'), t('Reintentar', 'Try again')],
  }[view];
  st.drmText.textContent = text;
  st.drmButton.textContent = button ?? '';
  st.drmButton.hidden = !button;
}

/** Cómo va la conexión de una web de Spotify con su app: en la barra del panel o, si es una pestaña, en la isla. */
function appStatus(win, st, browser, como) {
  if (browser !== st.browser) {
    if ((browser.documentGlobal ?? browser.ownerGlobal) !== win || win.gBrowser?.selectedBrowser !== browser) return;
    const [text, detail] = { abriendo: [st.t('Abriendo la app de Spotify…', 'Opening the Spotify app…'), ''], 'sin-app': ['Spotify', st.t('Para que suene hace falta su app', 'To play, its app is needed')],
      'no-ha-ido': ['Spotify', st.t('No he podido conectar con su app', 'Could not connect to its app')] }[como] ?? [];
    if (text) st.island?.alert(text, detail, 4200);
    return;
  }
  if (['conectando', 'abriendo', 'sin-app', 'no-ha-ido'].includes(como)) showDrm(st, como);
  else if (['conectando', 'abriendo', 'sin-app', 'no-ha-ido'].includes(st.drmView)) showDrm(st, null);
}

/** El ayudante de la app, solo mientras se ve el minipanel. */
function useApp(st) {
  const wanted = conApp(st) && st.view === 'mini';
  if (wanted && !st.stopApp) st.stopApp = appSpotify.usar();
  else if (!wanted && st.stopApp) { st.stopApp(); st.stopApp = null; }
}

/** Lo mismo que el botón de la barra de Gecko: la enciende (también Widevine, si se apagó) y recarga la web; al
 *  encenderla, Gecko instala Widevine si falta, y la web se recarga cuando lo tiene. */
function enableDrm(st) {
  Services.prefs.setBoolPref('media.eme.enabled', true);
  if (Services.prefs.getPrefType('media.gmp-widevinecdm.enabled') && !Services.prefs.getBoolPref('media.gmp-widevinecdm.enabled')) {
    Services.prefs.setBoolPref('media.gmp-widevinecdm.enabled', true);
  }
  showDrm(st, 'installing');
  reloadWhenInstalled(st);
}

// Con Widevine, la barra se va y la web se recarga (si vuelve a fallar, la vuelve a sacar).
function reloadWhenInstalled(st) {
  if (st.drmWait) return;
  st.drmWait = () => {
    if (!Services.prefs.getStringPref(WIDEVINE_PREF, '')) return;
    stopDrmWait(st);
    showDrm(st, null);
    st.browser?.reload();
  };
  Services.prefs.addObserver(WIDEVINE_PREF, st.drmWait);
  st.drmWait();
}

function stopDrmWait(st) {
  if (!st.drmWait) return;
  Services.prefs.removeObserver(WIDEVINE_PREF, st.drmWait);
  st.drmWait = null;
}

/** Lo que dice el controlador de medios de Gecko (lo que suena), en el minipanel. */
function watchController(win, st) {
  // El mismo siempre: la app de Spotify es una para todas las ventanas, y lo que no se quite se queda hasta cerrar Kitsune.
  const update = st.pintar ??= event => { if (event?.type) heard(win, st, event); paintMini(win, st); };
  const hook = () => {
    // El zoom va con la web: si cambia de proceso al cargar, se vuelve a poner.
    applyZoom(st);
    const controller = controllerOf(st);
    if (controller === st.controller) return;
    if (st.controller) for (const name of EVENTS) st.controller.removeEventListener(name, update);
    st.controller = controller;
    st.position = null; // por dónde va lo dice el controlador nuevo
    if (controller) for (const name of EVENTS) controller.addEventListener(name, update);
    update();
  };
  win.clearInterval(st.hooking);
  // El controlador cambia con el proceso de la web (al cargar): se vuelve a mirar de vez en cuando.
  st.hooking = win.setInterval(hook, 1000);
  hook();
}

/** Por dónde va la canción, si la web lo dice (positionstatechange): se guarda con la hora para seguir contando. */
function heard(win, st, event) {
  const now = win.performance.now();
  if (event.type === 'positionstatechange') {
    st.position = { duration: event.duration, position: event.position, rate: event.playbackRate, at: now };
  } else if (event.type === 'deactivated') {
    st.position = null;
  } else if (event.type === 'metadatachange' && st.position && now - st.position.at > 1500) {
    // Otra canción y la web aún no ha dicho por dónde va: sin aro, mejor que el de la anterior.
    st.position = null;
  }
}

/** Lo que suena, en el minirreproductor: portada, título, artista, pausa o reproducir y el aro. */
function paintMini(win, st) {
  const controller = st.controller;
  let meta = null;
  try { meta = controller?.getMetadata(); } catch { /* la web no dice nada */ }
  const title = meta?.title || st.browser?.contentTitle || st.title?.textContent || '';
  const artist = meta?.artist || '';
  const art = meta?.artwork?.at(-1)?.src ?? null;
  // Otra canción con el minirreproductor a la vista: la portada y el texto se funden de la una a la otra, no de golpe.
  const soft = st.view === 'mini' && animates(win);
  const oldArt = st.miniArt.hidden ? null : st.miniArt.getAttribute('src');
  if (soft && oldArt && art !== oldArt) {
    // La portada de antes, encima, se va fundiendo y deja ver la nueva.
    const ghost = st.miniArt.cloneNode();
    ghost.classList.add('zero-mini-ghost');
    // Quieta en el giro que llevaba (con todo el movimiento, la portada gira como un vinilo).
    ghost.style.animation = 'none';
    ghost.style.rotate = win.getComputedStyle(st.miniArt)?.rotate ?? '';
    st.disc.append(ghost);
    ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 480, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'forwards' }).finished
      .then(() => ghost.remove(), () => ghost.remove());
  } else if (soft && art && !oldArt) {
    st.miniArt.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.4, 0, .2, 1)' });
  }
  if (art) { if (st.miniArt.getAttribute('src') !== art) st.miniArt.setAttribute('src', art); st.miniArt.hidden = false; }
  else st.miniArt.hidden = true;
  // Sin portada, una nota en la bola.
  st.disc.toggleAttribute('bare', !art);
  setMiniText(win, st, title, artist, soft && !!st.miniTitle.textContent && title !== st.miniTitle.textContent);

  const playing = !!controller?.isPlaying;
  const now = win.performance.now();
  // Spotify por su app: cuánto dura y por dónde va lo dice su ayudante cada vez que pregunta (solo lo nuevo).
  if (controller === appSpotify && appSpotify.ahora !== st.appSeen) {
    st.appSeen = appSpotify.ahora;
    st.position = appSpotify.ahora.dura > 0 ? { duration: appSpotify.ahora.dura, position: appSpotify.ahora.va, rate: 1, at: now } : null;
  } else if (st.position && playing !== st.wasPlaying) {
    // Al pausar o seguir sin que la web lo diga, se cuenta desde aquí (pausada, la canción no avanza).
    st.position = { ...st.position, position: positionAt(st.position, st.wasPlaying, now) ?? st.position.position, at: now };
  }
  st.wasPlaying = playing;
  st.mini.toggleAttribute('playing', playing);
  const label = playing ? st.t('Pausa', 'Pause') : st.t('Reproducir', 'Play');
  st.miniPlay.setAttribute('aria-label', label);
  st.miniPlay.title = label;
  paintRing(win, st, playing);
}

/** El título y el artista; con `fade`, el de antes se va (un momento) y el nuevo entra, subiendo unos píxeles. Si
 *  cambia otra vez a medias, entra el último. */
function setMiniText(win, st, title, artist, fade) {
  st.textWanted = { title, artist };
  const put = () => {
    const { title: t, artist: a } = st.textWanted;
    st.miniTitle.textContent = t;
    st.miniArtist.textContent = a;
    st.miniText.title = a ? `${t} · ${a}` : t;
  };
  if (st.textSwap) return;
  if (!fade) { put(); return; }
  const nodes = [st.miniTitle, st.miniArtist];
  const ease = 'cubic-bezier(.4, 0, .2, 1)';
  st.textSwap = Promise.all(nodes.map(node => node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: ease, fill: 'forwards' }).finished))
    .catch(() => {})
    .then(() => {
      put();
      for (const node of nodes) {
        node.getAnimations().forEach(old => old.cancel());
        node.animate([{ opacity: 0, translate: '0 3px' }, { opacity: 1, translate: '0 0' }], { duration: 320, easing: ease });
      }
    })
    .finally(() => { st.textSwap = null; });
}

/** El aro de la bola: lo que lleva la canción (si la web o la app lo dicen) y, si no, un aro entero mientras suena.
 *  Avanza a saltos de medio píxel, con un temporizador y solo a la vista: nada se repinta en cada fotograma. */
function paintRing(win, st, playing) {
  win.clearTimeout(st.ringTimer);
  const p = st.view === 'mini' ? progressAt(st.position, playing, win.performance.now()) : null;
  st.mini.toggleAttribute('timed', p !== null);
  if (p === null) return;
  const offset = 100 - p * 100;
  // Un salto (otra canción, adelantar) se anima; lo que avanza solo, no.
  st.arc.style.transition = Math.abs(offset - (st.arcAt ?? offset)) > 1.5 ? '' : 'none';
  st.arc.style.strokeDashoffset = offset.toFixed(2);
  st.arcAt = offset;
  if (!playing) return;
  const step = st.position.duration * 1000 / 270 / (st.position.rate > 0 ? st.position.rate : 1);
  st.ringTimer = win.setTimeout(() => paintRing(win, st, true), Math.min(5000, Math.max(250, step)));
}

const cssMs = (win, name) => parseFloat(win.getComputedStyle(win.document.documentElement)?.getPropertyValue(name)) || 0;

/** La bola, en su sitio: pegada por la izquierda si la cápsula crece a la derecha, y por la derecha si crece a la
 *  izquierda (así crece desde la bola, que no se mueve). */
function anchorMini(win, st) {
  const { x, y } = st.at;
  st.mini.style.top = `${y}px`;
  if (st.side === 'left') { st.mini.style.left = 'auto'; st.mini.style.right = `${win.innerWidth - x - MINI_BALL}px`; }
  else { st.mini.style.right = 'auto'; st.mini.style.left = `${x}px`; }
}

function setSide(st, side) {
  st.side = side;
  st.mini.setAttribute('side', side);
}

/** Dónde va la bola: donde se dejó (dentro de la ventana) o abajo a la derecha. */
function placeMini(win, st) {
  let saved = null;
  try { saved = parseMiniAt(st.host.prefs.getStringPref(prefName(st.host.prefix, MINI_PREF), '')); } catch { /* de serie */ }
  const room = { width: win.innerWidth, height: win.innerHeight };
  st.at = clampBall(saved ?? { x: room.width - MINI_BALL - 40, y: room.height - MINI_BALL - 40 }, room);
  if (!st.mini.hasAttribute('wide')) setSide(st, growSide({ x: st.at.x, width: room.width }));
  anchorMini(win, st);
}

/** La bola crece en cápsula hacia el lado donde hay sitio. */
function widen(win, st) {
  win.clearTimeout(st.widenTimer);
  if (st.view !== 'mini' || st.dragging || st.mini.hasAttribute('wide')) return;
  const side = growSide({ x: st.at.x, width: win.innerWidth });
  if (side !== st.side) {
    // Aún recogiéndose hacia el otro lado: espera a ser bola para cambiar de lado (si no, daría un salto).
    const wait = (st.settleAt ?? 0) - win.performance.now();
    if (wait > 0) { st.widenTimer = win.setTimeout(() => widen(win, st), wait); return; }
    setSide(st, side);
    anchorMini(win, st);
  }
  st.mini.setAttribute('wide', '');
}

/** La cápsula vuelve a ser bola. */
function narrow(win, st) {
  win.clearTimeout(st.narrowTimer);
  if (!st.mini.hasAttribute('wide')) return;
  st.mini.removeAttribute('wide');
  st.settleAt = win.performance.now() + cssMs(win, '--zero-t-morph') + cssMs(win, '--zero-wait') + 40;
}

/** Al irse el ratón (o el foco del teclado), la cápsula espera un poco y vuelve a ser bola. */
function narrowLater(win, st) {
  win.clearTimeout(st.narrowTimer);
  st.narrowTimer = win.setTimeout(() => {
    if (!st.hover && !st.dragging && !st.mini.querySelector(':focus-visible')) narrow(win, st);
  }, MINI_CLOSE_DELAY);
}

/** 'open' (el panel), 'mini' (el minirreproductor) o 'closed' (nada a la vista; la música sigue). */
function show(win, st, view) {
  st.view = view;
  st.panel?.toggleAttribute('open', view === 'open');
  if (view !== 'mini') {
    // Se va recogiéndose y fundiéndose a la vez (zero.css), no de golpe.
    win.clearTimeout(st.widenTimer);
    st.hover = false;
    narrow(win, st);
  }
  st.mini.toggleAttribute('open', view === 'mini');
  st.anchor?.toggleAttribute('on', view !== 'closed');
  // Con el panel a la vista se pinta; si no, como una pestaña de fondo: no se pinta, pero sigue sonando.
  try { if (st.browser) st.browser.docShellIsActive = view === 'open'; } catch { /* sin esa propiedad */ }
  if (view === 'mini') { placeMini(win, st); paintMini(win, st); }
  else paintRing(win, st, false);
  if (view === 'open') layoutPanel(win, st);
  useApp(st);
}

/** Junto a la columna, con el ancho que pide su web (o el que se le dejó) dentro de la ventana. */
function layoutPanel(win, st, chosen = readWidth(st.host)) {
  const dock = win.document.getElementById('zero-dock')?.getBoundingClientRect();
  const left = Math.round((dock?.right ?? 50) + 12);
  // Con el mismo margen a la derecha que abajo.
  const { width, zoom } = fitMusic({ need: st.need, chosen, room: win.innerWidth - left - 26 });
  st.panel.style.left = `${left}px`;
  st.panel.style.width = `${width}px`;
  st.zoom = zoom;
  applyZoom(st);
}

function applyZoom(st) {
  try { if (st.browser && st.zoom && Math.abs(st.browser.fullZoom - st.zoom) > 0.001) st.browser.fullZoom = st.zoom; } catch { /* aún sin web */ }
}

/** El borde derecho del panel: se arrastra para estrecharlo o ensancharlo (y se queda así); doble clic, el
 *  ancho de serie. */
function resizeEdge(win, st) {
  const edge = el(win.document, 'div', { class: 'zero-music-edge', title: st.t('Arrastrar para cambiar el ancho', 'Drag to resize') });
  let drag = null, frame = 0;
  const move = event => {
    if (!drag) return;
    drag.width = Math.max(MUSIC_MIN_WIDTH, Math.round(drag.from + event.clientX - drag.x));
    // Un cambio de ancho por fotograma: la web se recoloca con cada uno.
    frame ||= win.requestAnimationFrame(() => { frame = 0; if (drag) layoutPanel(win, st, drag.width); });
  };
  const drop = event => {
    if (!drag) return;
    const { width } = drag;
    drag = null;
    try { edge.releasePointerCapture(event.pointerId); } catch { /* ya suelto */ }
    st.panel.removeAttribute('resizing');
    if (!width) return; // un clic, sin arrastrar
    // Se guarda el que se ve (dentro de la ventana).
    layoutPanel(win, st, width);
    try { st.host.prefs.setIntPref(prefName(st.host.prefix, WIDTH_PREF), parseInt(st.panel.style.width, 10)); } catch { /* sin ajustes */ }
  };
  edge.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    drag = { x: event.clientX, from: st.panel.getBoundingClientRect().width, width: 0 };
    st.panel.setAttribute('resizing', '');
    try { edge.setPointerCapture(event.pointerId); } catch { /* sin captura */ }
  });
  edge.addEventListener('pointermove', move);
  edge.addEventListener('pointerup', drop);
  edge.addEventListener('lostpointercapture', drop);
  edge.addEventListener('dblclick', () => {
    try { st.host.prefs.clearUserPref(prefName(st.host.prefix, WIDTH_PREF)); } catch { /* sin ajustes */ }
    layoutPanel(win, st);
  });
  return edge;
}

function openServices(win, st) {
  const r = (st.anchor ?? win.document.getElementById('zero-dock') ?? win.document.body).getBoundingClientRect();
  st.services.style.left = `${Math.round(r.right + 14)}px`;
  st.services.style.top = `${Math.round(r.top)}px`;
  st.services.setAttribute('open', '');
}
const closeServices = st => st.services.removeAttribute('open');

export function attach(win, ctx) {
  const doc = win.document, { host } = ctx;
  const dock = doc.getElementById('zero-dock');
  if (!dock) return;
  const t = host.t ?? (es => es);
  const st = { host, t, cleanups: [], view: 'closed', island: ctx.island };
  state.set(win, st);
  const listen = (target, type, fn, options) => { target.addEventListener(type, fn, options); st.cleanups.push(() => target.removeEventListener(type, fn, options)); };

  st.button = el(doc, 'button', { type: 'button', class: 'zero-music', title: t('Música', 'Music'), 'aria-label': t('Música', 'Music') },
    [el(doc, 'span', { class: 'zero-fav', 'aria-hidden': 'true' })]);
  // En su pastilla, aparte de los accesos directos (Risco, 15-10) y justo encima de ellos. En la variante
  // «Sobrio» no se ve: allí la música se abre desde el panel de sonido (zero-audio, «Música → Abrir»).
  st.pill = el(doc, 'div', { id: 'zero-music-pill', class: 'zero-pill', role: 'group', 'aria-label': t('Música', 'Music') }, [st.button]);
  const shortcutsPill = doc.getElementById('zero-shortcuts');
  if (shortcutsPill?.parentNode === dock) shortcutsPill.before(st.pill); else dock.append(st.pill);
  st.anchor = st.button;
  st.services = el(doc, 'div', { id: 'zero-music-services', role: 'menu', 'aria-label': t('Servicio de música', 'Music service') },
    SERVICES.map(service => el(doc, 'button', { type: 'button', role: 'menuitem', 'data-service': service.id }, [service.name])));
  // El minirreproductor: la bola (la portada con su aro) y, dentro de la misma fila, lo que destapa la cápsula.
  st.miniArt = el(doc, 'img', { class: 'zero-mini-art', alt: '', hidden: 'true', draggable: 'false' });
  st.miniTitle = el(doc, 'span', { class: 'zero-mini-title' });
  st.miniArtist = el(doc, 'span', { class: 'zero-mini-artist' });
  st.miniText = el(doc, 'span', { class: 'zero-mini-text' }, [st.miniTitle, st.miniArtist]);
  const ring = doc.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({ class: 'zero-mini-ring', viewBox: '0 0 48 48', 'aria-hidden': 'true' })) ring.setAttribute(k, v);
  const circle = cls => {
    const node = doc.createElementNS(SVG, 'circle');
    for (const [k, v] of Object.entries({ class: cls, cx: '24', cy: '24', r: '21.5', pathLength: '100' })) node.setAttribute(k, v);
    return node;
  };
  st.arc = circle('zero-mini-arc');
  ring.append(circle('zero-mini-track'), st.arc);
  st.disc = el(doc, 'span', { class: 'zero-mini-disc' }, [st.miniArt, ring]);
  const control = (cls, label) => el(doc, 'button', { type: 'button', class: cls, 'aria-label': label, title: label });
  st.miniPlay = control('zero-mini-play', t('Reproducir', 'Play'));
  st.mini = el(doc, 'div', { id: 'zero-mini', role: 'group', 'aria-label': t('Lo que suena', 'Now playing'), side: 'right' }, [
    el(doc, 'div', { class: 'zero-mini-row' }, [
      el(doc, 'div', { class: 'zero-mini-grip' }, [st.disc, st.miniText]),
      control('zero-mini-prev', t('Anterior', 'Previous')), st.miniPlay, control('zero-mini-next', t('Siguiente', 'Next')),
      el(doc, 'span', { class: 'zero-mini-sep', 'aria-hidden': 'true' }),
      control('zero-mini-open', t('Abrir el reproductor', 'Open the player')), control('zero-mini-close', t('Cerrar', 'Close')),
    ]),
  ]);
  st.side = 'right';
  st.at = { x: 0, y: 0 };
  doc.body.append(st.services, st.mini);
  st.cleanups.push(() => {
    st.stopApp?.();
    st.stopApp = null;
    win.clearInterval(st.hooking);
    for (const timer of [st.ringTimer, st.widenTimer, st.narrowTimer]) win.clearTimeout(timer);
    if (st.controller && st.pintar) for (const name of EVENTS) { try { st.controller.removeEventListener(name, st.pintar); } catch { /* ya no está */ } }
    st.controller = null;
    st.anchor?.removeAttribute('on'); st.pill.remove(); st.services.remove(); st.mini.remove(); st.panel?.remove();
  });

  st.cleanups.push(alEstado((browser, como) => appStatus(win, st, browser, como)));
  st.button.addEventListener('click', () => openMusic(win, st.button));
  st.services.addEventListener('click', event => {
    const button = event.target.closest('[data-service]');
    if (!button) return;
    closeServices(st);
    try {
      host.prefs.setStringPref(prefName(host.prefix, SERVICE_PREF), button.dataset.service);
      // Otro servicio, con el ancho que pida su web.
      host.prefs.clearUserPref(prefName(host.prefix, WIDTH_PREF));
    } catch { /* sin ajustes */ }
    ensurePanel(win, st, serviceOf(button.dataset.service));
    show(win, st, 'open');
  });
  listen(win, 'mousedown', event => { if (st.services.hasAttribute('open') && !st.services.contains(event.target) && !st.anchor?.contains(event.target)) closeServices(st); }, true);
  listen(win, 'keydown', event => { if (event.key === 'Escape') closeServices(st); }, true);

  const act = name => () => drive(st, name);
  st.miniPlay.addEventListener('click', act('play'));
  st.mini.querySelector('.zero-mini-next').addEventListener('click', act('next'));
  st.mini.querySelector('.zero-mini-prev').addEventListener('click', act('prev'));
  st.mini.querySelector('.zero-mini-open').addEventListener('click', () => show(win, st, 'open'));
  st.mini.querySelector('.zero-mini-close').addEventListener('click', () => show(win, st, 'closed'));

  // Con el ratón encima (o el teclado dentro), la cápsula; al irse, con un respiro, la bola.
  st.mini.addEventListener('mouseenter', () => {
    st.hover = true;
    win.clearTimeout(st.narrowTimer);
    win.clearTimeout(st.widenTimer);
    st.widenTimer = win.setTimeout(() => widen(win, st), MINI_OPEN_DELAY);
  });
  st.mini.addEventListener('mouseleave', () => {
    st.hover = false;
    win.clearTimeout(st.widenTimer);
    if (!st.dragging) narrowLater(win, st);
  });
  st.mini.addEventListener('focusin', event => { if (event.target.matches(':focus-visible')) { win.clearTimeout(st.narrowTimer); widen(win, st); } });
  st.mini.addEventListener('focusout', event => { if (!st.mini.contains(event.relatedTarget) && !st.hover) narrowLater(win, st); });

  // Se arrastra desde la bola, o desde la portada y el título de la cápsula, y se queda donde se suelta. Mientras se
  // lleva es una bola (la cápsula se recoge: así llega a cualquier borde); al soltarla, si el ratón sigue encima, vuelve
  // a crecer hacia el lado donde ahora hay sitio.
  let drag = null;
  const follow = () => {
    if (!drag?.moved) return;
    // Agarrada por el título: la bola llega con calma debajo del puntero mientras la cápsula se recoge.
    const k = drag.glide ? Math.min(1, (win.performance.now() - drag.t0) / drag.glideMs) : 1;
    const ease = drag.glide ? 1 - (1 - k) ** 3 : 0;
    const dx = drag.dx + (MINI_BALL / 2 - drag.dx) * ease, dy = drag.dy + (MINI_BALL / 2 - drag.dy) * ease;
    st.at = clampBall({ x: drag.px - dx, y: drag.py - dy }, { width: win.innerWidth, height: win.innerHeight });
    anchorMini(win, st);
    if (drag.glide && k < 1) drag.frame = win.requestAnimationFrame(follow);
  };
  const move = event => {
    if (!drag) return;
    drag.px = event.clientX; drag.py = event.clientY;
    if (!drag.moved) {
      // Un clic no es arrastrar: hacen falta unos píxeles.
      if (Math.hypot(drag.px - drag.x0, drag.py - drag.y0) < 4) return;
      drag.moved = true;
      drag.t0 = win.performance.now();
      st.dragging = true;
      st.mini.setAttribute('dragging', '');
      win.clearTimeout(st.widenTimer);
      narrow(win, st);
    }
    win.cancelAnimationFrame(drag.frame);
    follow();
  };
  const drop = () => {
    if (!drag) return;
    const done = drag;
    drag = null;
    win.cancelAnimationFrame(done.frame);
    win.removeEventListener('pointermove', move, true); win.removeEventListener('pointerup', drop, true); win.removeEventListener('pointercancel', drop, true);
    if (!done.moved) {
      // Un clic en la bola (con el dedo o el lápiz no hay «pasar por encima»): la cápsula.
      widen(win, st);
      return;
    }
    st.dragging = false;
    st.mini.removeAttribute('dragging');
    try { host.prefs.setStringPref(prefName(host.prefix, MINI_PREF), JSON.stringify(st.at)); } catch { /* sin ajustes */ }
    if (st.hover) st.widenTimer = win.setTimeout(() => widen(win, st), MINI_OPEN_DELAY);
    else narrowLater(win, st);
  };
  st.mini.querySelector('.zero-mini-grip').addEventListener('pointerdown', event => {
    if (event.button !== 0 || st.view !== 'mini') return;
    // Sin que la portada se arrastre como imagen ni se seleccione el título.
    event.preventDefault();
    const disc = st.disc.getBoundingClientRect();
    const dx = event.clientX - disc.left, dy = event.clientY - disc.top;
    const onBall = dx >= 0 && dx <= MINI_BALL && dy >= 0 && dy <= MINI_BALL;
    drag = { x0: event.clientX, y0: event.clientY, px: event.clientX, py: event.clientY, dx, dy, moved: false,
             glide: !onBall, glideMs: animates(win) ? Math.max(1, cssMs(win, '--zero-t-morph') * .6) : 1, frame: 0 };
    win.addEventListener('pointermove', move, true); win.addEventListener('pointerup', drop, true); win.addEventListener('pointercancel', drop, true);
  });
  st.cleanups.push(() => {
    if (drag) win.cancelAnimationFrame(drag.frame);
    win.removeEventListener('pointermove', move, true); win.removeEventListener('pointerup', drop, true); win.removeEventListener('pointercancel', drop, true);
  });
  listen(win, 'resize', () => { if (st.view === 'mini') placeMini(win, st); if (st.view === 'open') layoutPanel(win, st); });
}

export function detach(win) {
  const st = state.get(win);
  if (!st) return;
  state.delete(win);
  for (const undo of st.cleanups.reverse()) { try { undo(); } catch { /* ya no estaba */ } }
}
