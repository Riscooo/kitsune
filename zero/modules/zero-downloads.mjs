/* Kitsune Zero · las descargas, lo puro: en qué está cada una, qué se dice de ella, qué tipo de archivo es, cuánto
 * lleva la tanda y cuándo se ve el botón. Sin Gecko: lo usa zero-downloads.sys.mjs y se prueba con Node
 * (tests/zero_downloads.test.mjs).
 *
 * Una descarga, aquí, es una foto plana de la de Gecko: { state, name, current, total, speed, host, exists, seen,
 * batch }. Los estados:
 * - downloading: bajando.
 * - paused: parada con lo ya bajado guardado (se puede seguir).
 * - done: terminada.
 * - failed: no se pudo (se puede reintentar).
 * - blocked: Gecko la ha parado por seguridad (no se reintenta desde aquí).
 * - canceled: la ha cancelado la persona.
 */

/** Visto todo y sin nada pendiente: lo que tarda el botón en irse (no se va mientras se usa). */
export const LINGER_MS = 6000;
/** Con la web ampliada (la isla escondida arriba): lo que se queda el botón solo, al acabar, antes de esconderse
 *  con la isla. Lo terminado sigue «sin ver» y vuelve a salir cuando sale la isla. */
export const MOMENT_MS = 3600;

const FINISHED = new Set(['done', 'failed', 'blocked']);

/** El estado de una descarga de Gecko (o de algo con sus mismos campos). */
export function stateOf(download) {
  if (download.succeeded) return 'done';
  const error = download.error;
  if (error) {
    const blocked = error.becauseBlocked || error.becauseBlockedByParentalControls || error.becauseBlockedByReputationCheck
      || error.becauseBlockedByContentAnalysis || download.hasBlockedData;
    return blocked ? 'blocked' : 'failed';
  }
  if (download.canceled || download.stopped) return download.hasPartialData ? 'paused' : 'canceled';
  return 'downloading';
}

/** ¿Ha terminado y pide que se mire? (terminada, fallida o bloqueada; una cancelada no: la paró la persona). */
export const isNews = item => FINISHED.has(item.state);

const decimal = (value, lang) => {
  const text = value.toFixed(value < 10 ? 1 : 0);
  return lang === 'en' ? text : text.replace('.', ',');
};
const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];
const unitOf = bytes => {
  let unit = 0;
  while (unit < UNITS.length - 1 && bytes >= 1024 ** (unit + 1)) unit++;
  return unit;
};
const scaled = (bytes, unit, lang) => (unit <= 1 ? String(Math.round(bytes / 1024 ** unit)) : decimal(bytes / 1024 ** unit, lang).replace(/[.,]0$/, ''));

/** «820 KB», «3,2 MB», «80 MB», «1,4 GB» (en inglés, con punto). */
export function formatBytes(bytes, lang = 'es') {
  const value = Math.max(0, Number(bytes) || 0);
  const unit = unitOf(value);
  return `${scaled(value, unit, lang)} ${UNITS[unit]}`;
}

/** Lo que lleva de lo que pesa: «12,3 de 80 MB» (o «820 KB de 80 MB» si no es la misma unidad). */
export function amountText(current, total, lang = 'es') {
  const of = lang === 'en' ? 'of' : 'de';
  const a = unitOf(current), b = unitOf(total);
  if (a === b) return `${scaled(current, a, lang)} ${of} ${formatBytes(total, lang)}`;
  return `${formatBytes(current, lang)} ${of} ${formatBytes(total, lang)}`;
}

/** Lo que queda, en corto: «quedan 40 s», «queda 1 min», «quedan 12 min», «quedan 2 h 5 min». */
export function leftText(seconds, lang = 'es') {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  let amount;
  if (seconds < 60) amount = `${Math.max(5, Math.ceil(seconds / 5) * 5)} s`;
  else if (seconds < 3600) amount = `${Math.ceil(seconds / 60)} min`;
  else {
    const hours = Math.floor(seconds / 3600), minutes = Math.round((seconds % 3600) / 60);
    amount = minutes ? `${hours} h ${minutes} min` : `${hours} h`;
  }
  if (lang === 'en') return `${amount} left`;
  return `${/^1 (min|h)$/.test(amount) ? 'queda' : 'quedan'} ${amount}`;
}

/** Lo que se dice bajo el nombre. `item`: { state, current, total, speed, host, exists }. */
export function detailOf(item, lang = 'es') {
  const en = lang === 'en';
  const { state, current = 0, total = 0, speed = 0, host = '' } = item;
  if (state === 'downloading') {
    if (!(total > 0)) return current > 0 ? formatBytes(current, lang) : (en ? 'Starting' : 'Empezando');
    const amount = amountText(current, total, lang);
    const left = speed > 0 ? leftText((total - current) / speed, lang) : '';
    return left ? `${amount} · ${left}` : amount;
  }
  if (state === 'paused') return `${en ? 'Paused' : 'En pausa'}${total > 0 ? ` · ${amountText(current, total, lang)}` : ''}`;
  if (state === 'done') {
    if (item.exists === false) return en ? 'No longer in its folder' : 'Ya no está en su carpeta';
    const size = total > 0 ? total : current;
    const parts = [size > 0 ? formatBytes(size, lang) : (en ? 'Downloaded' : 'Descargado'), host].filter(Boolean);
    return parts.join(' · ');
  }
  if (state === 'blocked') return en ? 'Blocked, it may be unsafe' : 'Bloqueada, puede no ser segura';
  if (state === 'failed') return en ? 'Could not be downloaded' : 'No se ha podido descargar';
  return en ? 'Canceled' : 'Cancelada';
}

/** Lo que lleva una descarga, de 0 a 1; null si no se sabe cuánto pesa (la rueda gira sin fin). */
export function progressOf(item) {
  if (item.state === 'done') return 1;
  if (!(item.total > 0)) return item.state === 'downloading' ? null : 0;
  return Math.min(1, Math.max(0, item.current / item.total));
}

/** Lo que lleva la tanda (lo que se ha empezado a bajar seguido, sin quedarse en nada): por bytes, para que una
 *  descarga que acaba no haga retroceder la rueda. Las fallidas, bloqueadas y canceladas no cuentan. null si
 *  alguna de las que bajan no dice cuánto pesa. */
export function batchProgress(items) {
  const batch = items.filter(item => item.batch && (item.state === 'downloading' || item.state === 'paused' || item.state === 'done'));
  if (!batch.length) return null;
  let current = 0, total = 0;
  for (const item of batch) {
    if (item.state === 'done') {
      const size = Math.max(item.total || 0, item.current || 0, 1);
      current += size; total += size;
    } else if (item.total > 0) {
      current += Math.min(item.current || 0, item.total); total += item.total;
    } else if (item.state === 'downloading') {
      return null;
    }
  }
  return total > 0 ? Math.min(1, current / total) : null;
}

/** Quién está en la tanda cuando empieza a bajar `key`: si otra de la tanda sigue bajando, se suma a ella; si
 *  no, la tanda empieza de nuevo con ella sola. Devuelve las claves. */
export function joinBatch(items, key) {
  const running = items.filter(item => item.batch && item.key !== key && (item.state === 'downloading' || item.state === 'paused'));
  return running.length ? [...items.filter(item => item.batch && item.key !== key).map(item => item.key), key] : [key];
}

/** El botón: si se ve, en qué fase está y la rueda.
 *  - open: el desplegable está abierto.
 *  - lingering: visto todo hace poco (aún no le toca irse).
 *  - floating: la web está ampliada y la isla, escondida: el botón va solo arriba.
 *  - moment: acaba de terminar algo (con la web ampliada, se queda un momento a decirlo).
 *  Fases: active (bajando), done (algo terminado sin ver), failed (algo falló sin ver), paused (algo en pausa sin
 *  ver: una en pausa no está bajando, así que, como lo terminado, cuenta hasta que se ve), idle. */
export function buttonOf(items, { open = false, lingering = false, floating = false, moment = false } = {}) {
  const active = items.filter(item => item.state === 'downloading');
  const news = items.filter(item => isNews(item) && !item.seen);
  const paused = items.some(item => item.state === 'paused' && !item.seen);
  const phase = active.length ? 'active'
    : news.some(item => item.state !== 'done') ? 'failed'
    : news.length ? 'done'
    : paused ? 'paused'
    : 'idle';
  const progress = phase === 'done' ? 1 : phase === 'failed' ? null : batchProgress(items);
  let visible;
  if (open) visible = true;
  else if (floating) visible = phase === 'active' || ((phase === 'done' || phase === 'failed') && moment);
  else visible = phase !== 'idle' || lingering;
  return { visible, phase, progress, active: active.length, news: news.length };
}

/** El tipo de archivo, por su extensión: para su icono y su color. */
const KINDS = {
  pdf: ['pdf'],
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'bmp', 'ico', 'heic', 'heif', 'tif', 'tiff', 'psd'],
  video: ['mp4', 'mkv', 'webm', 'mov', 'avi', 'm4v', 'wmv', 'flv', 'mpg', 'mpeg'],
  audio: ['mp3', 'wav', 'flac', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'wma', 'mid', 'midi'],
  archive: ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst', 'iso', 'dmg', 'cab'],
  doc: ['doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'pages', 'epub', 'tex'],
  sheet: ['xls', 'xlsx', 'ods', 'csv', 'tsv', 'numbers'],
  slides: ['ppt', 'pptx', 'odp', 'key'],
  app: ['exe', 'msi', 'msix', 'msixbundle', 'appx', 'apk', 'deb', 'rpm', 'appimage', 'pkg', 'bat', 'cmd', 'ps1', 'sh', 'flatpakref', 'xpi'],
  code: ['js', 'mjs', 'ts', 'json', 'html', 'htm', 'css', 'py', 'xml', 'yml', 'yaml', 'c', 'h', 'cpp', 'rs', 'go', 'java', 'kt', 'rb', 'php', 'sql', 'ipynb'],
};
const BY_EXTENSION = new Map(Object.entries(KINDS).flatMap(([kind, list]) => list.map(extension => [extension, kind])));

export function kindOf(name) {
  const match = /\.([a-z0-9]{1,12})$/i.exec(String(name ?? '').trim());
  return (match && BY_EXTENSION.get(match[1].toLowerCase())) || 'file';
}
