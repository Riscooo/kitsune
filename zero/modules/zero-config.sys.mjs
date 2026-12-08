/* Kitsune Zero · ajustes: sus nombres y sus valores de serie, en un único sitio.
 * El prefijo lo pone el anfitrión (Kitsune usa «kitsune.zero.»); si algún día Zero sale como
 * navegador aparte, cambia el prefijo y nada más.
 */
export const PREFS = Object.freeze({
  always: 'always',       // las ventanas nuevas nacen en Zero
  inherit: 'inherit',     // las ventanas nuevas nacen como la ventana desde la que se abren
  variant: 'variant',     // el modo (Risco, 21-10): 'nacar' = Claro | 'sobrio' = Oscuro (variantOf)
  backdrop: 'backdrop',   // 'auto' | 'system' (desenfoque del compositor) | 'web' (fondo del color de la web)
  backgroundImage: 'background.image',     // ruta de la foto propia del fondo
  backgroundOpacity: 'background.opacity', // opacidad del fondo pintado (espacio, niebla, foto), de 0.2 a 1 (string)
  focus: 'focus.enabled',                  // el modo Currar/Chill y sus automatismos
  volume: 'volume',       // el volumen de Kitsune, de 0 a 1 (string): multiplica el de lo que suena (zero-audio)
  islandIcons: 'islandIcons', // la isla con solo iconos (sin el dominio)
  pomodoro: 'pomodoro',               // el pomodoro, encendido o no (apagado de serie)
  pomodoroPreset: 'pomodoro.preset',  // '25' | '50' | '90' (minutos de trabajo; ver zero-pomodoro.mjs)
  pomodoroBreak: 'pomodoro.break',    // 'soft' (avisa la isla) | 'strict' (un cristal tapa las webs)
  pomodoroGuide: 'pomodoro.guide',    // 'breathe' | 'stretch' | 'alternate' (en el descanso estricto)
  pomodoroState: 'pomodoro.state',    // el reloj (JSON), uno para todas las ventanas
  pomodoroSound: 'pomodoro.sound',    // un toque suave al acabar cada fase (Risco, 08-12: «no me entero de cuándo he acabado»)
  silence: 'silence',                 // el silencio, encendido o no (apagado de serie)
  silenceNotify: 'silence.notify',    // los avisos de las webs, en «no molestar» mientras se trabaja
  silenceBlock: 'silence.block',      // tapar las webs vetadas mientras se trabaja
  silenceBlocked: 'silence.blocked',  // la lista de webs vetadas (dominios separados por comas)
  silenceOnlyWork: 'silence.onlyWork', // «Solo currar»: vetadas también en el descanso
  silenceScroll: 'silence.scroll',    // avisar tras 10 min bajando en la misma página
  sounds: 'sounds',                   // los sonidos, encendidos o no (apagados de serie)
  soundsLevels: 'sounds.levels',      // el nivel de cada capa (JSON, de 0 a 1; ver zero-sounds.mjs)
  soundsPause: 'sounds.pauseInBreak', // callarse en los descansos del pomodoro
  welcomed: 'welcomed',               // ya se dijo una vez cómo volver de Zero
  railIcons: 'railIcons',             // el raíl con solo iconos (sin ensancharse ni títulos)
  railWindow: 'rail.window',          // las pestañas de 3 en 3, pasando con la rueda (Risco, 9-11)
  shortcutsWindow: 'shortcuts.window', // los accesos directos de 3 en 3 (Risco, 9-11)
  hints: 'hints',                     // la «i» de ayuda junto a las opciones de los ajustes
  growAt: 'growAt',                   // dónde se dejaron los botones de ampliar (JSON {x, y}, de 0 a 1)
  glassStrength: 'glass.strength',    // la fuerza de la lámina de vidrio (doblez y brillos), de 0 a 100 o más
  // El material y la luz (zero-luz; ver docs/zero/luz.md).
  material: 'material',               // Windows 11: 'auto' | 'acrylic' | 'mica' | 'opaque' (zero-material.mjs)
  surfaceOpacity: 'surface.opacity',  // la opacidad de las superficies de Zero (isla, raíl, menús), de 0.5 a 1 (string)
  surfaceTint: 'surface.tint',        // el color de la luz sobre el material del marco, de 0 a 0.95 (string; 0.7 de serie)
  light: 'light.mode',                // 'solar' (sol; sin coordenadas, la hora) | 'clock' | 'fixed' | 'off' (zero-sol.mjs)
  lightCoords: 'light.coords',        // 'lat, lon' con un decimal (opcional; nunca se pide la ubicación)
  lightClock: 'light.clock',          // 'HH:MM-HH:MM': salida y puesta «por la hora»
  lightPeriod: 'light.period',        // con 'fixed': 'amanecer' | 'dia' | 'atardecer' | 'noche'
  lightTransition: 'light.transition', // minutos de cada transición (string)
  lightScheme: 'light.scheme',        // con la luz, el «Estilo»: 'auto' (claro de día, oscuro de noche) | 'light' | 'dark'
  webTransparent: 'web.transparent',  // experimental: las páginas sin fondo propio dejan ver el material
  motion: 'motion',                   // 'auto' (según «reducir movimiento» del sistema) | 'full' | 'soft' | 'off' (zero-motion)
});

export const DEFAULTS = Object.freeze({ always: false, inherit: true, variant: 'nacar', backdrop: 'auto', backgroundImage: '', backgroundOpacity: '1', focus: true, volume: '1', islandIcons: false,
  pomodoro: false, pomodoroPreset: '25', pomodoroBreak: 'soft', pomodoroGuide: 'breathe', pomodoroState: '', pomodoroSound: true,
  silence: false, silenceNotify: true, silenceBlock: true, silenceBlocked: '', silenceOnlyWork: false, silenceScroll: true,
  sounds: false, soundsLevels: '{"lluvia":0.5}', soundsPause: true, welcomed: false, railIcons: false, railWindow: false, shortcutsWindow: true, hints: true, growAt: '',
  material: 'auto', surfaceOpacity: '0.85', surfaceTint: '0.7', light: 'solar', lightCoords: '', lightClock: '07:30-19:30', lightPeriod: 'dia',
  lightTransition: '50', lightScheme: 'auto', webTransparent: false, motion: 'auto' });

/** Cuántas filas se ven a la vez con «de 3 en 3». */
export const WINDOW_ROWS = 3;

/** Con la rueda, a qué fila se va desde `index` (la primera que se ve): una más o una menos por cada giro, sin
 *  pasarse de los extremos (la última ventana enseña las tres últimas). */
export function windowStep(index, delta, rows, visible = WINDOW_ROWS) {
  const last = Math.max(0, rows - visible);
  if (!delta) return Math.min(Math.max(index, 0), last);
  return Math.min(Math.max(index + Math.sign(delta), 0), last);
}

/** Qué ventana enseña la fila `selected` sin moverse si ya se ve: la de ahora, o la más cercana que la incluya. */
export function windowFor(index, selected, rows, visible = WINDOW_ROWS) {
  const last = Math.max(0, rows - visible);
  if (selected < 0) return Math.min(index, last);
  if (selected < index) return selected;
  if (selected >= index + visible) return Math.min(selected - visible + 1, last);
  return Math.min(index, last);
}

export const prefName = (prefix, key) => `${prefix}${key}`;

/** Los dos modos de Zero (Risco, 21-10; antes, las variantes Nácar y Sobrio): «nacar» es Claro (las piezas de
 *  cristal claro y transparente) y «sobrio» es Oscuro (el cristal ahumado). Lo de alrededor (esquinas, filo,
 *  lámina, fondo de serie) es el de Sobrio en los dos. Cualquier otra cosa, la de serie (Claro). */
export const variantOf = value => value === 'sobrio' ? 'sobrio' : 'nacar';

/** Las webs siguen el modo: el valor de layout.css.prefers-color-scheme.content-override (0 oscuro, 1 claro). */
export const websiteScheme = value => variantOf(value) === 'sobrio' ? 0 : 1;
/** En Oscuro, también las webs claras sin versión oscura (kitsune.oscurecer.enabled; las oscurece el actor de
 *  Kitsune, kitsune-oscurecer-child): «el modo oscuro, vaya» (Risco, 21-10). */
export const darkensWebs = value => variantOf(value) === 'sobrio';

/** El atajo de Zero, escrito como lo escribe cada sistema (en Mac, Cmd y Opción). */
export const shortcutText = os => os === 'Darwin' ? '⌘⌥0' : 'Ctrl+Alt+0';

/** Los ajustes de Zero; si no se pueden leer, los de serie. */
export function readPrefs(prefs, prefix) {
  const read = (getter, key) => {
    try { return prefs[getter](prefName(prefix, PREFS[key]), DEFAULTS[key]); } catch { return DEFAULTS[key]; }
  };
  // Cada ajuste se lee con el tipo de su valor de serie.
  return Object.fromEntries(Object.entries(DEFAULTS).map(([key, value]) => [key, read(typeof value === 'boolean' ? 'getBoolPref' : 'getStringPref', key)]));
}
