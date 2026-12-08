import assert from 'node:assert/strict'
import test from 'node:test'
import {
  stateOf, formatBytes, amountText, leftText, detailOf, progressOf, batchProgress, joinBatch, buttonOf, kindOf, isNews,
} from '../zero/modules/zero-downloads.mjs'

const MB = 1024 * 1024

test('the state of a Gecko download', () => {
  assert.equal(stateOf({ succeeded: true, stopped: true }), 'done')
  assert.equal(stateOf({ stopped: false }), 'downloading')
  assert.equal(stateOf({ stopped: true, canceled: true, hasPartialData: true }), 'paused')
  assert.equal(stateOf({ stopped: true, canceled: true, hasPartialData: false }), 'canceled')
  assert.equal(stateOf({ stopped: true, error: { becauseSourceFailed: true } }), 'failed')
  assert.equal(stateOf({ stopped: true, error: { becauseBlocked: true, becauseBlockedByReputationCheck: true } }), 'blocked')
  assert.equal(stateOf({ stopped: true, error: { becauseBlockedByContentAnalysis: true } }), 'blocked')
  assert.equal(stateOf({ stopped: true, hasBlockedData: true, error: {} }), 'blocked')
})

test('sizes are short and in Spanish (comma), English with a point', () => {
  assert.equal(formatBytes(500), '500 B')
  assert.equal(formatBytes(820 * 1024), '820 KB')
  assert.equal(formatBytes(3.2 * MB), '3,2 MB')
  assert.equal(formatBytes(3 * MB), '3 MB')
  assert.equal(formatBytes(80.4 * MB), '80 MB')
  assert.equal(formatBytes(1.4 * 1024 * MB), '1,4 GB')
  assert.equal(formatBytes(3.2 * MB, 'en'), '3.2 MB')
  assert.equal(formatBytes(-4), '0 B')
  assert.equal(amountText(12.3 * MB, 80 * MB), '12 de 80 MB')
  assert.equal(amountText(3.25 * MB, 8.5 * MB), '3,3 de 8,5 MB')
  assert.equal(amountText(820 * 1024, 80 * MB), '820 KB de 80 MB')
  assert.equal(amountText(12.3 * MB, 80 * MB, 'en'), '12 of 80 MB')
})

test('what is left, in a few words', () => {
  assert.equal(leftText(3), 'quedan 5 s')
  assert.equal(leftText(42), 'quedan 45 s')
  assert.equal(leftText(61), 'quedan 2 min')
  assert.equal(leftText(59.5 * 60), 'quedan 60 min')
  assert.equal(leftText(60), 'queda 1 min')
  assert.equal(leftText(2 * 3600 + 5 * 60), 'quedan 2 h 5 min')
  assert.equal(leftText(3600), 'queda 1 h')
  assert.equal(leftText(90, 'en'), '2 min left')
  assert.equal(leftText(Infinity), '')
  assert.equal(leftText(-1), '')
})

test('the line under the name says how it is going, or what it weighs and where it came from', () => {
  assert.equal(detailOf({ state: 'downloading', current: 12.3 * MB, total: 80 * MB, speed: MB }), '12 de 80 MB · quedan 2 min')
  assert.equal(detailOf({ state: 'downloading', current: 12.3 * MB, total: 80 * MB, speed: 0 }), '12 de 80 MB')
  assert.equal(detailOf({ state: 'downloading', current: 3 * MB, total: 0 }), '3 MB')
  assert.equal(detailOf({ state: 'downloading', current: 0, total: 0 }), 'Empezando')
  assert.equal(detailOf({ state: 'paused', current: 3 * MB, total: 8 * MB }), 'En pausa · 3 de 8 MB')
  assert.equal(detailOf({ state: 'done', current: 80 * MB, total: 80 * MB, host: 'example.com' }), '80 MB · example.com')
  assert.equal(detailOf({ state: 'done', current: 0, total: 0, host: '' }), 'Descargado')
  assert.equal(detailOf({ state: 'done', total: 80 * MB, exists: false }), 'Ya no está en su carpeta')
  assert.equal(detailOf({ state: 'failed' }), 'No se ha podido descargar')
  assert.equal(detailOf({ state: 'blocked' }), 'Bloqueada, puede no ser segura')
  assert.equal(detailOf({ state: 'canceled' }), 'Cancelada')
  assert.equal(detailOf({ state: 'done', total: 2 * MB, host: 'a.org' }, 'en'), '2 MB · a.org')
  // Sin mayúsculas sueltas, sin rayas ni flechas.
  for (const state of ['downloading', 'paused', 'done', 'failed', 'blocked', 'canceled']) {
    const text = detailOf({ state, current: MB, total: 2 * MB, speed: MB, host: 'a.org' })
    assert.doesNotMatch(text, /—|→|[A-ZÁÉÍÓÚ]{2,}(?<!MB|KB|GB)/)
  }
})

test('each ring: done is full, an unknown size spins, a stopped one keeps what it had', () => {
  assert.equal(progressOf({ state: 'done' }), 1)
  assert.equal(progressOf({ state: 'downloading', current: 1, total: 4 }), 0.25)
  assert.equal(progressOf({ state: 'downloading', current: 5, total: 0 }), null)
  assert.equal(progressOf({ state: 'paused', current: 2, total: 4 }), 0.5)
  assert.equal(progressOf({ state: 'failed', current: 2, total: 0 }), 0)
  assert.equal(progressOf({ state: 'downloading', current: 9, total: 4 }), 1)
})

test('the button ring follows the whole batch, by bytes: a download that ends does not make it go back', () => {
  const a = { key: 'a', batch: true, state: 'downloading', current: 50, total: 100 }
  const b = { key: 'b', batch: true, state: 'downloading', current: 10, total: 100 }
  assert.equal(batchProgress([a, b]), 0.3)
  const aDone = { ...a, state: 'done', current: 100 }
  assert.equal(batchProgress([aDone, b]), 0.55)
  assert.ok(batchProgress([aDone, b]) > batchProgress([a, b]))
  // Las que no son de la tanda, las fallidas y las canceladas no cuentan.
  assert.equal(batchProgress([b, { key: 'c', batch: false, state: 'downloading', current: 0, total: 100 }]), 0.1)
  assert.equal(batchProgress([b, { key: 'd', batch: true, state: 'failed', current: 0, total: 100 }]), 0.1)
  assert.equal(batchProgress([b, { key: 'e', batch: true, state: 'downloading', current: 3, total: 0 }]), null)
  assert.equal(batchProgress([]), null)
})

test('a download joins the batch while another is still going; if not, it starts a new one', () => {
  const items = [
    { key: 'a', batch: true, state: 'done' },
    { key: 'b', batch: true, state: 'downloading' },
    { key: 'c', batch: false, state: 'done' },
    { key: 'n', batch: false, state: 'downloading' },
  ]
  assert.deepEqual(joinBatch(items, 'n'), ['a', 'b', 'n'])
  const idle = [{ key: 'a', batch: true, state: 'done' }, { key: 'n', batch: false, state: 'downloading' }]
  assert.deepEqual(joinBatch(idle, 'n'), ['n'])
})

test('the button shows while something downloads or something finished is unseen, and only lingers a while after', () => {
  const going = [{ key: 'a', batch: true, state: 'downloading', current: 1, total: 4 }]
  assert.deepEqual(buttonOf(going), { visible: true, phase: 'active', progress: 0.25, active: 1, news: 0 })
  const done = [{ key: 'a', batch: true, state: 'done', total: 4, seen: false }]
  assert.equal(buttonOf(done).phase, 'done')
  assert.equal(buttonOf(done).progress, 1)
  assert.equal(buttonOf(done).visible, true)
  const seen = [{ ...done[0], seen: true }]
  assert.equal(buttonOf(seen).phase, 'idle')
  assert.equal(buttonOf(seen).visible, false)
  assert.equal(buttonOf(seen, { lingering: true }).visible, true)
  assert.equal(buttonOf(seen, { open: true }).visible, true)
  // Algo que falló y no se ha visto: se queda, y lo dice (sin rueda).
  const failed = [{ key: 'a', state: 'failed', seen: false }, { key: 'b', state: 'done', seen: false }]
  assert.equal(buttonOf(failed).phase, 'failed')
  assert.equal(buttonOf(failed).progress, null)
  // Lo cancelado no se anuncia; lo que espera en pausa, sí, hasta que se ve (no está bajando).
  assert.equal(buttonOf([{ key: 'a', state: 'canceled', seen: false }]).visible, false)
  assert.equal(buttonOf([{ key: 'a', state: 'paused', current: 1, total: 2, batch: true }]).phase, 'paused')
  assert.equal(buttonOf([{ key: 'a', state: 'paused', current: 1, total: 2, batch: true, seen: true }]).visible, false)
  assert.equal(buttonOf([]).visible, false)
  // Bajando gana a lo terminado.
  assert.equal(buttonOf([...going, ...done]).phase, 'active')
})

test('with the web enlarged the button floats alone only while downloading and a moment after', () => {
  const going = [{ key: 'a', batch: true, state: 'downloading', current: 1, total: 4 }]
  const done = [{ key: 'a', batch: true, state: 'done', total: 4, seen: false }]
  assert.equal(buttonOf(going, { floating: true }).visible, true)
  assert.equal(buttonOf(done, { floating: true, moment: true }).visible, true)
  assert.equal(buttonOf(done, { floating: true }).visible, false)
  assert.equal(buttonOf(done, { floating: true }).phase, 'done') // sigue sin ver: vuelve con la isla
  assert.equal(buttonOf(done, { floating: true, open: true }).visible, true)
  assert.equal(buttonOf([{ ...done[0], seen: true }], { floating: true, lingering: true }).visible, false)
})

test('news are what finished and wants a look', () => {
  assert.equal(isNews({ state: 'done' }), true)
  assert.equal(isNews({ state: 'failed' }), true)
  assert.equal(isNews({ state: 'blocked' }), true)
  assert.equal(isNews({ state: 'canceled' }), false)
  assert.equal(isNews({ state: 'downloading' }), false)
})

test('the kind of file, by its extension', () => {
  assert.equal(kindOf('informe.PDF'), 'pdf')
  assert.equal(kindOf('foto.jpeg'), 'image')
  assert.equal(kindOf('clase.mp4'), 'video')
  assert.equal(kindOf('tema.flac'), 'audio')
  assert.equal(kindOf('fuentes.tar.gz'), 'archive')
  assert.equal(kindOf('apuntes.docx'), 'doc')
  assert.equal(kindOf('notas.csv'), 'sheet')
  assert.equal(kindOf('charla.pptx'), 'slides')
  assert.equal(kindOf('KitsuneZero-Setup.exe'), 'app')
  assert.equal(kindOf('datos.json'), 'code')
  assert.equal(kindOf('sin-extension'), 'file')
  assert.equal(kindOf('raro.qqq'), 'file')
  assert.equal(kindOf(''), 'file')
  assert.equal(kindOf(null), 'file')
})
