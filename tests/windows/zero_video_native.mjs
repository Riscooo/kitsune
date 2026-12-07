/* Kitsune Zero en Windows, con el motor de verdad: Netflix, Prime Video, Disney+ y Max con la DRM de Windows (PlayReady).
 *
 *   node tests/windows/zero_video_native.mjs --motor <carpeta con kitsune.exe> [--red]
 *
 * Entra en la portada de cada web (sin iniciar sesión) y mira qué DRM le da Kitsune: PlayReady sí (también la de hardware,
 * si el ordenador la tiene) y Widevine no; a las demás webs, Widevine como siempre. Con --red, además, reproduce el vídeo de
 * prueba de Microsoft con PlayReady (dash.js y su servidor de licencias de pruebas). Perfil nuevo; no toca el de la persona.
 */
import fs from 'node:fs'
import http from 'node:http'
import { Marionette, makeProfile, launch } from './marionette.mjs'

const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null }
const engine = arg('--motor')
if (!engine || !fs.existsSync(`${engine}/kitsune.exe`)) { console.error('Uso: --motor <carpeta con kitsune.exe> [--red]'); process.exit(2) }
const red = process.argv.includes('--red')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const results = []
const check = (name, ok, detail = null) => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'ok   ' : 'FALLA'} ${name}${ok || detail === null ? '' : ` · ${JSON.stringify(detail)}`}`) }

// El vídeo de prueba de Microsoft (Smooth Streaming con PlayReady). Su manifiesto trae el servidor de licencias en http://:
// se lleva al de https (el mismo servicio).
const LICENCIAS = 'https://test.playready.microsoft.com/service/rightsmanager.asmx?cfg=(persist:false,sl:150)'
const VIDEO = 'https://playready.directtaps.net/smoothstreaming/SSWSS720H264PR/SuperSpeedway_720.ism/Manifest'
const PAGE = ks => `<!doctype html><meta charset=utf-8><title>PlayReady</title>
<script src="https://cdn.dashjs.org/latest/modern/umd/dash.all.min.js"></script><script src="https://cdn.dashjs.org/latest/modern/umd/dash.mss.min.js"></script>
<video id=v muted autoplay style="width:640px;height:360px;background:#000"></video>
<script>
window.__log = [];
const abrir = XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open = function (m, u, ...r) { if (/rightsmanager\\.asmx/i.test(u)) u = ${JSON.stringify(LICENCIAS)}; return abrir.call(this, m, u, ...r); };
const p = dashjs.MediaPlayer().create();
p.on('error', e => __log.push(JSON.stringify(e.error ?? e).slice(0, 200)));
p.initialize(document.getElementById('v'), ${JSON.stringify(VIDEO)}, true);
p.setProtectionData({ ${JSON.stringify(ks)}: { serverURL: ${JSON.stringify(LICENCIAS)} } });
</script>`
const server = http.createServer((req, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(PAGE(new URL(req.url, 'http://x').searchParams.get('ks') ?? 'com.microsoft.playready.recommendation')) })
await new Promise(r => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}/`

const PREFS = {
  'kitsune.zero.importProfile': false, 'kitsune.zero.welcomed': true, 'browser.shell.checkDefaultBrowser': false, 'browser.aboutwelcome.enabled': false,
  'browser.startup.homepage_override.mstone': 'ignore', 'datareporting.policy.dataSubmissionEnabled': false, 'app.update.disabledForTesting': true,
  'toolkit.telemetry.reportingpolicy.firstRun': false, 'kitsune.zero.ia.external': false, 'kitsune.privacy.requested': 'comodo', 'media.eme.enabled': true,
  'browser.tabs.warnOnClose': false, 'media.volume_scale': '0.0', 'media.autoplay.default': 0,
}
const port = 3400 + Math.floor(Math.random() * 300)
const profile = makeProfile({ ...PREFS, 'marionette.port': port })
const child = launch(engine, profile, port, ['-purgecaches'])
const c = await Marionette.connect(port, { timeout: 60000 })
await c.session()
await c.send('WebDriver:SetTimeouts', { script: 90000, pageLoad: 45000 })
const content = async (script, args = [], asincrono = false) => {
  await c.send('Marionette:SetContext', { value: 'content' })
  try {
    if (!asincrono) return (await c.send('WebDriver:ExecuteScript', { script, args, newSandbox: false })).value
    return (await c.send('WebDriver:ExecuteAsyncScript', { script: `const done = arguments[arguments.length - 1]; (async () => { ${script} })().then(done, e => done({ error: String(e) }));`, args, newSandbox: false })).value
  } finally { await c.send('Marionette:SetContext', { value: 'chrome' }) }
}
const go = async url => { await c.send('Marionette:SetContext', { value: 'content' }); try { await c.send('WebDriver:Navigate', { url }) } catch { /* una portada lenta: con lo cargado basta */ } finally { await c.send('Marionette:SetContext', { value: 'chrome' }) } await sleep(2000) }
const SISTEMAS = ['com.widevine.alpha', 'com.microsoft.playready.recommendation', 'com.microsoft.playready.recommendation.3000']
const drm = () => content(`const out = {};
  for (const ks of arguments[0]) {
    const cfg = [{ initDataTypes: ['cenc'], videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.640028"', robustness: ks.endsWith('3000') ? '3000' : '' }], audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }] }];
    try { await (await navigator.requestMediaKeySystemAccess(ks, cfg)).createMediaKeys(); out[ks] = true; } catch (e) { out[ks] = e.name; }
  }
  return out;`, [SISTEMAS], true)

try {
  // Widevine se descarga solo en un perfil nuevo.
  for (let i = 0; i < 90; i++) { if (await c.js(`return !!Services.prefs.getStringPref('media.gmp-widevinecdm.version', '')`)) break; await sleep(1000) }
  check('Kitsune abre PlayReady a todas las webs menos las que veta Mozilla', await c.js(`return Services.prefs.getIntPref('media.eme.mfcdm.origin-filter.enabled')`) === 2)
  const hw = []
  for (const [nombre, url] of [['Netflix', 'https://www.netflix.com/es/'], ['Prime Video', 'https://www.primevideo.com/'], ['Disney+', 'https://www.disneyplus.com/es-es'], ['Max', 'https://www.max.com/es/es']]) {
    await go(url)
    const d = await drm()
    hw.push(d['com.microsoft.playready.recommendation.3000'] === true)
    check(`${nombre}: PlayReady sí y Widevine no`, d['com.widevine.alpha'] === 'NotSupportedError' && d['com.microsoft.playready.recommendation'] === true, d)
  }
  console.log(`(PlayReady de hardware, SL3000: ${hw.every(Boolean) ? 'sí' : 'no'} en este ordenador)`)
  await go('https://www.filmin.es/')
  const otra = await drm()
  check('A las demás webs, Widevine como siempre', otra['com.widevine.alpha'] === true, otra)
  await c.js(`Services.prefs.setBoolPref('kitsune.zero.video.playready', false)`)
  await go('https://www.netflix.com/es/')
  const sin = await drm()
  check('Con kitsune.zero.video.playready a false, Netflix vuelve a tener Widevine', sin['com.widevine.alpha'] === true, sin)
  await c.js(`Services.prefs.clearUserPref('kitsune.zero.video.playready')`)

  if (red) {
    for (const ks of ['com.microsoft.playready.recommendation', 'com.microsoft.playready.recommendation.3000']) {
      await go(`${base}?ks=${ks}`)
      let v = null
      for (let i = 0; i < 30; i++) { await sleep(1000); v = await content(`const v = document.getElementById('v'), q = v.getVideoPlaybackQuality(); return { t: v.currentTime, cuadros: q.totalVideoFrames, ancho: v.videoWidth, log: __log }`); if (v.t > 6) break }
      check(`El vídeo de prueba de Microsoft se ve con PlayReady${ks.endsWith('3000') ? ' de hardware' : ''}`, v.t > 6 && v.cuadros > 60 && v.ancho > 0, v)
    }
  }
} catch (error) {
  check('La prueba llega al final', false, String(error?.stack ?? error).slice(0, 400))
} finally {
  await c.send('Marionette:Quit', { flags: ['eForceQuit'] }).catch(() => {})
  c.close(); server.close()
  await sleep(1500)
  try { child.kill() } catch { /* ya cerrado */ }
}
const bien = results.filter(r => r.ok).length
console.log(`\n${bien} de ${results.length} bien`)
process.exit(bien === results.length ? 0 : 1)
