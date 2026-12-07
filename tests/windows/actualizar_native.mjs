/* Kitsune Zero se actualiza solo en Windows, con el motor de verdad (los dos fallos de la beta 8, Risco, 24-11).
 *
 *   node tests/windows/actualizar_native.mjs --motor <core de la versión a probar> --trabajo <carpeta vacía> [--rapido]
 *
 * Con --rapido, solo 3 y 4 (la instalación), sin el minuto de esperar a que vuelva a mirar. Con --sin-ventanas, nada a la
 * vista: Kitsune sin ventanas (MOZ_HEADLESS) y «Instalando…» transparente y sin quitar el foco.
 *
 * La versión a probar se instala (se copia) en <trabajo>/app, lejos de la de la persona, y se actualiza a la siguiente (la
 * misma con el número y el BuildID uno más, como tools/windows/empaquetar.mjs) desde una lista de descargas en 127.0.0.1. Su
 * carpeta de la actualización es <trabajo>/cache (kitsune.update.testCacheDir), no la de verdad. El instalador es el de
 * pruebas (instalador-falso.cs, compilado con el csc.exe de Windows): hace lo del de Mozilla con /S (copiar la versión nueva
 * encima, apuntando los archivos que estén en uso) sin tocar el registro de Windows.
 *
 * 1. Al despertar el ordenador o volver la red se mira enseguida, y si no se llega a la web, otra vez al minuto.
 * 2. Una ventana que sigue siendo la vieja cuando otro Kitsune ya la instaló: «Reiniciar», no «Descargar».
 * 3. «Reiniciar ahora»: «Instalando…» a la vista; un Kitsune que se abre mientras tanto se aparta; vuelve ya nuevo y con
 *    sus pestañas.
 * 4. Cerrar Kitsune sin más y abrirlo enseguida: se aparta y lo vuelve a abrir el instalador, ya nuevo.
 */
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Marionette, makeProfile, launch } from './marionette.mjs'

const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? path.resolve(process.argv[i + 1]) : null }
const motor = arg('--motor'), trabajo = arg('--trabajo'), rapido = process.argv.includes('--rapido')
// Sin nada a la vista (p. ej. mientras alguien juega): Kitsune sin ventanas y «Instalando…» transparente y sin foco.
const sinVentanas = process.argv.includes('--sin-ventanas')
if (!motor || !trabajo || !fs.existsSync(path.join(motor, 'kitsune.exe'))) { console.error('Uso: --motor <core con kitsune.exe> --trabajo <carpeta>'); process.exit(2) }
const AQUI = path.dirname(fileURLToPath(import.meta.url)), VENTANA = path.join(AQUI, 'ventana.ps1')
const PREF_VERSION = 'defaults/pref/kitsune-release.js'
const version = core => /"kitsune\.release", "([^"]+)"/.exec(fs.readFileSync(path.join(core, PREF_VERSION), 'utf8'))[1]
const vieja = version(motor), siguiente = vieja.replace(/(\d+)$/, n => String(Number(n) + 1))
const sleep = ms => new Promise(r => setTimeout(r, ms))
const results = []
const check = (name, ok, detail = null) => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'ok   ' : 'FALLA'} ${name}${ok || detail === null ? '' : ` · ${JSON.stringify(detail)}`}`) }
const esperar = async (fn, ms, cada = 250) => { const hasta = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > hasta) return v; await sleep(cada) } }

fs.rmSync(trabajo, { recursive: true, force: true })
const app = path.join(trabajo, 'app'), cache = path.join(trabajo, 'cache'), registro = path.join(trabajo, 'instalador.txt')
fs.mkdirSync(cache, { recursive: true })

// La versión siguiente: el mismo core, con el número y el BuildID uno más (sin eso, Gecko no tira sus cachés).
const nueva = path.join(trabajo, 'nueva')
fs.cpSync(motor, nueva, { recursive: true })
fs.writeFileSync(path.join(nueva, PREF_VERSION), fs.readFileSync(path.join(nueva, PREF_VERSION), 'utf8').replaceAll(`"${vieja}"`, `"${siguiente}"`))
{
  const exe = path.join(nueva, 'kitsune.exe'), b = fs.readFileSync(exe)
  const ids = [...new Set([...b.toString('latin1').matchAll(/(?<!\d)20\d{12}(?!\d)/g)].map(m => m[0]))]
  if (ids.length !== 1) throw new Error(`BuildID: ${ids}`)
  const f = ids[0].match(/(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)/).slice(1).map(Number)
  const otro = new Date(Date.UTC(f[0], f[1] - 1, f[2], f[3], f[4], f[5] + 1)).toISOString().replace(/\D/g, '').slice(0, 14)
  for (let i = b.indexOf(ids[0], 0, 'latin1'); i >= 0; i = b.indexOf(ids[0], i + 1, 'latin1')) b.write(otro, i, 'latin1')
  fs.writeFileSync(exe, b)
}
// El instalador de pruebas.
const instalador = path.join(trabajo, 'instalador-falso.exe')
execFileSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
  ['-nologo', '-target:exe', `-out:${instalador}`, path.join(AQUI, 'instalador-falso.cs')], { stdio: 'ignore' })
const instalar = () => fs.cpSync(motor, app, { recursive: true, force: true })
instalar()

// La web de mentira: la lista de descargas, el instalador, su SHA256SUMS y una página.
const bytes = fs.readFileSync(instalador)
const web = { anuncio: vieja, caida: false, miradas: [] }
const paquete = r => `Kitsune-Zero-${r}-Windows-x64.exe`
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  if (url.pathname === '/downloads.json') {
    web.miradas.push({ at: Date.now(), caida: web.caida })
    if (web.caida) { req.socket.destroy(); return }
    res.setHeader('content-type', 'application/json')
    return res.end(JSON.stringify({ zero: { windows: { release: web.anuncio, url: `${base}/v${web.anuncio}/${paquete(web.anuncio)}` } } }))
  }
  const m = /^\/v([^/]+)\/(.+)$/.exec(url.pathname)
  if (m && m[2] === paquete(m[1])) return res.end(bytes)
  if (m && m[2] === 'SHA256SUMS.txt') return res.end(`${crypto.createHash('sha256').update(bytes).digest('hex')}  ${paquete(m[1])}\n`)
  if (url.pathname === '/pagina') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end('<!doctype html><title>Pestaña de prueba</title><h1>Hola</h1>') }
  res.statusCode = 404; res.end()
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`

const PREFS = {
  'kitsune.zero.importProfile': false, 'kitsune.zero.welcomed': true, 'browser.shell.checkDefaultBrowser': false, 'browser.aboutwelcome.enabled': false,
  'browser.startup.homepage_override.mstone': 'ignore', 'datareporting.policy.dataSubmissionEnabled': false, 'app.update.disabledForTesting': true,
  'toolkit.telemetry.reportingpolicy.firstRun': false, 'kitsune.zero.ia.external': false, 'kitsune.privacy.requested': 'comodo',
  'browser.tabs.warnOnClose': false, 'browser.warnOnQuit': false,
  // Lo que pasa dentro de cada Kitsune, en consola-N.txt (p. ej. si algo hace esperar al cerrarse).
  'browser.dom.window.dump.enabled': true, 'devtools.console.stdout.chrome': true,
  'kitsune.update.testUrl': `${base}/downloads.json`, 'kitsune.update.testInstallDir': app, 'kitsune.update.testCacheDir': cache,
}
const port = 3700 + Math.floor(Math.random() * 200)
// Lo hereda todo lo que salga de este Kitsune: actualizar.cmd, el instalador de pruebas y el Kitsune que vuelve a abrir.
Object.assign(process.env, { MOZ_MARIONETTE: '1', KITSUNE_PRUEBA_ORIGEN: nueva, KITSUNE_PRUEBA_REGISTRO: registro },
  sinVentanas ? { MOZ_HEADLESS: '1', KITSUNE_AVISO_PRUEBA: '1' } : {})

// Lo que devuelve ConvertTo-Json, siempre como lista (PowerShell 5.1 da el número suelto si solo hay uno).
const comoLista = texto => [JSON.parse(texto || '[]')].flat()
const ps = script => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' }).trim()
// Todos los procesos de la versión a prueba (también los de las pestañas), y los Kitsune abiertos: sin los de las pestañas
// ni el que abre el de verdad (el lanzador, que con MOZ_HEADLESS o -marionette espera a que se cierre).
const instancias = () => comoLista(ps(`$exe = '${path.join(app, 'kitsune.exe').replaceAll("'", "''")}'
  $todos = @(Get-CimInstance Win32_Process -Filter "Name='kitsune.exe'" | Where-Object { $_.ExecutablePath -eq $exe -and $_.CommandLine -notmatch '-contentproc' })
  $ids = $todos | ForEach-Object { $_.ProcessId }
  @($todos | Where-Object { $ids -notcontains $_.ParentProcessId } | ForEach-Object { $_.ProcessId }) | ConvertTo-Json -Compress`))
const kitsunes = () => comoLista(ps(`@(Get-CimInstance Win32_Process -Filter "Name='kitsune.exe'" | Where-Object { $_.ExecutablePath -eq '${path.join(app, 'kitsune.exe').replaceAll("'", "''")}' } | ForEach-Object { $_.ProcessId }) | ConvertTo-Json -Compress`))
// La ventanita: una ventana visible «Kitsune Zero» de un powershell (también la transparente de --sin-ventanas, que no
// sale en la barra de tareas y por eso no es la MainWindow del proceso).
const aviso = () => Number(ps(`Add-Type -Namespace K -Name W -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
public delegate bool EnumProc(IntPtr h, IntPtr l);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
'@
$ps = @(Get-Process powershell -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
$hallada = [IntPtr]::Zero
[K.W]::EnumWindows({ param($h, $l)
  $t = New-Object System.Text.StringBuilder 64; [void][K.W]::GetWindowText($h, $t, 64); $p = 0; [void][K.W]::GetWindowThreadProcessId($h, [ref]$p)
  if ($t.ToString() -eq 'Kitsune Zero' -and [K.W]::IsWindowVisible($h) -and $ps -contains [int]$p) { $script:hallada = $h; return $false }
  return $true }, [IntPtr]::Zero) | Out-Null
[int64]$hallada`))
const vivo = pid => { try { process.kill(pid, 0); return true } catch { return false } }
const leer = () => (fs.existsSync(registro) ? fs.readFileSync(registro, 'utf8') : '')

let c = null
let consolas = 0
const consola = () => path.join(trabajo, `consola-${++consolas}.txt`)
const abrir = async (perfil, extra = []) => {
  launch(app, perfil, port, extra, consola())
  c = await Marionette.connect(port, { timeout: 90000 })
  await c.session()
  await c.send('WebDriver:SetTimeouts', { script: 120000 })
  await esperar(() => c.js(`return !!window.gBrowser?.selectedBrowser && document.readyState === 'complete'`).catch(() => false), 30000)
}
const conectar = async () => {
  c = await Marionette.connect(port, { timeout: 120000 })
  await c.session()
  await c.send('WebDriver:SetTimeouts', { script: 120000 })
}
const U = `const { KitsuneUpdates } = ChromeUtils.importESModule('chrome://browser/content/kitsune-updates.sys.mjs');`
const barra = () => c.js(`const n = gNotificationBox.getNotificationWithValue('kitsune-update'); if (!n) return null;
  const botones = [...n.querySelectorAll('button'), ...(n.shadowRoot?.querySelectorAll('button') ?? [])].map(b => b.label || b.textContent.trim()).filter(Boolean);
  return { texto: n.messageText?.textContent ?? n.label ?? '', clave: n.getAttribute('kitsune-clave'), botones }`)
const mirarYa = () => c.js(`${U} Services.prefs.setStringPref('kitsune.update.lastCheck', '0'); return KitsuneUpdates.check().then(r => r, e => ({ error: String(e) }))`)

try {
  // ---------------------------------------------------------------------------------------------------- 1
  console.log(`\n${vieja} → ${siguiente}, en ${app}`)
  const perfil = makeProfile({ ...PREFS, 'marionette.port': port })
  await abrir(perfil, ['-purgecaches'])
  check(`Abre la versión a probar (${vieja})`, await c.js(`return Services.prefs.getStringPref('kitsune.release', '')`) === vieja)
  check('La primera mirada, al poco de abrirse', await esperar(() => web.miradas.length > 0, 25000))
  if (!rapido) {
  const despertar = async (topic, data) => {
    const antes = web.miradas.length, t = Date.now()
    await c.js(`Services.prefs.setStringPref('kitsune.update.lastCheck', '0'); Services.obs.notifyObservers(null, arguments[0], arguments[1]);`, [topic, data])
    return (await esperar(() => web.miradas.length > antes, 12000)) ? web.miradas[antes].at - t : null
  }
  const alDespertar = await despertar('wake_notification', null)
  check('Al despertar el ordenador mira a los pocos segundos', alDespertar !== null && alDespertar < 8000, alDespertar)
  const alVolverRed = await despertar('network:link-status-changed', 'up')
  check('Al volver la red, también', alVolverRed !== null && alVolverRed < 6000, alVolverRed)
  web.caida = true
  const fallida = await despertar('wake_notification', null)
  web.caida = false
  const antes = web.miradas.length
  const otra = await esperar(() => web.miradas.length > antes, 80000, 500)
  const tras = otra ? web.miradas[antes].at - web.miradas[antes - 1].at : null
  check('Si no llega a la web, vuelve a mirar al minuto (y no al cuarto de hora)', fallida !== null && otra && tras > 55000 && tras < 70000, { fallida, tras })

  // ---------------------------------------------------------------------------------------------------- 2
  const otraVersion = '0.8.0-beta.99'
  const carpeta99 = path.join(cache, otraVersion)
  fs.mkdirSync(carpeta99, { recursive: true })
  fs.writeFileSync(path.join(carpeta99, 'intentado.json'), JSON.stringify({ release: otraVersion, file: paquete(otraVersion), at: new Date().toISOString() }))
  web.anuncio = otraVersion
  const instalando = await mirarYa()
  await sleep(1500)
  check('Mientras otro Kitsune la instala, ni «Descargar» ni nada', instalando?.installing === true && (await barra()) === null, { instalando, barra: await barra() })
  fs.writeFileSync(path.join(carpeta99, 'hecho.txt'), '0\r\n')
  const instalada = await esperar(async () => { const b = await barra(); return b?.botones?.includes('Reiniciar') ? b : null }, 25000)
  check('En cuanto acaba, esta ventana (la vieja) dice «Reiniciar», no «Descargar»', instalada && /ya está instalado/.test(instalada.texto), instalada ?? await barra())
  fs.rmSync(carpeta99, { recursive: true, force: true })
  }

  // ---------------------------------------------------------------------------------------------------- 3
  await c.js(`openTrustedLinkIn(arguments[0], 'tab')`, [`${base}/pagina`])
  web.anuncio = siguiente
  const lista = await mirarYa()
  const b3 = await barra()
  check('Se descarga y queda lista: «Reiniciar ahora» (en lugar de la barra de antes)',
    lista?.ready === true && b3?.botones?.includes('Reiniciar ahora') && fs.existsSync(path.join(cache, siguiente, 'listo.json')), { lista, b3 })
  await sleep(1500)
  const pid = await c.js(`return Services.appinfo.processID`)
  const t0 = Date.now()
  // El botón de la barra, como lo pulsaría la persona.
  await c.js(`const n = gNotificationBox.getNotificationWithValue('kitsune-update');
    const b = [...n.querySelectorAll('button'), ...(n.shadowRoot?.querySelectorAll('button') ?? [])].find(b => (b.label || b.textContent.trim()) === 'Reiniciar ahora');
    setTimeout(() => b.click(), 100); return true`).catch(() => {})
  c.close()
  const ventana = await esperar(() => aviso(), 15000, 300)
  check('Al cerrarse, a la vista: «Instalando…, se abre solo»', ventana > 0, { ventana, ms: Date.now() - t0 })
  if (ventana && !sinVentanas) {
    await sleep(800)
    try { ps(`& '${VENTANA}' -Hwnd 0x${ventana.toString(16)} -Que foto -Png '${path.join(trabajo, 'instalando.png')}'`) } catch { /* sin foto */ }
  }
  check('La versión vieja se cierra del todo', await esperar(() => !vivo(pid), 60000, 200))
  // La persona, al no ver nada (24-11), lo abre a mano mientras se instala.
  launch(app, perfil, port, [], consola())
  const aparte = await esperar(() => fs.existsSync(path.join(cache, siguiente, 'reabrir.txt')), 30000, 200)
  check('El Kitsune que se abre mientras se instala se aparta (pide que lo vuelvan a abrir)', aparte, { registro: leer() })
  const ta = Date.now()
  check('… y se cierra enseguida', aparte && await esperar(async () => (await instancias()).length === 0, 30000, 300), { ms: Date.now() - ta })
  const fin = await esperar(() => /fin \d/.test(leer()), 90000, 500)
  check('El instalador acaba bien', fin && /fin 0/.test(leer()), leer())
  check('… sin archivos en uso: el que se apartó ya se había cerrado', fin && !/^S+ en uso/m.test(leer()), leer())
  await conectar()
  check(`Vuelve a abrirse solo, ya con la ${siguiente}`, await c.js(`return Services.prefs.getStringPref('kitsune.release', '')`) === siguiente)
  const pestanas = await esperar(() => c.js(`return gBrowser.tabs.map(t => t.linkedBrowser.currentURI.spec)`).then(u => u.some(x => x.endsWith('/pagina')) && u), 20000)
  check('… con sus pestañas', pestanas, await c.js(`return gBrowser.tabs.map(t => t.linkedBrowser.currentURI.spec)`))
  check('… y sin restos de la actualización', await esperar(() => !fs.existsSync(path.join(cache, siguiente)), 20000))
  check('La ventanita se va sola', await esperar(async () => (await aviso()) === 0, 15000, 500))
  check('Un solo Kitsune abierto', (await instancias()).length === 1, await instancias())
  await c.send('Marionette:Quit', { flags: ['eForceQuit'] }).catch(() => {})
  c.close()
  await esperar(async () => (await kitsunes()).length === 0, 30000, 500)

  // ---------------------------------------------------------------------------------------------------- 4
  instalar()
  fs.rmSync(registro, { force: true })
  const perfil2 = makeProfile({ ...PREFS, 'marionette.port': port })
  await abrir(perfil2, ['-purgecaches'])
  const lista2 = await mirarYa()
  check(`Otra vez con la ${vieja}, y la ${siguiente} lista`, lista2?.ready === true && await c.js(`return Services.prefs.getStringPref('kitsune.release', '')`) === vieja, lista2)
  const pid2 = await c.js(`return Services.appinfo.processID`)
  // Se cierra sin más (como la persona al acabar el día): se instala al cerrar.
  await c.send('Marionette:Quit', { flags: ['eAttemptQuit'] }).catch(() => {})
  c.close()
  check('Se cierra del todo', await esperar(() => !vivo(pid2), 60000, 200))
  check('Cerrar sin más no enseña nada', (await aviso()) === 0)
  launch(app, perfil2, port, [], consola())
  check('Abierto enseguida, se aparta', await esperar(() => fs.existsSync(path.join(cache, siguiente, 'reabrir.txt')), 30000, 200))
  const tb = Date.now()
  check('… y se cierra enseguida', await esperar(async () => (await instancias()).length === 0, 30000, 300), { ms: Date.now() - tb })
  check('… y entonces sí: «Instalando…»', (await esperar(() => aviso(), 15000, 300)) > 0)
  const fin2 = await esperar(() => /fin \d/.test(leer()), 90000, 500)
  check('El instalador acaba bien, sin archivos en uso', fin2 && /fin 0/.test(leer()) && !/^S+ en uso/m.test(leer()), leer())
  await conectar()
  check(`Lo vuelve a abrir el instalador, ya con la ${siguiente}`, await c.js(`return Services.prefs.getStringPref('kitsune.release', '')`) === siguiente)
  check('La ventanita se va sola', await esperar(async () => (await aviso()) === 0, 15000, 500))
  await c.send('Marionette:Quit', { flags: ['eForceQuit'] }).catch(() => {})
  c.close()
} catch (error) {
  check('La prueba llega al final', false, String(error?.stack ?? error).slice(0, 600))
} finally {
  server.close()
  await sleep(1500)
  for (const p of await kitsunes()) { try { process.kill(p) } catch { /* ya */ } }
}
const bien = results.filter(r => r.ok).length
console.log(`\n${bien} de ${results.length} bien · ${trabajo}`)
process.exit(bien === results.length ? 0 : 1)
