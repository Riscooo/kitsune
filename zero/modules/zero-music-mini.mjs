/* Kitsune Zero · el minirreproductor: dónde va la bola, hacia dónde crece la cápsula y por dónde va la canción
 * (puro, sin Gecko: se prueba con Node).
 *
 * Risco (08-12): «molaría que quedara como una bola, con la imagen de la canción que está sonando por encima, y que
 * cuando pusieras el ratón por encima recuperase la opacidad y saliera la cápsula que tiene ahora mismo». La bola se
 * guarda por su esquina de arriba a la izquierda (kitsune.zero.music.mini); la cápsula crece desde ella.
 */
export const MINI_BALL = 48;     // el diámetro de la bola (y el alto de la cápsula)
export const MINI_MARGIN = 6;    // lo que se separa, como poco, del borde de la ventana

/** La posición guardada ({ x, y } en px desde arriba a la izquierda), o null si no hay o no vale. */
export function parseMiniAt(text) {
  try {
    const at = JSON.parse(text);
    if (Number.isFinite(at?.x) && Number.isFinite(at?.y)) return { x: at.x, y: at.y };
  } catch { /* nada guardado */ }
  return null;
}

/** La bola dentro de la ventana (`width` × `height`), redondeada a píxeles. */
export function clampBall({ x, y }, { width, height }, ball = MINI_BALL, margin = MINI_MARGIN) {
  const fit = (value, room) => Math.round(Math.min(Math.max(margin, value), Math.max(margin, room - ball - margin)));
  return { x: fit(x, width), y: fit(y, height) };
}

/** Hacia dónde crece la cápsula desde la bola en `x`: hacia el lado con más sitio, que es el del centro de la ventana
 *  (si no cabe ahí, tampoco en el otro). Pegada al borde derecho, a la izquierda; pegada al izquierdo, a la derecha. */
export function growSide({ x, width, ball = MINI_BALL, margin = MINI_MARGIN }) {
  const right = width - margin - x;      // de la bola al borde derecho
  const left = x + ball - margin;        // del borde izquierdo al final de la bola
  return right >= left ? 'right' : 'left';
}

/** Por dónde va la canción en `now` (ms), en segundos: `pos` = { duration, position, rate, at } (lo que dijo la web o la
 *  app, y cuándo); `playing`, si avanza. Null si no se sabe cuánto dura. */
export function positionAt(pos, playing, now) {
  // Una radio en directo dice que dura «infinito»: sin aro de progreso.
  if (!pos || !(pos.duration > 0) || !Number.isFinite(pos.duration) || !Number.isFinite(pos.position)) return null;
  const rate = Number.isFinite(pos.rate) && pos.rate > 0 ? pos.rate : 1;
  const run = playing && Number.isFinite(pos.at) ? Math.max(0, now - pos.at) / 1000 * rate : 0;
  return Math.min(pos.duration, Math.max(0, pos.position + run));
}

/** Lo que lleva de la canción, de 0 a 1 (o null si no se sabe). */
export function progressAt(pos, playing, now) {
  const at = positionAt(pos, playing, now);
  return at === null ? null : at / pos.duration;
}
