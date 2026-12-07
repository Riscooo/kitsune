import assert from 'node:assert/strict'
import test from 'node:test'
import { SERVICIOS, ORIGENES, FILTRO_ABIERTO, haceFalta, esWidevine, servicioDe } from '../zero/modules/zero-video.mjs'

test('only on Windows, and only while Kitsune has no Widevine signature of its own', () => {
  assert.equal(haceFalta({ os: 'WINNT', firmado: false }), true)
  assert.equal(haceFalta({ os: 'WINNT', firmado: true }), false)
  for (const os of ['Darwin', 'Linux']) assert.equal(haceFalta({ os, firmado: false }), false)
})

test('Widevine is hidden; PlayReady and the rest are not', () => {
  for (const ks of ['com.widevine.alpha', 'com.widevine.alpha.experiment']) assert.equal(esWidevine(ks), true)
  for (const ks of ['com.microsoft.playready.recommendation', 'com.microsoft.playready.recommendation.3000', 'org.w3.clearkey', '', null, undefined]) assert.equal(esWidevine(ks), false)
})

test('the four services, with their sites and nothing else', () => {
  assert.deepEqual(SERVICIOS.map(s => s.id), ['netflix', 'prime', 'disney', 'max'])
  assert.ok(ORIGENES.every(o => /^https:\/\/\*\.[a-z.]+\/\*$/.test(o)))
  assert.equal(servicioDe('https://www.netflix.com/watch/81234567'), 'netflix')
  assert.equal(servicioDe('https://netflix.com/'), 'netflix')
  assert.equal(servicioDe('https://www.primevideo.com/detail/x'), 'prime')
  assert.equal(servicioDe('https://www.amazon.es/gp/video/detail/x'), 'prime')
  assert.equal(servicioDe('https://www.disneyplus.com/es-es/play/x'), 'disney')
  assert.equal(servicioDe('https://play.max.com/video/watch/x'), 'max')
  for (const otra of ['https://open.spotify.com/', 'https://www.filmin.es/', 'https://evilnetflix.com/', 'https://netflix.com.example/', 'http://www.netflix.com/', 'no es una dirección'])
    assert.equal(servicioDe(otra), null, otra)
})

test('the Gecko filter is opened to every site but the ones Mozilla blocks', () => {
  assert.equal(FILTRO_ABIERTO, 2)
})
