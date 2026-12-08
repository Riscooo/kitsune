import assert from 'node:assert/strict'
import test from 'node:test'
import { PRESETS, initial, start, pause, resume, skip, reset, toggle, view, normalize, withAuto, face, fresh, clockText } from '../zero/modules/zero-pomodoro.mjs'

const MIN = 60_000
const p = PRESETS['25']

test('there are three presets, and each long break is three short ones every four works', () => {
  assert.deepEqual(Object.keys(PRESETS), ['25', '50', '90'])
  assert.deepEqual(PRESETS['25'], { work: 25, short: 5, long: 15, every: 4 })
  assert.deepEqual(PRESETS['50'], { work: 50, short: 10, long: 30, every: 4 })
  assert.deepEqual(PRESETS['90'], { work: 90, short: 15, long: 45, every: 4 })
})

test('it starts idle, and starting gives 25:00 of work, the first of four', () => {
  const idle = view(initial(), p, 0)
  assert.equal(idle.phase, 'idle')
  assert.equal(idle.running, false)
  assert.equal(idle.paused, false)
  assert.equal(idle.left, 25 * MIN)
  const s = start(initial(), p, 1000)
  assert.deepEqual(view(s, p, 1000), {
    phase: 'work', running: true, paused: false, left: 25 * MIN, total: 25 * MIN, cycle: 1, every: 4, ending: false,
    next: 'short', endedAt: null, completed: 0,
  })
  assert.equal(view(s, p, 1000 + 10 * MIN).left, 15 * MIN)
})

test('when the work ends it waits, finished, until the break is started (Risco, 08-12)', () => {
  const s = start(initial(), p, 0)
  const v = view(s, p, 25 * MIN + 1000)
  assert.equal(v.phase, 'waiting')
  assert.equal(v.next, 'short')
  assert.equal(v.endedAt, 25 * MIN)
  assert.equal(v.running, false)
  assert.equal(v.paused, false)
  assert.equal(v.cycle, 1)
  assert.equal(v.completed, 1)
  // Lo que se enseña es lo que viene: un descanso de 5 min.
  assert.equal(v.total, 5 * MIN)
  assert.equal(v.left, 5 * MIN)
  // Media hora después sigue esperando: no se ha gastado.
  assert.equal(view(s, p, 60 * MIN).phase, 'waiting')
  assert.equal(view(s, p, 60 * MIN).left, 5 * MIN)
  // Al empezarlo corre desde ese momento.
  const rest = start(normalize(s, p, 40 * MIN), p, 40 * MIN)
  assert.equal(view(rest, p, 42 * MIN).phase, 'short')
  assert.equal(view(rest, p, 42 * MIN).left, 3 * MIN)
  assert.equal(view(rest, p, 42 * MIN).endedAt, null)
})

test('with the strict break, the break starts on its own when the work ends', () => {
  const s = start(initial(), p, 0, { auto: true })
  assert.equal(s.auto, true)
  const v = view(s, p, 26 * MIN)
  assert.equal(v.phase, 'short')
  assert.equal(v.running, true)
  assert.equal(v.left, 4 * MIN)
  assert.equal(v.endedAt, 25 * MIN)
  // Y al acabar el descanso, espera el trabajo siguiente.
  const after = view(s, p, 31 * MIN)
  assert.deepEqual([after.phase, after.next, after.cycle, after.endedAt, after.completed], ['waiting', 'work', 2, 30 * MIN, 1])
})

test('changing between gentle and strict while working decides what happens at the end', () => {
  const s = start(initial(), p, 0)
  assert.equal(view(withAuto(s, p, 5 * MIN, true), p, 26 * MIN).phase, 'short')
  assert.equal(view(withAuto(withAuto(s, p, 5 * MIN, true), p, 6 * MIN, false), p, 26 * MIN).phase, 'waiting')
  // Fuera del trabajo no cambia nada.
  assert.deepEqual(withAuto(initial(), p, 0, true), initial())
})

test('after the fourth work comes a long break, and after it the first work again', () => {
  let s = start(initial(), p, 0)
  let now = 0
  for (let cycle = 1; cycle <= 4; cycle++) {
    assert.equal(view(s, p, now).cycle, cycle)
    assert.equal(view(s, p, now).completed, cycle - 1)
    now += 25 * MIN
    const done = view(s, p, now)
    assert.equal(done.next, cycle === 4 ? 'long' : 'short')
    assert.equal(done.completed, cycle)
    s = start(normalize(s, p, now), p, now)
    now += done.total
    const back = view(s, p, now)
    assert.equal(back.phase, 'waiting')
    assert.equal(back.next, 'work')
    assert.equal(back.cycle, cycle === 4 ? 1 : cycle + 1)
    s = toggle(normalize(s, p, now), p, now)
    assert.equal(view(s, p, now).phase, 'work')
  }
  assert.equal(view(s, p, now).cycle, 1)
  assert.equal(view(s, p, now).completed, 0)
})

test('pausing freezes what is left, and resuming keeps it', () => {
  let s = start(initial(), p, 0)
  s = pause(s, p, 10 * MIN)
  const paused = view(s, p, 50 * MIN)
  assert.deepEqual([paused.left, paused.running, paused.paused, paused.phase], [15 * MIN, false, true, 'work'])
  s = resume(s, p, 60 * MIN)
  assert.equal(view(s, p, 65 * MIN).left, 10 * MIN)
  assert.equal(view(toggle(s, p, 65 * MIN), p, 99 * MIN).left, 10 * MIN)
  // El estricto se conserva al pausar y seguir.
  const strict = resume(pause(start(initial(), p, 0, { auto: true }), p, MIN), p, 2 * MIN)
  assert.equal(strict.auto, true)
})

test('skipping goes to the next thing, running; reset goes back to idle', () => {
  let s = start(initial(), p, 0)
  s = skip(s, p, 5 * MIN)
  assert.deepEqual([view(s, p, 5 * MIN).phase, view(s, p, 5 * MIN).running, view(s, p, 5 * MIN).left], ['short', true, 5 * MIN])
  // Saltar el descanso: a trabajar, el siguiente.
  s = skip(s, p, 6 * MIN)
  assert.deepEqual([view(s, p, 6 * MIN).phase, view(s, p, 6 * MIN).running, view(s, p, 6 * MIN).cycle], ['work', true, 2])
  // Terminado el trabajo, saltar el descanso que espera también lleva al siguiente trabajo.
  const done = normalize(s, p, 40 * MIN)
  assert.equal(done.next, 'short')
  const skipped = skip(done, p, 40 * MIN, { auto: true })
  assert.deepEqual([skipped.phase, skipped.cycle, skipped.startedAt, skipped.auto], ['work', 3, 40 * MIN, true])
  // Parado o tras un descanso, saltar es empezar.
  assert.equal(view(skip(initial(), p, 0), p, 0).phase, 'work')
  assert.equal(view(reset(), p, 0).phase, 'idle')
})

test('toggling: start what waits, pause what runs, resume what is paused', () => {
  const s = start(initial(), p, 0)
  const waitingBreak = normalize(s, p, 30 * MIN)
  assert.equal(view(toggle(waitingBreak, p, 30 * MIN), p, 30 * MIN).phase, 'short')
  assert.equal(view(toggle(s, p, MIN), p, MIN).paused, true)
  assert.equal(view(toggle(toggle(s, p, MIN), p, 2 * MIN), p, 2 * MIN).running, true)
})

test('the last minute of work is «ending», and a broken saved state goes back to idle', () => {
  const s = start(initial(), p, 0)
  assert.equal(view(s, p, 24 * MIN).ending, true)
  assert.equal(view(s, p, 23 * MIN).ending, false)
  for (const broken of [null, 'x', { phase: 'nope' }, { phase: 'work', startedAt: 'mañana' }]) {
    assert.equal(view(broken, p, 0).phase, 'idle')
  }
  // Un «waiting» guardado por la versión de antes (sin next) es el de después del descanso.
  const old = view({ phase: 'waiting', cycle: 3, startedAt: null, pausedLeft: null }, p, 0)
  assert.deepEqual([old.phase, old.next, old.cycle, old.endedAt, old.left], ['waiting', 'work', 3, null, 25 * MIN])
  // Lo que no se entiende de lo nuevo se ignora.
  const odd = view({ phase: 'waiting', cycle: 2, next: 'siesta', endedAt: 'ayer' }, p, 0)
  assert.deepEqual([odd.next, odd.endedAt], ['work', null])
  assert.equal(normalize({ phase: 'work', cycle: 1, startedAt: 0, auto: 'sí' }, p, 0).auto, undefined)
})

test('the face says the state at a glance: idle, running, paused, done, with its colour and minutes', () => {
  const idle = face(view(initial(), p, 0))
  assert.deepEqual([idle.status, idle.tone, idle.minutes, idle.progress, idle.clock], ['idle', 'work', 25, 0, '25:00'])
  const s = start(initial(), p, 0)
  const running = face(view(s, p, 6 * MIN + 18_000))
  assert.deepEqual([running.status, running.tone, running.minutes, running.clock], ['running', 'work', 19, '18:42'])
  assert.ok(Math.abs(running.progress - (6.3 / 25)) < 1e-9)
  const paused = face(view(pause(s, p, 10 * MIN), p, 20 * MIN))
  assert.deepEqual([paused.status, paused.minutes], ['paused', 15])
  // Terminado el trabajo: el aro cerrado y melocotón, y lo que viene, menta.
  const done = face(view(s, p, 25 * MIN))
  assert.deepEqual([done.status, done.tone, done.nextTone, done.minutes, done.progress, done.completed], ['done', 'work', 'rest', 5, 1, 1])
  const rest = face(view(start(normalize(s, p, 25 * MIN), p, 25 * MIN), p, 26 * MIN))
  assert.deepEqual([rest.status, rest.tone, rest.nextTone, rest.minutes], ['running', 'rest', 'work', 4])
  const afterRest = face(view(start(normalize(s, p, 25 * MIN), p, 25 * MIN), p, 31 * MIN))
  assert.deepEqual([afterRest.status, afterRest.tone, afterRest.nextTone, afterRest.minutes], ['done', 'rest', 'work', 25])
  // El último segundo sigue diciendo «1 min», nunca «0 min».
  assert.equal(face(view(s, p, 25 * MIN - 400)).minutes, 1)
  assert.equal(face(view(s, p, 25 * MIN - 400)).clock, '0:01')
  assert.equal(clockText(0), '0:00')
})

test('an end is announced only if it just happened with the window open', () => {
  const s = start(initial(), p, 0)
  const v = view(s, p, 25 * MIN + 2000)
  assert.equal(fresh(v, { since: 0, now: 25 * MIN + 2000 }), true)
  // Abrir la ventana después del final: no suena.
  assert.equal(fresh(v, { since: 25 * MIN + 1000, now: 25 * MIN + 2000 }), false)
  // Horas después (el equipo dormido): tampoco.
  assert.equal(fresh(view(s, p, 3 * 60 * MIN), { since: 0, now: 3 * 60 * MIN }), false)
  // Lo que no ha acabado, ni lo que se ha saltado, no avisa.
  assert.equal(fresh(view(s, p, MIN), { since: 0, now: MIN }), false)
  assert.equal(fresh(view(skip(s, p, MIN), p, MIN), { since: 0, now: MIN }), false)
})
