/* Kitsune Zero · el pomodoro: el reloj de arriba a la derecha, los avisos y los descansos.
 *
 * Opcional y apagado de serie (ajuste «pomodoro»): apagado no sale nada, ni el reloj ni sus filas en
 * los ajustes (solo el interruptor). El reloj (zero-pomodoro.mjs) se guarda en un ajuste del
 * anfitrión: es uno para todas las ventanas y sobrevive a reinicios; cada ventana en Zero lo mira una
 * vez por segundo.
 *
 * Rehecho por lo que dijo Risco (08-12): «me mola los colores, pero yo ahora estoy estudiando y no me entero
 * de cuándo he acabado y cuándo no, además que es bastante feo […] para mí es pobre y feo». Y parado era un aro
 * lleno sin nada dentro: parecía un botón de grabar.
 *
 * - La píldora, en su sitio (arriba a la derecha, separada de la esquina, Risco 15-10), dice de un vistazo lo que
 *   pasa sin pasar el ratón: el aro con su pista se va cerrando, los minutos que quedan (cifras tabulares, sin
 *   segundos que bailen) en el color de la fase (melocotón el trabajo, menta el descanso), «Descanso» o «Pausa»
 *   cuando toca, y en el centro del aro un ▶ parado, dos rayas en pausa y una ✓ terminado.
 * - Al pasar el ratón (o con el teclado) se abre hacia abajo en una tarjeta: la fase y el ciclo, la hora grande,
 *   los trabajos hechos de la tanda, a qué hora acaba, y pausar o seguir, saltar y reiniciar.
 * - Al acabar una fase se queda «terminado» hasta que se atiende: el aro cerrado con una ✓ y un brillo que respira
 *   despacio, y al lado lo que toca («Descanso de 5 min») con su botón para empezarlo. Además, una vez: la isla lo
 *   dice (y al pulsarla empieza), la ventana pide atención en la barra de tareas si no está delante y suena un toque
 *   corto y suave (se quita en los ajustes). Con la web ampliada, donde el reloj no sale (Risco, 15-10), el tirador
 *   de arriba se enciende del color y respira.
 * - Tras el trabajo, el descanso no empieza solo (si no te enterabas, se gastaba mientras seguías): empieza al
 *   pulsar. Con el descanso estricto sí empieza solo, porque un cristal tapa las webs (no las piezas de Zero) con
 *   una guía (respirar o estirar) y «Mantén para saltar»: ese final no se pasa por alto. Tras el descanso, nada
 *   arranca solo.
 */
import { PRESETS, view, normalize, toggle, skip, reset, start, withAuto, face, fresh, clockText } from './zero-pomodoro.mjs';
import { prefName, PREFS } from './zero-config.sys.mjs';
import { GlassPane } from './zero-glass.sys.mjs';
import { sumar } from './zero-stats.sys.mjs';
import { animates, travels } from './zero-motion.sys.mjs';
import { volumeOf } from './zero-audio.sys.mjs';

const { setTimeout: later } = ChromeUtils.importESModule('resource://gre/modules/Timer.sys.mjs');

/** De dónde sale la hora (las pruebas la adelantan). */
export const clock = { now: () => Date.now() };

const HTML = 'http://www.w3.org/1999/xhtml';
const SVG = 'http://www.w3.org/2000/svg';
const HOLD = 1500;              // ms manteniendo «Saltar» para saltar el descanso
const BREATH = { in: 4000, out: 6000 };
const CARD = 236;               // el ancho de la tarjeta abierta (px)
const RING = 33;                // lo que ocupa el aro a la derecha (px)
const PAD = 12;                 // el aire a la izquierda del texto (px)
const ALERT = 9000;             // ms que se queda el aviso de la isla al acabar una fase
const state = new WeakMap();    // ventana → { … }
let counted = null;             // el último trabajo contado (cuándo acabó)
let announced = null;           // el último final que ha sonado (cuándo acabó): una vez aunque haya varias ventanas

const el = (doc, tag, attributes = {}, children = []) => {
  const node = doc.createElementNS(HTML, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
};
const svg = (doc, tag, attributes = {}, children = []) => {
  const node = doc.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
};

// ---------------------------------------------------------------- los ajustes

function prefs(host) {
  const name = key => prefName(host.prefix, PREFS[key]);
  const bool = (key, fallback = false) => { try { return host.prefs.getBoolPref(name(key), fallback); } catch { return fallback; } };
  const text = (key, fallback) => { try { return host.prefs.getStringPref(name(key), fallback); } catch { return fallback; } };
  return {
    name,
    on: () => bool('pomodoro'),
    preset: () => PRESETS[text('pomodoroPreset', '25')] ?? PRESETS['25'],
    strict: () => text('pomodoroBreak', 'soft') === 'strict',
    guide: () => text('pomodoroGuide', 'breathe'),
    sound: () => bool('pomodoroSound', true),
    saved: () => { try { return JSON.parse(text('pomodoroState', '') || 'null'); } catch { return null; } },
    save: value => host.prefs.setStringPref(name('pomodoroState'), JSON.stringify(value)),
  };
}

function section(win, host) {
  const p = prefs(host);
  const t = host.t;
  const watch = keys => fn => {
    const observer = { observe: () => fn() };
    for (const key of keys) host.prefs.addObserver(p.name(key), observer);
    return () => { for (const key of keys) host.prefs.removeObserver(p.name(key), observer); };
  };
  const segment = (key, label, options, detail) => ({
    kind: 'segment', id: PREFS[key], label, detail, options,
    get: () => { try { return host.prefs.getStringPref(p.name(key), options[0].value); } catch { return options[0].value; } },
    set: value => host.prefs.setStringPref(p.name(key), value),
    watch: watch([key]),
    when: p.on,
  });
  return {
    id: 'pomodoro',
    watch: watch(['pomodoro']),
    rows: [
      {
        kind: 'switch', id: PREFS.pomodoro, label: t('Pomodoro', 'Pomodoro'),
        detail: t('Tu tiempo de trabajo y de descanso, arriba a la derecha', 'Your work and break time, top right'),
        get: p.on, set: value => host.prefs.setBoolPref(p.name('pomodoro'), value), watch: watch(['pomodoro']),
      },
      segment('pomodoroPreset', t('Tiempos', 'Times'), [
        { value: '25', label: '25 · 5' }, { value: '50', label: '50 · 10' }, { value: '90', label: '90 · 15' },
      ], t('Trabajo · descanso; cada cuatro, uno largo', 'Work · break; a long one every four')),
      segment('pomodoroBreak', t('Descanso', 'Break'), [
        { value: 'soft', label: t('Suave', 'Gentle') }, { value: 'strict', label: t('Estricto', 'Strict') },
      ], t('Suave: lo empiezas tú. Estricto: empieza solo y un cristal tapa las webs', 'Gentle: you start it. Strict: it starts by itself and glass covers the pages')),
      segment('pomodoroGuide', t('Guía', 'Guide'), [
        { value: 'breathe', label: t('Respirar', 'Breathe') }, { value: 'stretch', label: t('Estirar', 'Stretch') },
        { value: 'alternate', label: t('Alternar', 'Alternate') },
      ], t('En el descanso estricto', 'In the strict break')),
      {
        kind: 'switch', id: PREFS.pomodoroSound, label: t('Sonido al acabar', 'Sound at the end'),
        detail: t('Un toque corto y suave cuando termina el trabajo o el descanso', 'A short, soft chime when work or a break ends'),
        get: p.sound, set: value => host.prefs.setBoolPref(p.name('pomodoroSound'), value), watch: watch(['pomodoroSound']),
        when: p.on,
      },
    ],
  };
}

// ---------------------------------------------------------------- el toque y la barra de tareas

/** El toque, sin archivo (Web Audio): notas de marimba, suaves y cortas (1,5 s). Al acabar el trabajo bajan (a
 *  parar); al acabar el descanso suben (a seguir). Sirve con cualquier contexto: el de verdad o uno sin salida
 *  (OfflineAudioContext) para probarlo sin que suene. Devuelve cuándo acaba. */
export function chimeInto(ctx, kind, at = ctx.currentTime, level = 1) {
  const notes = kind === 'work' ? [659.26, 523.25] : [523.25, 659.26, 783.99];
  const out = ctx.createGain();
  out.gain.value = 0.2 * Math.min(1, Math.max(0, level));
  const soft = ctx.createBiquadFilter();
  soft.type = 'lowpass';
  soft.frequency.value = 3200;
  soft.connect(out);
  out.connect(ctx.destination);
  let end = at;
  notes.forEach((freq, i) => {
    const t0 = at + i * 0.15;
    // La fundamental larga, y dos parciales cortos que le dan el golpe de madera.
    for (const [ratio, gain, decay] of [[1, 1, 1.3], [3.98, 0.1, 0.16], [2, 0.07, 0.45]]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq * ratio;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0, t0);
      env.gain.linearRampToValueAtTime(gain, t0 + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
      osc.connect(env);
      env.connect(soft);
      osc.start(t0);
      osc.stop(t0 + decay + 0.05);
      end = Math.max(end, t0 + decay + 0.05);
    }
  });
  return end;
}

/** Lo que sale del navegador al acabar una fase (las pruebas lo cambian por algo que no suene). */
export const signals = {
  sound(win, kind, level) {
    if (level <= 0) return;
    const ctx = new win.AudioContext({ latencyHint: 'interactive' });
    ctx.resume?.().catch?.(() => {});
    const end = chimeInto(ctx, kind, ctx.currentTime + 0.05, level);
    win.setTimeout(() => { ctx.close().catch(() => {}); }, Math.ceil((end - ctx.currentTime + 0.4) * 1000));
  },
  attention(win) { win.getAttention?.(); },
};

// ---------------------------------------------------------------- las guías del descanso

const STRETCHES = [
  ['Gira la cabeza despacio hacia la izquierda', 'Turn your head slowly to the left'],
  ['Y ahora hacia la derecha', 'Now to the right'],
  ['Baja la barbilla al pecho y respira', 'Lower your chin to your chest and breathe'],
  ['Sube los hombros… y suéltalos', 'Raise your shoulders… and let them drop'],
  ['Mira algo lejano, a más de seis metros', 'Look at something far away, more than six metres'],
  ['Estira los brazos hacia arriba', 'Stretch your arms up'],
];
const STRETCH_STEP = 20_000;

function guideFor(p, cycle) {
  const guide = p.guide();
  if (guide === 'alternate') return cycle % 2 ? 'breathe' : 'stretch';
  return guide === 'stretch' ? 'stretch' : 'breathe';
}

// ---------------------------------------------------------------- el movimiento

// Sin movimiento solo si se eligió así (zero-motion «off»).
const still = win => !animates(win);
const SOFT = 'cubic-bezier(.4, 0, .2, 1)';
const CALM = 'cubic-bezier(.32, .72, 0, 1)';

/** Un texto que cambia no salta: el nuevo llega fundiéndose desde unos píxeles más abajo. */
function swap(win, node, text, { quiet = false } = {}) {
  if (node.textContent === text) return;
  node.textContent = text;
  if (quiet || still(win) || !node.isConnected) return;
  node.animate([
    { opacity: 0, filter: 'blur(2px)', translate: '0 3px' },
    { opacity: 1, filter: 'blur(0px)', translate: '0 0' },
  ], { duration: 320, easing: CALM });
}

// ---------------------------------------------------------------- el reloj

const ICON = {
  play: 'M10.2 8.9v6.2c0 .5.6.8 1 .5l4.7-3.1c.4-.3.4-.8 0-1.1l-4.7-3.1c-.4-.3-1-.1-1 .5Z',
  check: 'M8.3 12.4l2.5 2.5 4.9-5.1',
};

function buildPomo(win, st) {
  const doc = win.document, t = st.host.t;
  const button = (cls, action, label, children = []) => el(doc, 'button', { type: 'button', class: cls, 'data-action': action, title: label, 'aria-label': label }, children);
  const ring = button('zp-ring', 'toggle', t('Empezar', 'Start'), [
    el(doc, 'span', { class: 'zp-halo', 'aria-hidden': 'true' }),
    el(doc, 'span', { class: 'zp-ripple', 'aria-hidden': 'true' }),
    svg(doc, 'svg', { class: 'zp-dial', viewBox: '0 0 24 24', width: '22', height: '22', 'aria-hidden': 'true' }, [
      svg(doc, 'circle', { class: 'zp-track', cx: '12', cy: '12', r: '9.6' }),
      // (Desde arriba, en el sentido de las agujas del reloj.)
      svg(doc, 'circle', { class: 'zp-arc', cx: '12', cy: '12', r: '9.6', pathLength: '100', transform: 'rotate(-90 12 12)' }),
      svg(doc, 'path', { class: 'zp-glyph zp-play', d: ICON.play }),
      svg(doc, 'g', { class: 'zp-glyph zp-pause' }, [
        svg(doc, 'rect', { x: '8.9', y: '8.3', width: '2.3', height: '7.4', rx: '1' }),
        svg(doc, 'rect', { x: '12.8', y: '8.3', width: '2.3', height: '7.4', rx: '1' }),
      ]),
      svg(doc, 'path', { class: 'zp-glyph zp-check', d: ICON.check, pathLength: '1' }),
    ]),
  ]);
  const dots = el(doc, 'span', { class: 'zp-dots', 'aria-hidden': 'true' });
  st.pomo = el(doc, 'div', { id: 'zero-pomo', role: 'group', 'aria-label': t('Pomodoro', 'Pomodoro') }, [
    el(doc, 'span', { class: 'zp-glow', 'aria-hidden': 'true' }),
    el(doc, 'div', { class: 'zp-clip' }, [
      el(doc, 'div', { class: 'zp-layer zp-now', 'aria-hidden': 'true' }, [
        el(doc, 'span', { class: 'zp-tag' }),
        el(doc, 'span', { class: 'zp-time' }, [el(doc, 'b', { class: 'zp-num' }), el(doc, 'span', { class: 'zp-unit' }, ['min'])]),
      ]),
      el(doc, 'div', { class: 'zp-layer zp-done' }, [
        el(doc, 'span', { class: 'zp-call' }),
        button('zp-go', 'start', t('Empezar', 'Start'), [el(doc, 'span', {}, [t('Empezar', 'Start')])]),
      ]),
      el(doc, 'div', { class: 'zp-layer zp-head', 'aria-hidden': 'true' }, [el(doc, 'span', { class: 'zp-title' })]),
      el(doc, 'div', { class: 'zp-card' }, [
        el(doc, 'div', { class: 'zp-big', 'aria-hidden': 'true' }),
        el(doc, 'div', { class: 'zp-meta' }, [dots, el(doc, 'span', { class: 'zp-note' })]),
        el(doc, 'div', { class: 'zp-actions' }, [
          button('zp-main', 'toggle', t('Pausar', 'Pause'), [el(doc, 'i', { 'aria-hidden': 'true' }), el(doc, 'span', { class: 'zp-main-text' })]),
          el(doc, 'span', { class: 'zp-spacer' }),
          button('zp-icon', 'skip', t('Saltar', 'Skip')),
          button('zp-icon', 'reset', t('Reiniciar', 'Reset')),
        ]),
      ]),
    ]),
    ring,
  ]);
  st.parts = {
    ring, dots,
    now: st.pomo.querySelector('.zp-now'), tag: st.pomo.querySelector('.zp-tag'), num: st.pomo.querySelector('.zp-num'),
    done: st.pomo.querySelector('.zp-done'), call: st.pomo.querySelector('.zp-call'), go: st.pomo.querySelector('.zp-go'),
    head: st.pomo.querySelector('.zp-head'), title: st.pomo.querySelector('.zp-title'),
    card: st.pomo.querySelector('.zp-card'), big: st.pomo.querySelector('.zp-big'), note: st.pomo.querySelector('.zp-note'),
    main: st.pomo.querySelector('.zp-main'), mainText: st.pomo.querySelector('.zp-main-text'),
    skip: st.pomo.querySelector('[data-action="skip"]'), reset: st.pomo.querySelector('[data-action="reset"]'),
    arc: st.pomo.querySelector('.zp-arc'), ripple: st.pomo.querySelector('.zp-ripple'),
  };
  st.pomo.addEventListener('click', event => {
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (action) act(st, action);
  });
  // Se abre con el ratón encima un momento (pasar de largo no la abre) y se cierra un poco después de salir
  // (salir y volver sin querer no la cierra). Con el teclado, con el foco dentro (:has(:focus-visible), en CSS).
  const open = on => {
    win.clearTimeout(st.openTimer);
    st.openTimer = win.setTimeout(() => { st.pomo?.toggleAttribute('open', on); }, on ? 90 : 220);
  };
  st.pomo.addEventListener('mouseenter', () => open(true));
  st.pomo.addEventListener('mouseleave', () => open(false));
  win.document.body.append(st.pomo);
  GlassPane.attach(st.pomo, win, st.host);
}

/** Lo que hacen los botones: empezar lo que toca, pausar o seguir, saltar y reiniciar. */
function act(st, action) {
  const p = st.p, now = clock.now(), preset = p.preset(), saved = p.saved(), options = { auto: p.strict() };
  const next = action === 'skip' ? skip(saved, preset, now, options)
    : action === 'reset' ? reset()
      : action === 'start' ? start(saved, preset, now, options)
        : toggle(saved, preset, now, options);
  p.save(normalize(next, preset, now));
}

/** Al encenderlo llega sin saltos: se funde desde un poco desenfocado (con todo el movimiento, también un
 *  poco más pequeño) y su aro se dibuja hasta donde va. */
function enterPomo(win, st) {
  const pomo = st.pomo;
  if (!pomo || still(win)) return;
  const from = travels(win) ? 'scale(.9)' : 'none';
  pomo.animate([
    { opacity: 0, transform: from, filter: 'blur(6px)', transformOrigin: '100% 50%' },
    { opacity: 1, transform: 'none', filter: 'blur(0px)', transformOrigin: '100% 50%' },
  ], { duration: 560, easing: CALM });
  st.parts.arc.animate([{ strokeDashoffset: '100px' }, { strokeDashoffset: `${getComputedValue(win, st.parts.arc, 'stroke-dashoffset')}px` }],
    { duration: 900, delay: 120, easing: CALM, fill: 'backwards' });
  ripple(win, st, 240);
  GlassPane.kick(win, 1100);
}

const getComputedValue = (win, node, property) => {
  // Sin dibujar todavía (una ventana que se está abriendo o cerrando), getComputedStyle da null.
  const value = parseFloat(win.getComputedStyle(node)?.getPropertyValue(property));
  return Number.isFinite(value) ? value : 0;
};

/** Una onda de luz que sale del aro (al encender, y al acabar una fase). */
function ripple(win, st, delay = 0) {
  if (still(win)) return;
  st.parts.ripple.animate([
    { opacity: 0.85, transform: 'scale(.75)' },
    { opacity: 0, transform: `scale(${travels(win) ? 2 : 1.6})` },
  ], { duration: 1100, delay, easing: CALM, fill: 'backwards' });
}

/** Al apagarlo se funde y se va. Si se vuelve a encender mientras, vuelve él. */
function dropPomo(st, win = null) {
  if (!st.pomo) return;
  const pomo = st.pomo;
  st.pomo = null;
  st.leaving = pomo;
  const gone = () => {
    if (st.leaving !== pomo) return;
    st.leaving = null;
    GlassPane.detach(pomo);
    pomo.remove();
  };
  if (!win || still(win)) { gone(); return; }
  for (const animation of pomo.getAnimations()) animation.cancel();
  pomo.removeAttribute('open');
  pomo.style.pointerEvents = 'none';
  pomo.animate([
    { opacity: 1, transform: 'none', filter: 'blur(0px)', transformOrigin: '100% 50%' },
    { opacity: 0, transform: travels(win) ? 'scale(.9)' : 'none', filter: 'blur(5px)', transformOrigin: '100% 50%' },
  ], { duration: 320, easing: SOFT, fill: 'forwards' }).finished.then(gone, gone);
  GlassPane.kick(win, 360);
}

function revivePomo(win, st) {
  const pomo = st.leaving;
  st.leaving = null;
  for (const animation of pomo.getAnimations()) animation.cancel();
  pomo.style.removeProperty('pointer-events');
  st.pomo = pomo;
}

/** «hace 3 min», para lo terminado. */
function ago(t, ms) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return t('ahora mismo', 'just now');
  if (minutes < 60) return t(`hace ${minutes} min`, `${minutes} min ago`);
  const hours = Math.floor(minutes / 60);
  return t(`hace ${hours} h`, `${hours} h ago`);
}

const at = (ms) => new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(ms));

/** Los textos de cada estado. */
function words(t, v, f, preset, now) {
  const work = `${t('Trabajo', 'Work')} ${v.cycle} ${t('de', 'of')} ${v.every}`;
  const rest = v.phase === 'long' ? t('Descanso largo', 'Long break') : t('Descanso', 'Break');
  const nextName = v.next === 'long' ? t('Descanso largo', 'Long break') : v.next === 'short' ? t('Descanso', 'Break') : t('Trabajo', 'Work');
  const ofMinutes = `${nextName} ${t('de', 'of')} ${f.minutes} min`;
  if (f.status === 'idle') {
    return { tag: '', title: t('Pomodoro', 'Pomodoro'), note: t(`luego, ${preset.short} min de descanso`, `then a ${preset.short} min break`),
      main: t('Empezar', 'Start'), ring: t(`Empezar ${f.minutes} min de trabajo`, `Start ${f.minutes} min of work`) };
  }
  if (f.status === 'done') {
    const finished = v.next === 'work' ? t('Descanso hecho', 'Break done') : t(`${work} hecho`, `${work} done`);
    return { tag: '', title: finished, call: ofMinutes,
      note: v.endedAt === null ? '' : ago(t, now - v.endedAt),
      ring: `${finished}. ${t('Empezar', 'Start')}: ${ofMinutes.toLowerCase()}` };
  }
  const name = v.phase === 'work' ? work : rest;
  if (f.status === 'paused') {
    return { tag: t('Pausa', 'Paused'), title: `${name} · ${t('en pausa', 'paused')}`, note: t('sigue cuando quieras', 'resume whenever you like'),
      main: t('Seguir', 'Resume'), ring: `${name} ${t('en pausa', 'paused')}. ${t('Seguir', 'Resume')}` };
  }
  return { tag: v.phase === 'work' ? '' : rest, title: name, note: t(`acaba a las ${at(now + v.left)}`, `ends at ${at(now + v.left)}`),
    main: t('Pausar', 'Pause'), ring: `${name}. ${t('Pausar', 'Pause')}` };
}

function setLabel(node, label) {
  if (node.getAttribute('aria-label') === label) return;
  node.setAttribute('aria-label', label);
  node.setAttribute('title', label);
}

function paintPomo(win, st, v) {
  const t = st.host.t, pomo = st.pomo, parts = st.parts, now = clock.now();
  const f = face(v), w = words(t, v, f, st.p.preset(), now);
  const before = st.painted;
  const first = !before; // la primera vez, sin animar los textos
  const changed = before && (before.status !== f.status || before.phase !== v.phase);

  // El aro: cuánto va cerrado. Entre segundos corre lineal (se ve seguir); al cambiar de fase, si vuelve a
  // empezar (se abre), se funde y renace en vez de desandar; al reiniciar, sí se desanda, despacio.
  const arcEase = !changed ? 'tick' : f.progress < (before?.progress ?? 0) && f.status !== 'idle' ? 'renew' : 'morph';
  if (arcEase === 'renew' && !still(win)) {
    parts.arc.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 520, easing: SOFT });
  }
  pomo.setAttribute('arc', arcEase);
  pomo.style.setProperty('--zp-p', f.progress.toFixed(4));

  pomo.setAttribute('status', f.status);
  pomo.setAttribute('tone', f.tone);
  pomo.setAttribute('next-tone', f.nextTone);
  pomo.setAttribute('phase', v.phase);
  pomo.toggleAttribute('ending', v.ending);

  // La cara: la etiqueta, los minutos (el número que cambia sube un poco, una vez por minuto) o lo que toca. Terminado,
  // la de los minutos se va fundiendo con lo que decía (no con los minutos de lo que viene).
  if (f.status !== 'done') {
    swap(win, parts.tag, w.tag, { quiet: first });
    swap(win, parts.num, String(f.minutes), { quiet: first || changed });
  }
  if (w.call) swap(win, parts.call, w.call, { quiet: first || changed });
  swap(win, parts.title, w.title, { quiet: first || changed });
  // La tarjeta.
  const big = f.status === 'done' ? '' : f.clock;
  if (parts.big.textContent !== big) parts.big.textContent = big;
  swap(win, parts.note, w.note, { quiet: true });
  if (parts.dots.childElementCount !== f.every) parts.dots.replaceChildren(...Array.from({ length: f.every }, () => el(win.document, 'i')));
  [...parts.dots.children].forEach((dot, i) => {
    dot.toggleAttribute('on', i < f.completed);
    dot.toggleAttribute('now', v.phase === 'work' && i === f.completed);
  });
  if (w.main) swap(win, parts.mainText, w.main, { quiet: first });
  parts.main.dataset.action = f.status === 'idle' ? 'start' : 'toggle';
  setLabel(parts.main, w.main ?? '');
  setLabel(parts.skip, v.phase === 'work' ? t('Saltar al descanso', 'Skip to the break') : t('Saltar el descanso', 'Skip the break'));
  // Saltar no sale parado ni con el trabajo esperando (sería lo mismo que empezar); reiniciar, parado tampoco.
  pomo.toggleAttribute('can-skip', f.status !== 'idle' && !(f.status === 'done' && v.next === 'work'));
  pomo.toggleAttribute('can-reset', f.status !== 'idle');
  setLabel(parts.ring, w.ring);
  if (f.status === 'done') setLabel(parts.go, `${t('Empezar', 'Start')}: ${w.call.toLowerCase()}`);

  // Los anchos (para que la forma cambie con transición: de «auto» no se anima). Escondido (la web ampliada), no
  // se mide: vale el de antes.
  const layer = f.status === 'done' ? parts.done : parts.now;
  const width = layer.offsetWidth;
  if (width) {
    const closed = Math.ceil(width + RING + PAD);
    const open = Math.max(CARD, Math.ceil((f.status === 'done' ? width : parts.head.offsetWidth) + RING + PAD));
    // Al volver de escondido, llega ya con su forma (no se estira desde la de antes, con el texto recortado).
    if (st.unmeasured) pomo.style.transition = 'none';
    pomo.style.setProperty('--zp-w', `${closed}px`);
    pomo.style.setProperty('--zp-w-open', `${open}px`);
    pomo.style.setProperty('--zp-h-open', `${32 + Math.ceil(parts.card.scrollHeight)}px`);
    if (st.unmeasured) { pomo.getBoundingClientRect(); pomo.style.removeProperty('transition'); st.unmeasured = false; }
  } else st.unmeasured = true;

  // Al terminar: la onda de luz sale del aro mientras se cierra y la ✓ se dibuja (en CSS).
  if (changed && f.status === 'done') ripple(win, st, 180);
  if (changed) GlassPane.kick(win, 900);
  st.painted = { status: f.status, phase: v.phase, progress: f.progress };
}

// ---------------------------------------------------------------- los avisos al acabar

/** Una fase acaba de terminar (no saltada): la isla lo dice (y al pulsarla empieza lo siguiente), y una vez para
 *  todas las ventanas, el toque y la barra de tareas. Los trabajos terminados cuentan en las estadísticas. */
function announce(win, st, v) {
  const t = st.host.t, now = clock.now(), p = st.p;
  const workEnded = v.phase === 'waiting' ? v.next !== 'work' : v.phase === 'short' || v.phase === 'long';
  const isFresh = fresh(v, { since: st.since, now });
  if (workEnded && v.endedAt >= st.since && counted !== v.endedAt) {
    counted = v.endedAt;
    // Si sube un logro (el primer pomodoro…), su aviso en la isla taparía este: va después.
    if (isFresh) later(() => sumar('pomos'), ALERT + 300);
    else sumar('pomos');
  }
  if (!isFresh) return;
  const minutes = Math.round(v.total / 60_000);
  const go = () => { if (state.get(win) === st) act(st, 'start'); };
  if (v.phase === 'waiting' && v.next !== 'work') {
    const rest = v.next === 'long' ? t(`descanso largo de ${minutes} min`, `${minutes} min long break`) : t(`descanso de ${minutes} min`, `${minutes} min break`);
    st.island?.alert(t('Trabajo terminado', 'Work done'), t(`pulsa para empezar el ${rest}`, `click to start the ${rest}`), ALERT, 'break', { action: go });
  } else if (v.phase === 'short' || v.phase === 'long') {
    st.island?.alert(`${v.phase === 'long' ? t('Descanso largo', 'Long break') : t('Descanso', 'Break')} ${t('de', 'of')} ${minutes} min`,
      t('levántate, mira lejos, bebe agua', 'stand up, look far away, drink some water'), ALERT, 'break');
  } else {
    st.island?.alert(t('Descanso terminado', 'Break over'), t(`pulsa para seguir con el trabajo ${v.cycle} de ${v.every}`, `click to go on with work ${v.cycle} of ${v.every}`), ALERT, 'resume', { action: go });
  }
  if (announced === v.endedAt) return;
  announced = v.endedAt;
  // La ventana que se usó la última, si es de Zero; si no, esta. Si ya está delante, Windows no hace nada.
  const recent = Services.wm.getMostRecentWindow('navigator:browser');
  const target = recent && state.has(recent) ? recent : win;
  if (Services.focus.activeWindow !== target) { try { signals.attention(target); } catch { /* sin barra de tareas */ } }
  if (p.sound()) { try { signals.sound(target, workEnded ? 'work' : 'rest', volumeOf(st.host)); } catch { /* sin audio */ } }
}

// ---------------------------------------------------------------- el descanso estricto

function buildBreak(win, st, v) {
  const doc = win.document, t = st.host.t;
  const hold = el(doc, 'button', { type: 'button', class: 'zero-hold' }, [
    el(doc, 'span', { class: 'zero-hold-fill', 'aria-hidden': 'true' }),
    el(doc, 'span', { class: 'zero-hold-text' }, [t('Mantén para saltar', 'Hold to skip')]),
  ]);
  st.brk = el(doc, 'section', { id: 'zero-break', role: 'dialog', 'aria-label': t('Descanso', 'Break') }, [
    el(doc, 'div', { class: 'zero-break-panel' }, [
      el(doc, 'div', { class: 'zero-break-time' }),
      el(doc, 'div', { class: 'zero-breath', 'aria-hidden': 'true' }),
      el(doc, 'div', { class: 'zero-break-cue', 'aria-live': 'polite' }),
      el(doc, 'div', { class: 'zero-break-hint' }),
      hold,
    ]),
  ]);
  st.brk.dataset.guide = guideFor(st.p, v.cycle);
  doc.body.append(st.brk);
  // Mantener 1,5 s salta; soltar antes, no. Con el ratón o con Intro/espacio.
  let timer = 0;
  const begin = () => { if (timer) return; hold.classList.add('holding'); timer = win.setTimeout(() => { timer = 0; act(st, 'skip'); }, HOLD); };
  const cancel = () => { hold.classList.remove('holding'); win.clearTimeout(timer); timer = 0; };
  hold.addEventListener('pointerdown', event => { hold.setPointerCapture?.(event.pointerId); begin(); });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) hold.addEventListener(type, cancel);
  hold.addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) { event.preventDefault(); begin(); } });
  hold.addEventListener('keyup', event => { if (event.key === 'Enter' || event.key === ' ') cancel(); });
  st.dropBreakTimer = cancel;
  GlassPane.attach(st.brk, win, st.host);
  // Para las piezas que tapan la web (el silencio): ahora tapa el descanso.
  win.dispatchEvent(new win.CustomEvent('zero-break-change'));
  // La respiración, a compás con el reloj desde que empezó el descanso.
  const elapsed = v.total - v.left;
  st.brk.querySelector('.zero-breath').style.animationDelay = `-${elapsed % (BREATH.in + BREATH.out)}ms`;
  win.setTimeout(() => hold.focus(), 0);
}

function paintBreak(win, st, v) {
  const t = st.host.t, brk = st.brk;
  const elapsed = v.total - v.left;
  brk.querySelector('.zero-break-time').textContent = `${v.phase === 'long' ? t('Descanso largo', 'Long break') : t('Descanso', 'Break')} · ${clockText(v.left)}`;
  let cue, hint;
  if (brk.dataset.guide === 'stretch') {
    const step = Math.floor(elapsed / STRETCH_STEP) % STRETCHES.length;
    cue = t(...STRETCHES[step]);
    hint = `${t('Paso', 'Step')} ${step + 1} ${t('de', 'of')} ${STRETCHES.length} · ${Math.ceil((STRETCH_STEP - elapsed % STRETCH_STEP) / 1000)} s`;
  } else {
    cue = elapsed % (BREATH.in + BREATH.out) < BREATH.in ? t('Inspira…', 'Breathe in…') : t('Suelta…', 'Breathe out…');
    hint = t('4 segundos dentro · 6 fuera', '4 seconds in · 6 out');
  }
  // La guía cambia fundiéndose, despacio (es un descanso).
  const cueNode = brk.querySelector('.zero-break-cue');
  if (cueNode.textContent !== cue) {
    const first = !cueNode.textContent;
    cueNode.textContent = cue;
    if (!first && !still(win)) cueNode.animate([{ opacity: 0, filter: 'blur(3px)' }, { opacity: 1, filter: 'blur(0px)' }], { duration: 700, easing: SOFT });
  }
  brk.querySelector('.zero-break-hint').textContent = hint;
}

/** El cristal del descanso se va fundiéndose (antes desaparecía de golpe); las demás piezas se enteran cuando ya
 *  no está. */
function dropBreak(st, win = null) {
  if (!st.brk) return;
  const brk = st.brk;
  st.brk = null;
  st.dropBreakTimer?.();
  const owner = win ?? brk.documentGlobal ?? brk.ownerGlobal; // Gecko 157 llama documentGlobal a ownerGlobal
  const gone = () => {
    GlassPane.detach(brk);
    brk.remove();
    try { owner?.dispatchEvent(new owner.CustomEvent('zero-break-change')); } catch { /* ventana cerrándose */ }
  };
  if (!win || still(win)) { gone(); return; }
  brk.style.pointerEvents = 'none';
  brk.animate([
    { opacity: 1, filter: 'blur(0px)' },
    { opacity: 0, filter: 'blur(6px)' },
  ], { duration: 460, easing: SOFT, fill: 'forwards' }).finished.then(gone, gone);
}

// ---------------------------------------------------------------- cada segundo

function update(win, st) {
  const p = st.p;
  const root = win.document.documentElement;
  if (!p.on()) {
    dropPomo(st, st.ready ? win : null);
    dropBreak(st, st.ready ? win : null);
    root.removeAttribute('zero-pomo-done');
    st.painted = null;
    return;
  }
  let entering = false;
  if (!st.pomo && st.leaving) { revivePomo(win, st); st.painted = null; entering = true; }
  else if (!st.pomo) { buildPomo(win, st); st.painted = null; entering = st.ready; }
  const v = view(p.saved(), p.preset(), clock.now());
  paintPomo(win, st, v);
  if (entering) enterPomo(win, st);
  // Terminado: con la web ampliada (donde el reloj no sale), el tirador de arriba se enciende de su color.
  if (v.phase === 'waiting') root.setAttribute('zero-pomo-done', v.next === 'work' ? 'rest' : 'work');
  else root.removeAttribute('zero-pomo-done');
  // Los avisos, una vez por final, solo de lo que acaba mientras se mira (no al abrir la ventana).
  if (v.endedAt !== null && v.endedAt !== st.seenEnd) { st.seenEnd = v.endedAt; announce(win, st, v); }
  // El descanso estricto: mientras dura, en todas las ventanas en Zero.
  const strict = p.strict() && v.running && (v.phase === 'short' || v.phase === 'long');
  if (strict && !st.brk) buildBreak(win, st, v);
  if (!strict) dropBreak(st, win);
  if (st.brk) paintBreak(win, st, v);
}

export function attach(win, ctx) {
  const { host } = ctx;
  if (!host?.prefs) return;
  const st = { host, p: prefs(host), island: ctx.island, pomo: null, parts: null, leaving: null, ready: false, brk: null, painted: null,
    since: clock.now(), seenEnd: null, cleanups: [] };
  state.set(win, st);
  ctx.settings?.add(section(win, host));
  const refresh = () => { if (state.get(win) === st) update(win, st); };
  const observer = { observe: refresh };
  for (const key of ['pomodoro', 'pomodoroState', 'pomodoroPreset', 'pomodoroBreak', 'pomodoroGuide']) {
    host.prefs.addObserver(st.p.name(key), observer);
    st.cleanups.push(() => host.prefs.removeObserver(st.p.name(key), observer));
  }
  // Cambiar entre suave y estricto mientras se trabaja decide qué pasa al acabar ese trabajo. (Escribe solo si
  // cambia algo: las demás ventanas escriben lo mismo y Gecko no avisa de nuevo.)
  const strictness = { observe: () => {
    if (state.get(win) !== st || !st.p.on()) return;
    const now = clock.now(), saved = st.p.saved(), next = withAuto(saved, st.p.preset(), now, st.p.strict());
    if (JSON.stringify(next) !== JSON.stringify(normalize(saved, st.p.preset(), now))) st.p.save(next);
  } };
  host.prefs.addObserver(st.p.name('pomodoroBreak'), strictness);
  st.cleanups.push(() => host.prefs.removeObserver(st.p.name('pomodoroBreak'), strictness));
  // Al salir de la web ampliada (donde no está), se mide enseguida, sin esperar al siguiente segundo.
  const root = win.document.documentElement;
  const unhidden = new win.MutationObserver(() => { if (!root.hasAttribute('zero-full')) win.requestAnimationFrame(refresh); });
  unhidden.observe(root, { attributes: true, attributeFilter: ['zero-full'] });
  st.cleanups.push(() => unhidden.disconnect());
  // Cada segundo, solo mientras el pomodoro está encendido: apagado (como viene de serie) no despierta a nadie.
  const tick = () => {
    const on = st.p.on();
    if (on && !st.timer) st.timer = win.setInterval(refresh, 1000);
    else if (!on && st.timer) { win.clearInterval(st.timer); st.timer = 0; }
  };
  const ticking = { observe: tick };
  host.prefs.addObserver(st.p.name('pomodoro'), ticking);
  st.cleanups.push(() => { host.prefs.removeObserver(st.p.name('pomodoro'), ticking); if (st.timer) win.clearInterval(st.timer); win.clearTimeout(st.openTimer); });
  tick();
  // Lo que ya estaba terminado al abrir la ventana no se vuelve a avisar.
  if (st.p.on()) st.seenEnd = view(st.p.saved(), st.p.preset(), clock.now()).endedAt;
  update(win, st);
  // Desde aquí, encenderlo o apagarlo se anima (al entrar en Zero, el reloj llega con las demás piezas).
  st.ready = true;
}

export function detach(win) {
  const st = state.get(win);
  if (!st) return;
  state.delete(win);
  for (const undo of st.cleanups.reverse()) { try { undo(); } catch { /* ya no estaba */ } }
  dropPomo(st);
  if (st.leaving) { GlassPane.detach(st.leaving); st.leaving.remove(); st.leaving = null; }
  dropBreak(st);
  win.document.documentElement.removeAttribute('zero-pomo-done');
}

/** Para las pruebas: lo que enseña el reloj de una ventana. */
export const Pomodoro = {
  debug(win) {
    const st = state.get(win);
    if (!st?.pomo) return null;
    const pomo = st.pomo;
    return {
      status: pomo.getAttribute('status'), tone: pomo.getAttribute('tone'), phase: pomo.getAttribute('phase'), open: pomo.hasAttribute('open'),
      tag: st.parts.tag.textContent, minutes: st.parts.num.textContent, call: st.parts.call.textContent, title: st.parts.title.textContent,
      big: st.parts.big.textContent, note: st.parts.note.textContent, ring: st.parts.ring.getAttribute('aria-label'),
      breakShown: !!st.brk, seenEnd: st.seenEnd,
    };
  },
};
