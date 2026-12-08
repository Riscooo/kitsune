import assert from 'node:assert/strict'
import test from 'node:test'
import { motionFor } from '../zero/modules/zero-motion.sys.mjs'
import { DEFAULTS, PREFS } from '../zero/modules/zero-config.sys.mjs'

test('by default the motion follows the system: reduced motion is soft, never none', () => {
  assert.equal(DEFAULTS.motion, 'auto')
  assert.equal(PREFS.motion, 'motion')
  assert.equal(motionFor('auto', false), 'full')
  assert.equal(motionFor('auto', true), 'soft')
})

test('a choice in the settings wins over the system', () => {
  for (const reduce of [false, true]) {
    assert.equal(motionFor('full', reduce), 'full')
    assert.equal(motionFor('soft', reduce), 'soft')
    assert.equal(motionFor('off', reduce), 'off')
  }
})

test('an unknown value behaves like auto', () => {
  assert.equal(motionFor('', true), 'soft')
  assert.equal(motionFor('mucho', false), 'full')
})
