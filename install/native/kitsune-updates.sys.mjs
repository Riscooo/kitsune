/* Aviso de versión nueva de Kitsune (Windows, macOS y el paquete de Linux).
 *
 * Al poco de abrirse y cada cuarto de hora mientras está abierto (Risco, 22-10: «tiene que aparecer al toque, no en x
 * tiempo») se mira la lista de descargas de la web de Kitsune (sin cookies ni identificadores) y, si hay una versión
 * más nueva para este sistema, se dice en una barra. Si una mirada no llega a la web, otra al minuto; y se mira también
 * al despertar el ordenador y al volver la red (Risco, 24-11: el portátil despertó sin wifi y tardó 15 minutos en mirar).
 * kitsune-updater.sys.mjs la descarga, la comprueba y la deja lista para instalarse al cerrar
 * («Reiniciar ahora»): en Linux y Windows de serie y en macOS con kitsune.update.auto (hasta
 * probarlo allí). Si no, o si falla, la barra lleva a la descarga. Se apaga con kitsune.update.check = false. Solo actúa si el motor trae
 * kitsune.release (lo ponen los paquetes que se descargan); en el Linux de Risco el motor se
 * compila y actualiza solo, sin kitsune.release, y aquí no hace nada.
 */
// Textos en el idioma de Kitsune (kitsune-i18n.sys.mjs); sin Gecko (pruebas de Node), en castellano.
const t = (spanish, english) => {
  try { return ChromeUtils.importESModule('chrome://browser/content/kitsune-i18n.sys.mjs').t(spanish, english); } catch { return spanish; }
};
const DOWNLOADS = 'https://kitsune-navegador.vercel.app/downloads.json';
const PAGE = 'https://kitsune-navegador.vercel.app/#descargar';
/** La primera mirada, al poco de abrirse; luego, cada cuarto de hora. */
export const FIRST_CHECK_MS = 10 * 1000;
export const CHECK_EVERY_MS = 15 * 60 * 1000;
/** Si la primera mirada no llega a la web (recién abierto, la wifi aún entrando), otra al minuto, no al cuarto de hora. */
export const RETRY_MS = 60 * 1000;
/** Al despertar el ordenador o volver la red, se mira al poco: la wifi tarda unos segundos en dejar pasar nada. */
export const AFTER_WAKE_MS = 5 * 1000;
export const AFTER_NETWORK_MS = 3 * 1000;
/** Mientras otro Kitsune instala la versión nueva (Windows), se mira cada poco si ya acabó. */
export const INSTALLING_POLL_MS = 15 * 1000;
/** Los avisos del sistema que hacen mirar. */
export const WAKE_TOPICS = Object.freeze(['wake_notification', 'network:offline-status-changed', 'network:link-status-changed']);
/** ¿Hace mirar este aviso del sistema, y al cabo de cuánto? null si no. */
export function delayAfter(topic, data) {
  if (topic === 'wake_notification') return AFTER_WAKE_MS;
  if (topic === 'network:offline-status-changed') return data === 'online' ? AFTER_NETWORK_MS : null;
  if (topic === 'network:link-status-changed') return data === 'up' || data === 'changed' ? AFTER_NETWORK_MS : null;
  return null;
}
/** Entre dos miradas, al menos este rato: con varias ventanas o un reinicio seguido se pregunta una vez. */
const MIN_GAP_MS = 5 * 60 * 1000;

/** ¿Toca preguntar a la web? Sí si pasó el rato mínimo desde la última vez, o si el reloj fue hacia atrás. */
export const shouldAsk = (now, last) => now < last || now - last >= MIN_GAP_MS;
const RELEASE = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})(?:-beta\.(\d{1,4}))?$/;

/** Orden de versiones: 0.7.0-beta.2 < 0.7.0-beta.3 < 0.7.0 < 0.8.0-beta.1. null si no se entiende. */
export function compareReleases(a, b) {
  const left = RELEASE.exec(a ?? ''), right = RELEASE.exec(b ?? '');
  if (!left || !right) return null;
  for (let index = 1; index <= 3; index++) {
    const difference = Number(left[index]) - Number(right[index]);
    if (difference) return Math.sign(difference);
  }
  // Una versión final va después de todas sus betas.
  const beta = value => value === undefined ? Infinity : Number(value);
  return Math.sign(beta(left[4]) - beta(right[4])) || 0;
}

/** La parte de downloads.json de un producto: la de Kitsune es la lista misma; la de Kitsune Zero, su clave «zero». */
export function productDownloads(downloads, product) {
  if (!downloads || typeof downloads !== 'object') return null;
  if (product !== 'zero') return downloads;
  return downloads.zero && typeof downloads.zero === 'object' ? downloads.zero : null;
}
const product = () => { try { return Services.prefs.getStringPref('kitsune.product', 'kitsune') === 'zero' ? 'zero' : 'kitsune'; } catch { return 'kitsune'; } };
const productName = () => product() === 'zero' ? 'Kitsune Zero' : 'Kitsune';

/** La versión publicada para este sistema en downloads.json, si es más nueva que la instalada. */
export function newerRelease(downloads, platform, installed) {
  const entry = downloads && typeof downloads === 'object' ? downloads[platform] : null;
  if (!entry || typeof entry !== 'object' || typeof entry.release !== 'string') return null;
  const order = compareReleases(entry.release, installed);
  return order === 1 ? { release: entry.release } : null;
}

/** «0.7.0-beta.3» → «0.7 beta 3»; «0.8.0» → «0.8». */
export function releaseLabel(release) {
  const match = RELEASE.exec(release ?? '');
  if (!match) return release;
  const version = match[3] === '0' ? `${match[1]}.${match[2]}` : `${match[1]}.${match[2]}.${match[3]}`;
  return match[4] ? `${version} beta ${match[4]}` : version;
}

let pending = null, started = false, asking = null, timer = null;
const timers = () => ChromeUtils.importESModule('resource://gre/modules/Timer.sys.mjs');
/** La próxima mirada, dentro de `ms` (sustituye a la que hubiera pendiente). Si no llega a la web, otra al minuto. */
function lookIn(ms) {
  const { setTimeout, clearTimeout } = timers();
  clearTimeout(timer);
  timer = setTimeout(() => { timer = null; void KitsuneUpdates.check().catch(() => lookIn(RETRY_MS)); }, ms);
}
// Despertar el ordenador y volver la red (un objeto fijo: el servicio de avisos lo guarda).
const systemObserver = { observe(_subject, topic, data) { const ms = delayAfter(topic, data); if (ms !== null) lookIn(ms); } };
// El actualizador de Linux, junto a este archivo (en el motor, chrome://browser/content/; en las
// pruebas, donde se cargue); con un motor que no lo trae, o en las pruebas de Node, null.
const updater = () => {
  try { return ChromeUtils.importESModule(new URL('kitsune-updater.sys.mjs', import.meta.url).href).KitsuneUpdater; } catch { return null; }
};
/** El sistema en downloads.json: windows, macos o linux. */
/** El sistema en downloads.json: windows, macos (Apple Silicon), macos-intel o linux. */
export const platformFor = (os, abi = '') => os === 'Darwin' && /^x86_64/.test(abi) ? 'macos-intel'
  : ({ WINNT: 'windows', Darwin: 'macos', Linux: 'linux' })[os] ?? null;
const platformKey = () => platformFor(Services.appinfo.OS, Services.appinfo.XPCOMABI);

/** Qué barra toca: una por versión y estado (si cambia, la de antes se quita). */
const noticeKey = info => `${info.release}:${info.installed ? 'instalada' : info.ready ? (info.admin ? 'admin' : 'lista') : 'descargar'}`;

export async function showUpdateNotice(win, info) {
  const box = win.gNotificationBox;
  if (!box || info.installing) return;
  const before = box.getNotificationWithValue('kitsune-update');
  if (before?.getAttribute('kitsune-clave') === noticeKey(info)) return;
  if (before) box.removeNotification(before);
  const notice = await appendNotice(box, info, win);
  notice?.setAttribute?.('kitsune-clave', noticeKey(info));
}

async function appendNotice(box, info, win) {
  if (info.installed) {
    // Windows: otro Kitsune ya la ha instalado y esta ventana sigue siendo la de antes.
    return box.appendNotification('kitsune-update', {
      label: t(`${productName()} ${releaseLabel(info.release)} ya está instalado: reinicia para usarlo.`,
               `${productName()} ${releaseLabel(info.release)} is already installed: restart to use it.`),
      priority: box.PRIORITY_INFO_MEDIUM,
    }, [{
      label: t('Reiniciar', 'Restart'),
      accessKey: 'R',
      callback: () => { void updater()?.restart(win); },
    }]);
  }
  if (info.ready && info.admin) {
    // Windows, Kitsune en C:\Program Files: instalar pide permiso de administrador, y se pide aquí, delante.
    return box.appendNotification('kitsune-update', {
      label: t(`${productName()} ${releaseLabel(info.release)} está listo. Para instalarlo, Windows te pedirá permiso de administrador.`,
               `${productName()} ${releaseLabel(info.release)} is ready. To install it, Windows will ask for administrator permission.`),
      priority: box.PRIORITY_INFO_MEDIUM,
    }, [{
      label: t('Instalar y reiniciar', 'Install and restart'),
      accessKey: 'I',
      // true: el aviso sigue ahí si se dice que no a Windows.
      callback: () => { void updater()?.restart(win); return true; },
    }]);
  }
  if (info.ready) {
    return box.appendNotification('kitsune-update', {
      label: t(`${productName()} ${releaseLabel(info.release)} está listo: se instala al cerrar ${productName()}.`,
               `${productName()} ${releaseLabel(info.release)} is ready: it installs when you close ${productName()}.`),
      priority: box.PRIORITY_INFO_MEDIUM,
    }, [{
      label: t('Reiniciar ahora', 'Restart now'),
      accessKey: 'R',
      callback: () => { void updater()?.restart(win); },
    }]);
  }
  return box.appendNotification('kitsune-update', {
    label: t(`Hay una versión nueva de ${productName()}: ${releaseLabel(info.release)}.`, `There is a new version of ${productName()}: ${releaseLabel(info.release)}.`),
    priority: box.PRIORITY_INFO_MEDIUM,
  }, [{
    label: t('Descargar', 'Download'),
    accessKey: 'D',
    callback: () => { win.openTrustedLinkIn(PAGE, 'tab'); },
  }]);
}

export const KitsuneUpdates = {
  /** Una vez por sesión: programa la comprobación diaria. */
  start() {
    if (started) return;
    started = true;
    const installed = Services.prefs.getStringPref('kitsune.release', '');
    if (!installed || !Services.prefs.getBoolPref('kitsune.update.check', true) || !platformKey()) return;
    // Si una mirada no llega a la web, otra al minuto, también las de cada cuarto de hora (sin eso, la siguiente era a
    // los 15 min: 12-11, en el insti; y 24-11, al despertar el portátil sin wifi).
    lookIn(FIRST_CHECK_MS);
    timers().setInterval(() => lookIn(0), CHECK_EVERY_MS);
    for (const topic of WAKE_TOPICS) Services.obs.addObserver(systemObserver, topic);
    // Una versión que se preparó en otra sesión y no llegó a instalarse (Kitsune no se cerró bien).
    void this.resume().catch(() => {});
  },
  async resume() {
    const installed = Services.prefs.getStringPref('kitsune.release', '');
    if (!installed || !await updater()?.available()) return null;
    const found = await updater().resume(installed, compareReleases);
    if (!found) return null;
    // Windows: otro Kitsune la está instalando ahora mismo y este se ha abierto con los archivos de antes. Se aparta (se
    // cierra y lo vuelve a abrir el instalador, ya nuevo), una vez y si aún no ha acabado.
    if (found.state === 'installing' && await updater().stepAside(found)) return found.release;
    if (!pending) {
      const state = found.state === 'installing' ? await updater().state(found.release) : found.state;
      pending = state === 'ready' ? { release: found.release, ready: true, admin: await updater().needsAdmin() }
        : state === 'installed' ? { release: found.release, installed: true }
        : { release: found.release, installing: true };
      if (pending.installing) lookIn(INSTALLING_POLL_MS);
      await this.notify();
    }
    return found.release;
  },
  async notify() {
    if (pending) for (const win of Services.wm.getEnumerator('navigator:browser')) await showUpdateNotice(win, pending);
  },
  /** Mira la web (como mucho cada pocos minutos) y avisa en las ventanas abiertas. Si ya está mirando, la misma mirada. */
  check(now = Date.now()) {
    return asking ??= this.ask(now).finally(() => { asking = null; });
  },
  async ask(now) {
    const installed = Services.prefs.getStringPref('kitsune.release', '');
    // Solo los tests cambian la dirección (y solo a 127.0.0.1) y, con ella, el sistema.
    const override = Services.prefs.getStringPref('kitsune.update.testUrl', '');
    const testing = /^http:\/\/127\.0\.0\.1:\d{2,5}\/[\w./-]*$/.test(override);
    const platform = platformKey() ?? (testing ? Services.prefs.getStringPref('kitsune.update.testPlatform', '') || null : null);
    if (!installed || !platform || !Services.prefs.getBoolPref('kitsune.update.check', true)) return null;
    // Windows: otro Kitsune la está instalando. En cuanto acabe, «Reiniciar» (y no «Descargar»).
    if (pending?.installing) {
      const state = await updater()?.state(pending.release);
      if (state === 'installing' || state === 'waiting') { lookIn(INSTALLING_POLL_MS); return pending; }
      pending = state === 'installed' ? { release: pending.release, installed: true } : null;
      if (pending) { await this.notify(); return pending; }
    }
    const last = Number(Services.prefs.getStringPref('kitsune.update.lastCheck', '0'));
    if (!shouldAsk(now, last)) return pending;
    const url = testing ? override : DOWNLOADS;
    // AbortSignal.timeout necesita una ventana; aquí, un temporizador normal.
    const { setTimeout, clearTimeout } = ChromeUtils.importESModule('resource://gre/modules/Timer.sys.mjs');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let downloads;
    try {
      const response = await fetch(url, { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: controller.signal });
      // Solo cuenta como mirada si la web contestó: sin red, la del minuto siguiente no se la salta (shouldAsk).
      Services.prefs.setStringPref('kitsune.update.lastCheck', String(now));
      if (!response.ok) return null;
      downloads = await response.json();
    } finally { clearTimeout(timer); }
    const list = productDownloads(downloads, product());
    const found = newerRelease(list, platform, installed);
    // La misma versión que ya se avisó (y se preparó, si se pudo): ni se vuelve a bajar ni se avisa otra vez.
    if (found && pending?.release === found.release) return pending;
    const state = found ? await updater()?.state(found.release) : null;
    if (state === 'installed' || state === 'installing' || state === 'waiting') {
      pending = state === 'installed' ? { ...found, installed: true } : { ...found, installing: true };
      if (pending.installing) lookIn(INSTALLING_POLL_MS);
      await this.notify();
      return pending;
    }
    pending = found;
    if (pending && await updater()?.available()) {
      try {
        await updater().stage({ release: pending.release, entry: list[platform], ...(testing ? { origin: new URL(override).origin } : {}) });
        pending = { ...pending, ready: true, admin: await updater().needsAdmin() };
      } catch (error) {
        console.warn('Kitsune: no se ha podido preparar la versión nueva', error);
      }
    }
    await this.notify();
    return pending;
  },
  /** Cada ventana nueva: si ya se sabe que hay una versión nueva, también lo dice. */
  decorate(win) {
    if (pending) void showUpdateNotice(win, pending).catch(() => {});
  },
};
