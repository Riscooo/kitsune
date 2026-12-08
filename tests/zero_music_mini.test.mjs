import assert from 'node:assert/strict'
import test from 'node:test'
import { MINI_BALL, MINI_MARGIN, parseMiniAt, clampBall, growSide, positionAt, progressAt } from '../zero/modules/zero-music-mini.mjs'

const win = { width: 1440, height: 900 }

test('the saved place is read back, and anything else is ignored', () => {
  assert.deepEqual(parseMiniAt('{"x":24,"y":820}'), { x: 24, y: 820 })
  assert.equal(parseMiniAt('null'), null)
  assert.equal(parseMiniAt(''), null)
  assert.equal(parseMiniAt('{"x":"a","y":3}'), null)
  assert.equal(parseMiniAt('{nope'), null)
})

test('the ball stays inside the window, a few pixels from its edges', () => {
  assert.deepEqual(clampBall({ x: 24, y: 820 }, win), { x: 24, y: 820 })
  assert.deepEqual(clampBall({ x: -50, y: -9 }, win), { x: MINI_MARGIN, y: MINI_MARGIN })
  assert.deepEqual(clampBall({ x: 5000, y: 5000 }, win), { x: 1440 - MINI_BALL - MINI_MARGIN, y: 900 - MINI_BALL - MINI_MARGIN })
  assert.deepEqual(clampBall({ x: 10.6, y: 20.4 }, win), { x: 11, y: 20 })
})

test('the capsule grows toward the side with room: right from the left edge, left from the right edge', () => {
  assert.equal(growSide({ x: 24, width: 1440 }), 'right')
  assert.equal(growSide({ x: 1440 - MINI_BALL - MINI_MARGIN, width: 1440 }), 'left')
})

test('away from the edges, toward the centre of the window (where it fits best)', () => {
  assert.equal(growSide({ x: 900, width: 1440 }), 'left')
  assert.equal(growSide({ x: 500, width: 1440 }), 'right')
  // Right in the middle, to the right (the way it reads).
  assert.equal(growSide({ x: 720 - MINI_BALL / 2, width: 1440 }), 'right')
})

test('where the song is: it runs while playing, and stops when paused', () => {
  const pos = { duration: 200, position: 50, rate: 1, at: 1000 }
  assert.equal(positionAt(pos, true, 3000), 52)
  assert.equal(positionAt(pos, false, 3000), 50)
  assert.equal(positionAt({ ...pos, rate: 2 }, true, 3000), 54)
  assert.equal(positionAt(pos, true, 1_000_000), 200) // never past the end
  assert.equal(progressAt(pos, false, 0), 0.25)
})

test('without a length (a live radio, a web that does not say) there is no progress', () => {
  assert.equal(positionAt(null, true, 0), null)
  assert.equal(positionAt({ duration: 0, position: 3, rate: 1, at: 0 }, true, 10), null)
  assert.equal(progressAt({ duration: Infinity, position: 3, rate: 1, at: 0 }, true, 10), null)
  assert.equal(progressAt({ duration: NaN, position: 3, rate: 1, at: 0 }, true, 10), null)
})
