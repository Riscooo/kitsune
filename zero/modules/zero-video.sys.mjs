/* Kitsune Zero · series y películas en Windows: Netflix, Prime Video, Disney+ y Max con la DRM de Windows (PlayReady). El
 * porqué, en zero-video.mjs.
 *
 * - Gecko trae PlayReady en Windows, pero solo lo da a las webs de una lista de Mozilla
 *   (media.eme.mfcdm.origin-filter.enabled): aquí se abre a todas menos las que veta Mozilla, en la rama de serie (lo que
 *   ponga la persona, manda).
 * - El actor (zero-video-child) quita Widevine solo en esas webs: sus reproductores eligen PlayReady.
 * - kitsune.zero.video.playready a false lo deja como Gecko (por si una de ellas fuera mejor sin esto).
 * Si algún día Kitsune lleva la firma de Widevine (kitsune.exe.sig junto al programa), todo esto se apaga solo.
 */
import { ORIGENES, FILTRO_ABIERTO, haceFalta } from './zero-video.mjs';

const ACTOR = 'KitsuneZeroVideo';
const FILTRO = 'media.eme.mfcdm.origin-filter.enabled';
const estado = { en: false };

export class KitsuneZeroVideoParent extends JSWindowActorParent {}

function firmado() {
  try {
    const exe = Services.dirsvc.get('XREExeF', Ci.nsIFile);
    const firma = exe.parent.clone();
    firma.append(`${exe.leafName}.sig`);
    return firma.exists();
  } catch { return false; }
}

/** Una vez, al empezar Zero (antes de que se abra ninguna web). */
export function start() {
  if (estado.en || !haceFalta({ os: Services.appinfo.OS, firmado: firmado() })) return;
  estado.en = true;
  try { Services.prefs.getDefaultBranch('').setIntPref(FILTRO, FILTRO_ABIERTO); } catch { /* este Gecko no lo tiene */ }
  try {
    ChromeUtils.registerWindowActor(ACTOR, {
      parent: { esModuleURI: import.meta.url },
      child: { esModuleURI: new URL('./zero-video-child.sys.mjs', import.meta.url).href, events: { DOMWindowCreated: {} } },
      allFrames: true,
      matches: [...ORIGENES],
      messageManagerGroups: ['browsers'],
      safeForUntrustedWebProcess: true, // no recibe nada de la web ni le manda nada
    });
  } catch { /* ya estaba */ }
}

/** Para las pruebas. */
export const _debug = { estado, FILTRO };
