/* Kitsune Zero · el reloj del pomodoro (puro, sin Gecko: se prueba con Node).
 *
 * El estado que se guarda es pequeño: la fase (idle, work, short, long, waiting), el ciclo (qué
 * trabajo de los cuatro), cuándo empezó la fase si va corriendo y cuánto quedaba si está en pausa.
 * Lo demás se calcula: view() dice qué toca en cada instante y pasa sola de una fase a la siguiente.
 *
 * Al acabar una fase, el reloj se queda «terminado» (waiting) hasta que lo atiendes, con lo que toca
 * después en `next` y la hora a la que acabó en `endedAt` (Risco, 08-12: «estoy estudiando y no me entero
 * de cuándo he acabado y cuándo no»). Antes el descanso arrancaba solo y, si no lo veías, se gastaba
 * mientras seguías trabajando. Ahora:
 * - tras el trabajo, el descanso espera a que lo empieces, salvo con el descanso estricto (`auto` en el
 *   trabajo): ese empieza solo, porque su cristal ya tapa las webs y no se puede pasar por alto;
 * - tras el descanso, el trabajo siguiente espera siempre a un clic.
 * `auto` va en el estado guardado (no en un parámetro) para que el silencio y los sonidos, que leen el
 * mismo reloj con view(), vean lo mismo que el pomodoro.
 */
const MIN = 60_000;

export const PRESETS = Object.freeze({
  '25': Object.freeze({ work: 25, short: 5, long: 15, every: 4 }),
  '50': Object.freeze({ work: 50, short: 10, long: 30, every: 4 }),
  '90': Object.freeze({ work: 90, short: 15, long: 45, every: 4 }),
});

const RUNNING = new Set(['work', 'short', 'long']);
const PHASES = new Set(['idle', 'waiting', ...RUNNING]);

export const initial = () => ({ phase: 'idle', cycle: 1, startedAt: null, pausedLeft: null });

const duration = (phase, preset) => (phase === 'short' ? preset.short : phase === 'long' ? preset.long : preset.work) * MIN;
const number = value => typeof value === 'number' && Number.isFinite(value);
/** El descanso que sigue al trabajo `cycle`: cada `every`, el largo. */
const breakAfter = (cycle, preset) => (cycle % preset.every === 0 ? 'long' : 'short');
/** El ciclo del trabajo que sigue a un descanso: tras el largo, vuelta al primero. */
const cycleAfter = (rest, cycle) => (rest === 'long' ? 1 : cycle + 1);

const work = (cycle, now, auto) => ({ phase: 'work', cycle, startedAt: now, pausedLeft: null, ...(auto ? { auto: true } : {}) });
const waiting = (next, cycle, endedAt) => ({ phase: 'waiting', cycle, startedAt: null, pausedLeft: null, next, endedAt });

/** Un estado guardado que no se entiende vuelve a empezar. */
function sane(state) {
  if (!state || typeof state !== 'object' || !PHASES.has(state.phase)) return initial();
  const cycle = Number.isInteger(state.cycle) && state.cycle >= 1 ? state.cycle : 1;
  if (state.phase === 'idle') return { ...initial(), cycle };
  // (Un «waiting» de antes, sin `next`, era el de después del descanso: toca trabajar.)
  if (state.phase === 'waiting') return waiting(RUNNING.has(state.next) ? state.next : 'work', cycle, number(state.endedAt) ? state.endedAt : null);
  const extra = {
    ...(state.phase === 'work' && state.auto === true ? { auto: true } : {}),
    ...(number(state.endedAt) ? { endedAt: state.endedAt } : {}),
  };
  if (number(state.pausedLeft)) return { phase: state.phase, cycle, startedAt: null, pausedLeft: Math.max(0, state.pausedLeft), ...extra };
  if (number(state.startedAt)) return { phase: state.phase, cycle, startedAt: state.startedAt, pausedLeft: null, ...extra };
  return initial();
}

/** El estado al día: las fases que ya han acabado, pasadas. */
export function normalize(state, preset, now) {
  let s = sane(state);
  while (RUNNING.has(s.phase) && s.startedAt !== null) {
    const end = s.startedAt + duration(s.phase, preset);
    if (now < end) break;
    if (s.phase === 'work') {
      const rest = breakAfter(s.cycle, preset);
      // Con el descanso estricto empieza solo (y recuerda por qué empezó: `endedAt`); si no, espera.
      s = s.auto ? { phase: rest, cycle: s.cycle, startedAt: end, pausedLeft: null, endedAt: end } : waiting(rest, s.cycle, end);
    } else {
      s = waiting('work', cycleAfter(s.phase, s.cycle), end);
    }
  }
  return s;
}

/** Cuántos trabajos de la tanda de `every` están hechos. */
function completed(s) {
  if (s.phase === 'idle') return 0;
  if (s.phase === 'short' || s.phase === 'long') return s.cycle;
  if (s.phase === 'waiting') return s.next === 'work' ? s.cycle - 1 : s.cycle;
  return s.cycle - 1;
}

/** Lo que toca en `now`. `next` es lo que viene después (o, terminado, lo que empieza al pulsar);
 *  `endedAt`, si la fase de ahora empezó porque acabó la anterior; `completed`, los trabajos hechos de
 *  la tanda. Terminado (waiting), `left` y `total` son los de lo que viene. */
export function view(state, preset, now) {
  const s = normalize(state, preset, now);
  const running = RUNNING.has(s.phase) && s.startedAt !== null;
  const next = s.phase === 'waiting' ? s.next : s.phase === 'work' ? breakAfter(s.cycle, preset) : 'work';
  const total = duration(s.phase === 'waiting' ? s.next : s.phase, preset);
  const left = running ? Math.max(0, s.startedAt + total - now) : s.pausedLeft ?? total;
  return {
    phase: s.phase, running, paused: RUNNING.has(s.phase) && !running, left, total, cycle: s.cycle, every: preset.every,
    ending: s.phase === 'work' && running && left <= MIN, next, endedAt: s.endedAt ?? null, completed: completed(s),
  };
}

/** Empezar lo que toca: el trabajo (parado o tras un descanso) o el descanso que espera. */
export function start(state, preset, now, { auto = false } = {}) {
  const s = normalize(state, preset, now);
  if (s.phase === 'idle') return work(s.cycle, now, auto);
  if (s.phase !== 'waiting') return s;
  return s.next === 'work' ? work(s.cycle, now, auto) : { phase: s.next, cycle: s.cycle, startedAt: now, pausedLeft: null };
}

export function pause(state, preset, now) {
  const s = normalize(state, preset, now);
  if (!RUNNING.has(s.phase) || s.startedAt === null) return s;
  return { ...s, startedAt: null, pausedLeft: view(s, preset, now).left };
}

export function resume(state, preset, now) {
  const s = normalize(state, preset, now);
  if (!RUNNING.has(s.phase) || s.pausedLeft === null) return s;
  return { ...s, startedAt: now - (duration(s.phase, preset) - s.pausedLeft), pausedLeft: null };
}

/** Pasar a lo siguiente, ya: del trabajo al descanso, del descanso (o del que espera) al trabajo, y de
 *  parado o terminado tras un descanso, a trabajar. Quien salta está delante: lo siguiente corre. */
export function skip(state, preset, now, { auto = false } = {}) {
  const s = normalize(state, preset, now);
  if (s.phase === 'work') return { phase: breakAfter(s.cycle, preset), cycle: s.cycle, startedAt: now, pausedLeft: null };
  if (s.phase === 'short' || s.phase === 'long') return work(cycleAfter(s.phase, s.cycle), now, auto);
  if (s.phase === 'waiting' && s.next !== 'work') return work(cycleAfter(s.next, s.cycle), now, auto);
  return start(s, preset, now, { auto });
}

export const reset = () => initial();

/** El clic en el reloj: empezar lo que toca, pausar o seguir. */
export function toggle(state, preset, now, { auto = false } = {}) {
  const s = normalize(state, preset, now);
  if (s.phase === 'idle' || s.phase === 'waiting') return start(s, preset, now, { auto });
  return s.startedAt !== null ? pause(s, preset, now) : resume(s, preset, now);
}

/** Si el descanso empieza solo al acabar este trabajo (al cambiar entre suave y estricto mientras corre). */
export function withAuto(state, preset, now, auto) {
  const s = normalize(state, preset, now);
  if (s.phase !== 'work') return s;
  const { auto: _, ...rest } = s;
  return auto ? { ...rest, auto: true } : rest;
}

// ---------------------------------------------------------------- lo que se enseña

export const clockText = ms => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/** De un vistazo: el estado (idle, running, paused o done), el color (work: melocotón; rest: menta) de lo
 *  que hay (terminado: de lo que acaba de terminar) y de lo que viene, los minutos que quedan (redondeando
 *  hacia arriba: con 18:42, «19 min»; sin segundos que bailen mientras estudias), la hora exacta y cuánto
 *  aro va cerrado (se cierra al acabar). */
export function face(v) {
  const status = v.phase === 'idle' ? 'idle' : v.phase === 'waiting' ? 'done' : v.running ? 'running' : 'paused';
  const toneOf = phase => (phase === 'short' || phase === 'long' ? 'rest' : 'work');
  const tone = v.phase === 'waiting' ? (v.next === 'work' ? 'rest' : 'work') : toneOf(v.phase);
  const progress = status === 'done' ? 1 : status === 'idle' ? 0 : Math.min(1, Math.max(0, 1 - v.left / v.total));
  return {
    status, tone, nextTone: toneOf(v.next), minutes: Math.max(1, Math.ceil(v.left / MIN)), clock: clockText(v.left),
    progress, completed: v.completed, every: v.every,
  };
}

/** ¿Se avisa de este final (sonido, isla, barra de tareas)? Solo de uno que acaba de pasar (hace menos de
 *  `within`) con la ventana ya abierta (`since`): al abrir Kitsune o al despertar el equipo horas después, el
 *  reloj ya se ve terminado y no hace falta sonar. */
export function fresh(v, { since, now, within = 90_000 }) {
  return v.endedAt !== null && v.endedAt >= since && now - v.endedAt <= within;
}
