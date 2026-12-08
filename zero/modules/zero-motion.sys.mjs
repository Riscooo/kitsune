/* Kitsune Zero · el movimiento: cuánto se mueve Zero.
 *
 * Risco (08-12): «que hubiera más, pero bastante más animaciones; hay muchas cosas que salen de manera abrupta».
 * La causa: su Windows tiene apagados los «Efectos de animación», Gecko lo pasa como prefers-reduced-motion:
 * reduce y Zero ponía entonces todos sus tiempos a 1 ms. Reducir el movimiento no es quitarlo: lo que marea son
 * los viajes largos y los zooms, no un fundido ni una forma que cambia.
 *
 * En la raíz, zero-motion:
 * - "full": todo.
 * - "soft" (de serie con «reducir movimiento» en el sistema): se sigue fundiendo, cambiando de forma y de color
 *   y destapándose, con los mismos tiempos; lo que viaja lejos o se amplía (la web que pasa a tarjeta o se amplía,
 *   la isla que sube del centro, las hojas que entran desde un lado) lo hace con --zero-travel a 0 o con un fundido.
 * - "off" (solo si se elige en los ajustes): lo de antes, casi sin tiempos.
 * El ajuste (kitsune.zero.motion): 'auto' (de serie: según el sistema), 'full', 'soft' u 'off'.
 */
import { prefName, PREFS } from './zero-config.sys.mjs';

const state = new WeakMap(); // ventana → { cleanups }
const VALUES = new Set(['full', 'soft', 'off']);

/** El movimiento que toca con el ajuste `choice` y el del sistema (`reduce`: «reducir movimiento»). */
export function motionFor(choice, reduce) {
  if (VALUES.has(choice)) return choice;
  return reduce ? 'soft' : 'full';
}

/** El movimiento de una ventana de Zero: 'full', 'soft' u 'off'. */
export function motionOf(win) {
  const value = win?.document?.documentElement?.getAttribute('zero-motion');
  if (VALUES.has(value)) return value;
  try { return win.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'soft' : 'full'; } catch { return 'full'; }
}
/** ¿Se anima algo? (todo menos 'off'). */
export const animates = win => motionOf(win) !== 'off';
/** ¿Puede viajar lejos o ampliarse? (solo 'full'). */
export const travels = win => motionOf(win) === 'full';

function choiceOf(host) {
  try { return host.prefs.getStringPref(prefName(host.prefix, PREFS.motion), 'auto'); } catch { return 'auto'; }
}

function apply(win, host) {
  const reduce = win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  win.document.documentElement.setAttribute('zero-motion', motionFor(choiceOf(host), reduce));
}

/** Antes del primer fotograma (la ventana que nace en Zero). */
export function early(win, host) {
  if (host?.prefs) apply(win, host);
}

export function attach(win, ctx) {
  const { host } = ctx;
  if (!host?.prefs) return;
  const st = { cleanups: [] };
  state.set(win, st);
  apply(win, host);
  const name = prefName(host.prefix, PREFS.motion);
  const observer = { observe: () => apply(win, host) };
  host.prefs.addObserver(name, observer);
  st.cleanups.push(() => host.prefs.removeObserver(name, observer));
  const query = win.matchMedia('(prefers-reduced-motion: reduce)');
  const change = () => apply(win, host);
  query.addEventListener('change', change);
  st.cleanups.push(() => query.removeEventListener('change', change));
}

export function detach(win) {
  const st = state.get(win);
  if (!st) return;
  state.delete(win);
  for (const undo of st.cleanups.reverse()) { try { undo(); } catch { /* ya no estaba */ } }
  win.document.documentElement.removeAttribute('zero-motion');
}
