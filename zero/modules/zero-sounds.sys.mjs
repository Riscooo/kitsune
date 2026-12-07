/* Kitsune Zero · los sonidos: grabaciones reales CC0 mezcladas por capas.
 *
 * Opcionales y apagados de serie (ajuste «sounds»). Encendidos, en los ajustes sale un nivel por
 * capa (lluvia, bosque, cafetería, olas, fuego y río) y «Se paran en el descanso». Suenan una sola vez
 * aunque haya varias ventanas en Zero: el audio vive en una de ellas y, si se cierra, pasa a otra.
 * Cada capa entra y sale con un fundido de unos segundos (nada salta) y solo se carga si suena.
 *
 * Estudiando, además, a mano (Risco, 07-12: «en el modo estudio, los sonidos ambientales aún más accesibles, más claro para
 * ese modo»): una pastilla en la columna, debajo de los modos, abre «Sonidos de fondo»: ponerlos o pararlos, el nivel de cada
 * uno y si se paran en el descanso. Son los mismos ajustes de siempre: lo que se cambia ahí, se ve aquí y al revés.
 */
import { LAYERS, parseLevels, gains } from './zero-sounds.mjs';
import { PRESETS, view } from './zero-pomodoro.mjs';
import { clock } from './zero-pomodoro.sys.mjs';
import { prefName, PREFS } from './zero-config.sys.mjs';

const HTML = 'http://www.w3.org/1999/xhtml';
const RAMP = 0.6;               // s (constante de tiempo del fundido: llega en unos 3 s)
const windows = new Set();      // ventanas en Zero con la pieza puesta
const state = new WeakMap();    // ventana → { host, p, timer, cleanups }

// ---------------------------------------------------------------- el audio (uno para todas)

const audio = { win: null, ctx: null, master: null, layers: new Map(), target: {} };

const NAMES = { lluvia: ['Lluvia', 'Rain'], bosque: ['Bosque', 'Forest'], cafeteria: ['Cafetería', 'Café'], olas: ['Olas', 'Waves'], fuego: ['Fuego', 'Fire'], rio: ['Río', 'River'] };

function ensureAudio(win) {
  if (audio.ctx && audio.win === win) return audio.ctx;
  closeAudio();
  audio.win = win;
  audio.ctx = new win.AudioContext({ latencyHint: 'playback' });
  audio.master = audio.ctx.createGain();
  audio.master.connect(audio.ctx.destination);
  return audio.ctx;
}

function closeAudio() {
  for (const layer of audio.layers.values()) { try { layer.source?.stop(); } catch { /* ya parado */ } }
  audio.layers.clear();
  try { audio.ctx?.close(); } catch { /* ya cerrado */ }
  audio.ctx = null; audio.master = null; audio.win = null;
}

async function load(win, layer) {
  const response = await win.fetch(layer.file);
  return audio.ctx.decodeAudioData(await response.arrayBuffer());
}

/** Una capa: su grabación en bucle, empezando en un punto al azar, con su ganancia (de 0). */
function ensureLayer(win, layer) {
  if (audio.layers.has(layer.id)) return audio.layers.get(layer.id);
  const entry = { gain: audio.ctx.createGain(), source: null, ready: false };
  entry.gain.gain.value = 0;
  entry.gain.connect(audio.master);
  audio.layers.set(layer.id, entry);
  load(win, layer).then(buffer => {
    if (audio.layers.get(layer.id) !== entry) return;
    entry.source = audio.ctx.createBufferSource();
    entry.source.buffer = buffer;
    entry.source.loop = true;
    entry.source.connect(entry.gain);
    entry.source.start(0, Math.random() * buffer.duration);
    entry.ready = true;
    apply();
  }).catch(() => { audio.layers.delete(layer.id); });
  return entry;
}

/** Lleva cada capa a su ganancia, despacio; las que callan del todo se sueltan al rato. */
function apply() {
  if (!audio.ctx) return;
  const now = audio.ctx.currentTime;
  let any = false;
  for (const layer of LAYERS) {
    const target = audio.target[layer.id] ?? 0;
    if (target > 0) {
      any = true;
      const entry = ensureLayer(audio.win, layer);
      if (entry.ready) entry.gain.gain.setTargetAtTime(target, now, RAMP);
    } else if (audio.layers.has(layer.id)) {
      audio.layers.get(layer.id).gain.gain.setTargetAtTime(0, now, RAMP);
    }
  }
  if (any && audio.ctx.state === 'suspended') audio.ctx.resume().catch(() => {});
  // Todo callado: el contexto se suspende cuando ya no se oye nada (no gasta).
  if (!any) suspendWhenSilent(audio.ctx, 4000);
}

/** Suspende el contexto cuando el fundido ha llegado de verdad a cero. Mirarlo, no suponerlo: con
 *  carga, el reloj del audio va por detrás del de la pared, y suspender antes corta en seco (un
 *  chasquido) y deja la ganancia a medias. */
function suspendWhenSilent(ctx, wait) {
  audio.win?.setTimeout(() => {
    if (audio.ctx !== ctx || Object.values(audio.target).some(v => v > 0)) return;
    if ([...audio.layers.values()].every(entry => entry.gain.gain.value < 0.002)) ctx.suspend().catch(() => {});
    else suspendWhenSilent(ctx, 1000);
  }, wait);
}

// ---------------------------------------------------------------- los ajustes

function prefs(host) {
  const name = key => prefName(host.prefix, PREFS[key]);
  const bool = (key, fallback) => { try { return host.prefs.getBoolPref(name(key), fallback); } catch { return fallback; } };
  const text = (key, fallback) => { try { return host.prefs.getStringPref(name(key), fallback); } catch { return fallback; } };
  return {
    name,
    on: () => bool('sounds', false),
    setOn: value => host.prefs.setBoolPref(name('sounds'), !!value),
    pause: () => bool('soundsPause', true),
    setPause: value => host.prefs.setBoolPref(name('soundsPause'), !!value),
    levels: () => parseLevels(text('soundsLevels', '{"lluvia":0.5}')),
    setLevel: (id, value) => host.prefs.setStringPref(name('soundsLevels'), JSON.stringify({ ...parseLevels(text('soundsLevels', '{"lluvia":0.5}')), [id]: value })),
    phase: () => {
      if (!bool('pomodoro', false)) return 'idle';
      let saved = null;
      try { saved = JSON.parse(text('pomodoroState', '') || 'null'); } catch { /* sin reloj */ }
      return view(saved, PRESETS[text('pomodoroPreset', '25')] ?? PRESETS['25'], clock.now()).phase;
    },
  };
}

function section(host) {
  const p = prefs(host), t = host.t;
  const watch = keys => fn => {
    const observer = { observe: () => fn() };
    for (const key of keys) host.prefs.addObserver(p.name(key), observer);
    return () => { for (const key of keys) host.prefs.removeObserver(p.name(key), observer); };
  };
  return {
    id: 'sounds',
    watch: watch(['sounds']),
    rows: [
      {
        kind: 'switch', id: PREFS.sounds, label: t('Sonidos', 'Sounds'),
        detail: t('Grabaciones reales, con licencia CC0, mezcladas a tu gusto', 'Real recordings, CC0 licensed, mixed to taste'),
        get: p.on, set: value => host.prefs.setBoolPref(p.name('sounds'), value), watch: watch(['sounds']),
      },
      ...LAYERS.map(layer => ({
        kind: 'slider', id: `sounds.${layer.id}`, label: t(...NAMES[layer.id]),
        get: () => p.levels()[layer.id], set: value => p.setLevel(layer.id, value),
        watch: watch(['soundsLevels']), when: p.on,
      })),
      {
        kind: 'switch', id: PREFS.soundsPause, label: t('Se paran en el descanso', 'Pause during breaks'),
        get: p.pause, set: value => host.prefs.setBoolPref(p.name('soundsPause'), value), watch: watch(['soundsPause']), when: p.on,
      },
    ],
  };
}

// ---------------------------------------------------------------- a mano, estudiando

const el = (doc, tag, attributes = {}, children = []) => {
  const node = doc.createElementNS(HTML, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  node.append(...children);
  return node;
};

/** La pastilla (debajo de los modos) y su panel. Se ven solo estudiando (zero.css, con [zero-estudio]). */
function buildPill(win, st) {
  const doc = win.document, dock = doc.getElementById('zero-dock');
  if (!dock) return;
  const t = st.host.t ?? (es => es), p = st.p, titulo = t('Sonidos de fondo', 'Background sounds');
  st.boton = el(doc, 'button', { type: 'button', class: 'zero-ambiente-boton', title: titulo, 'aria-label': titulo, 'aria-expanded': 'false', 'aria-controls': 'zero-ambiente' },
    [el(doc, 'span', { class: 'zero-ambiente-icono', 'aria-hidden': 'true' })]);
  st.pill = el(doc, 'div', { id: 'zero-ambiente-pill', class: 'zero-pill', role: 'group', 'aria-label': titulo }, [st.boton]);
  const modos = doc.getElementById('zero-mode');
  if (modos?.parentNode === dock) modos.after(st.pill); else dock.append(st.pill);

  st.poner = el(doc, 'button', { type: 'button', class: 'za-poner', 'aria-pressed': 'false' });
  st.niveles = new Map();
  const filas = LAYERS.map(layer => {
    const nombre = t(...NAMES[layer.id]);
    const slider = el(doc, 'input', { type: 'range', class: 'zero-slider', min: '0', max: '100', step: '1', 'aria-label': nombre });
    // Mover una barra es querer oírla: si estaban parados, se ponen.
    slider.addEventListener('input', () => { const v = Number(slider.value) / 100; p.setLevel(layer.id, v); if (v > 0 && !p.on()) p.setOn(true); });
    st.niveles.set(layer.id, slider);
    return el(doc, 'label', { class: 'za-capa', 'data-capa': layer.id }, [el(doc, 'span', { class: 'za-nombre' }, [nombre]), slider]);
  });
  st.pausa = el(doc, 'button', { type: 'button', class: 'zero-switch', role: 'switch', 'aria-checked': 'false', 'aria-label': t('Se paran en el descanso', 'Pause during breaks') });
  st.panel = el(doc, 'section', { id: 'zero-ambiente', role: 'dialog', 'aria-label': titulo }, [
    el(doc, 'header', {}, [el(doc, 'h4', {}, [titulo]), st.poner]),
    el(doc, 'div', { class: 'za-capas', role: 'group', 'aria-label': t('Cuánto suena cada uno', 'How loud each one is') }, filas),
    el(doc, 'div', { class: 'za-descanso' }, [el(doc, 'span', {}, [t('Se paran en el descanso', 'Pause during breaks')]), st.pausa]),
  ]);
  doc.body.append(st.panel);

  st.boton.addEventListener('click', () => { if (st.panel.hasAttribute('open')) closePanel(st); else openPanel(win, st); });
  st.poner.addEventListener('click', () => {
    if (p.on()) { p.setOn(false); return; }
    // Con todo a cero no sonaría nada: la lluvia, a media barra.
    if (!Object.values(p.levels()).some(v => v > 0)) p.setLevel('lluvia', 0.5);
    p.setOn(true);
  });
  st.pausa.addEventListener('click', () => p.setPause(!p.pause()));
  const listen = (target, type, fn, options) => { target.addEventListener(type, fn, options); st.cleanups.push(() => target.removeEventListener(type, fn, options)); };
  listen(win, 'mousedown', event => { if (st.panel.hasAttribute('open') && !st.panel.contains(event.target) && !st.boton.contains(event.target)) closePanel(st); }, true);
  listen(win, 'keydown', event => { if (event.key === 'Escape' && st.panel.hasAttribute('open')) closePanel(st); }, true);
  listen(win, 'resize', () => { if (st.panel.hasAttribute('open')) placePanel(win, st); });
  // Al salir del estudio, el panel se cierra (la pastilla ya no se ve).
  const modo = new win.MutationObserver(() => { if (!doc.documentElement.hasAttribute('zero-estudio')) closePanel(st); });
  modo.observe(doc.documentElement, { attributes: true, attributeFilter: ['zero-estudio'] });
  st.cleanups.push(() => { modo.disconnect(); st.pill.remove(); st.panel.remove(); });
}

function placePanel(win, st) {
  const r = st.boton.getBoundingClientRect(), dock = win.document.getElementById('zero-dock')?.getBoundingClientRect();
  const height = st.panel.offsetHeight || 300;
  st.panel.style.left = `${Math.round((dock?.right ?? r.right) + 12)}px`;
  st.panel.style.top = `${Math.round(Math.max(12, Math.min(r.top + r.height / 2 - height / 2, win.innerHeight - height - 12)))}px`;
}
function openPanel(win, st) {
  st.panel.setAttribute('open', '');
  st.boton.setAttribute('aria-expanded', 'true');
  paintPill(win, st);
  placePanel(win, st);
  // Para seguir con el teclado; sin el aro, que con el ratón sobra.
  st.poner.focus({ focusVisible: false });
}
function closePanel(st) {
  if (!st.panel?.hasAttribute('open')) return;
  st.panel.removeAttribute('open');
  st.boton.setAttribute('aria-expanded', 'false');
}

function paintPill(win, st) {
  if (!st.pill) return;
  const t = st.host.t ?? (es => es), p = st.p, on = p.on(), levels = p.levels();
  st.boton.toggleAttribute('on', on);
  st.boton.title = `${t('Sonidos de fondo', 'Background sounds')}${on ? ` · ${t('suenan', 'playing')}` : ''}`;
  const texto = on ? t('Parar', 'Stop') : t('Poner', 'Play');
  if (st.poner.textContent !== texto) st.poner.textContent = texto;
  st.poner.setAttribute('aria-pressed', String(on));
  st.poner.toggleAttribute('on', on);
  for (const [id, slider] of st.niveles) {
    // La barra que se está moviendo no se toca.
    if (win.document.activeElement !== slider) slider.value = String(Math.round(levels[id] * 100));
    slider.closest('.za-capa').toggleAttribute('suena', on && levels[id] > 0);
  }
  st.pausa.toggleAttribute('on', p.pause());
  st.pausa.setAttribute('aria-checked', String(p.pause()));
}

// ---------------------------------------------------------------- cada segundo

function update(win, st) {
  const p = st.p;
  audio.target = gains(p.levels(), { on: p.on(), phase: p.phase(), pauseInBreak: p.pause() });
  const wanted = Object.values(audio.target).some(v => v > 0);
  // El audio vive en una ventana; si no hay, en esta.
  if (wanted && !audio.ctx) ensureAudio(win);
  if (audio.win === win) apply();
  paintPill(win, st);
}

export function attach(win, ctx) {
  const { host } = ctx;
  if (!host?.prefs) return;
  const st = { host, p: prefs(host), cleanups: [] };
  state.set(win, st);
  windows.add(win);
  ctx.settings?.add(section(host));
  // En una ventana privada no hay modos (ni estudio): sin pastilla.
  if (!win.PrivateBrowsingUtils?.isWindowPrivate(win)) buildPill(win, st);
  const refresh = () => { if (state.get(win) === st) update(win, st); };
  const observer = { observe: refresh };
  for (const key of ['sounds', 'soundsLevels', 'soundsPause', 'pomodoro', 'pomodoroState']) {
    host.prefs.addObserver(st.p.name(key), observer);
    st.cleanups.push(() => host.prefs.removeObserver(st.p.name(key), observer));
  }
  // Cada segundo, solo mientras los sonidos está encendido: apagado (como viene de serie) no despierta a nadie.
  const tick = () => {
    const on = st.p.on();
    if (on && !st.timer) st.timer = win.setInterval(refresh, 1000);
    else if (!on && st.timer) { win.clearInterval(st.timer); st.timer = 0; }
  };
  const ticking = { observe: tick };
  host.prefs.addObserver(st.p.name('sounds'), ticking);
  st.cleanups.push(() => { host.prefs.removeObserver(st.p.name('sounds'), ticking); if (st.timer) win.clearInterval(st.timer); });
  tick();
  const unload = () => detach(win);
  win.addEventListener('unload', unload, { once: true });
  st.cleanups.push(() => win.removeEventListener('unload', unload));
  update(win, st);
}

export function detach(win) {
  const st = state.get(win);
  if (!st) return;
  state.delete(win);
  windows.delete(win);
  for (const undo of st.cleanups.reverse()) { try { undo(); } catch { /* ya no estaba */ } }
  // Si el audio vivía aquí, pasa a otra ventana en Zero (o se calla).
  if (audio.win === win) {
    closeAudio();
    const next = [...windows][0];
    if (next) update(next, state.get(next));
  }
}

/** Para las pruebas: cómo está el audio, y abrir las seis grabaciones (su duración en segundos). */
export const Sounds = {
  debug: () => ({
    running: audio.ctx?.state === 'running',
    gains: Object.fromEntries([...audio.layers].map(([id, entry]) => [id, entry.gain.gain.value])),
  }),
  async check(win) {
    const ctx = new win.OfflineAudioContext(2, 48000, 48000);
    const out = {};
    for (const layer of LAYERS) {
      const buffer = await ctx.decodeAudioData(await (await win.fetch(layer.file)).arrayBuffer());
      out[layer.id] = Math.round(buffer.duration);
    }
    return out;
  },
};
