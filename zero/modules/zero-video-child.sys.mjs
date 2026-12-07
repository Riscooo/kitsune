/* Kitsune Zero · series y películas en Windows, la parte que vive en su web (ver zero-video.mjs).
 *
 * Antes de que corra nada de la página, su navigator.requestMediaKeySystemAccess dice que no hay Widevine (en Windows
 * Kitsune no lleva la firma que estas webs piden, así que para ellas no lo hay). Lo demás, PlayReady incluido, va al de Gecko
 * tal cual. No lee nada de la página. Con kitsune.zero.video.playready a false, no hace nada.
 */
import { esWidevine } from './zero-video.mjs';

const AJUSTE = 'kitsune.zero.video.playready';

export class KitsuneZeroVideoChild extends JSWindowActorChild {
  handleEvent(event) {
    if (event.type !== 'DOMWindowCreated') return;
    try { if (!Services.prefs.getBoolPref(AJUSTE, true)) return; } catch { /* sin ajustes: como de serie */ }
    const win = this.contentWindow;
    if (!win?.Navigator) return;
    const proto = Cu.waiveXrays(win).Navigator.prototype;
    const deGecko = proto.requestMediaKeySystemAccess;
    if (typeof deGecko !== 'function') return; // una página sin cifrar: no hay DRM
    Cu.exportFunction(function requestMediaKeySystemAccess(sistema, opciones) {
      if (esWidevine(sistema)) return win.Promise.reject(new win.DOMException('Key system is unsupported', 'NotSupportedError'));
      return deGecko.call(Cu.waiveXrays(this), sistema, opciones);
    }, proto, { defineAs: 'requestMediaKeySystemAccess' });
  }
}
