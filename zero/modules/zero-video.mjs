/* Kitsune Zero · series y películas en Windows (Netflix, Prime Video, Disney+, Max), la parte pura (sin Gecko).
 *
 * Risco (07-12): «haz algo para que se pueda ver Netflix, Prime Video, Disney Plus y etc.».
 *
 * Por qué no van: en Windows, estas webs solo dan licencias de Widevine a navegadores con la firma de Google (VMP), y Kitsune
 * no la tiene (ni se puede poner la de otro: sería hacerse pasar por él). Es lo mismo que le pasaba a Spotify. Pero Windows
 * trae su propia DRM, PlayReady (la de Edge), y Gecko sabe usarla: medido el 07-12 en el ordenador de Risco, con el servidor de
 * pruebas de Microsoft, la licencia entra y el vídeo se ve, también con la de hardware (SL3000, la del HD y el 4K).
 *
 * Gecko solo da PlayReady a las webs de una lista de Mozilla (media.eme.mfcdm.origin-filter.enabled = 4; en esa lista solo
 * están Netflix y Canal+). Con 2, a todas menos las que Mozilla veta (Hulu, ORF: van mal). Y a estas webs no se les ofrece el
 * Widevine que iban a rechazar: así sus reproductores eligen PlayReady.
 */

/** Las webs de series y películas (y sus marcos) a las que no se ofrece Widevine. Patrones de JSWindowActor. */
export const SERVICIOS = Object.freeze([
  Object.freeze({ id: 'netflix', nombre: 'Netflix', webs: Object.freeze(['https://*.netflix.com/*']) }),
  Object.freeze({
    id: 'prime', nombre: 'Prime Video', webs: Object.freeze(['https://*.primevideo.com/*', ...['es', 'com', 'co.uk', 'de', 'fr', 'it'].map(tld => `https://*.amazon.${tld}/*`)]),
  }),
  Object.freeze({ id: 'disney', nombre: 'Disney+', webs: Object.freeze(['https://*.disneyplus.com/*']) }),
  Object.freeze({ id: 'max', nombre: 'Max', webs: Object.freeze(['https://*.max.com/*', 'https://*.hbomax.com/*']) }),
]);

export const ORIGENES = Object.freeze(SERVICIOS.flatMap(s => s.webs));

/** El valor del filtro de Gecko con el que PlayReady llega a todas las webs menos las que veta Mozilla. */
export const FILTRO_ABIERTO = 2;

/** ¿Hace falta? Solo en Windows y mientras el motor no lleve su firma de Widevine (kitsune.exe.sig). */
export const haceFalta = ({ os, firmado }) => os === 'WINNT' && !firmado;

/** ¿Es de Widevine ese sistema de claves? */
export const esWidevine = sistema => /^com\.widevine\./.test(String(sistema ?? ''));

/** ¿Es de una de esas webs esta dirección? (Lo mismo que los patrones, para las pruebas y para decirlo en la interfaz.) */
export function servicioDe(url) {
  let host = '';
  try { const u = new URL(String(url)); if (u.protocol !== 'https:') return null; host = u.hostname; } catch { return null; }
  for (const s of SERVICIOS) {
    for (const web of s.webs) {
      const dominio = /^https:\/\/\*\.([^/]+)\/\*$/.exec(web)?.[1];
      if (dominio && (host === dominio || host.endsWith(`.${dominio}`))) return s.id;
    }
  }
  return null;
}
