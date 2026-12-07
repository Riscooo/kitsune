import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { compareReleases, newerRelease, platformFor, releaseLabel, productDownloads, shouldAsk, FIRST_CHECK_MS, CHECK_EVERY_MS, RETRY_MS, AFTER_WAKE_MS, AFTER_NETWORK_MS, WAKE_TOPICS, delayAfter } from '../install/native/kitsune-updates.sys.mjs'
import { CLAVES, MARCA_FIRMA, firmaBuena, expectedSha256, hex, linuxPackage, platformOf, releasePackage, windowsScript, windowsAdminScript, windowsAdminParameters, windowsNoticeScript, triedState, INSTALLING_MS } from '../install/native/kitsune-updater.sys.mjs'

test('releases order betas before the final version and compare numbers, not text', () => {
  assert.equal(compareReleases('0.7.0-beta.3', '0.7.0-beta.2'), 1)
  assert.equal(compareReleases('0.7.0-beta.10', '0.7.0-beta.9'), 1)
  assert.equal(compareReleases('0.7.0', '0.7.0-beta.9'), 1)
  assert.equal(compareReleases('0.8.0-beta.1', '0.7.0'), 1)
  assert.equal(compareReleases('0.7.0-beta.3', '0.7.0-beta.3'), 0)
  assert.equal(compareReleases('0.6.9', '0.7.0-beta.1'), -1)
  assert.equal(compareReleases('0.7.0-rc.1', '0.7.0'), null)
  assert.equal(compareReleases('<script>', '0.7.0'), null)
})

test('only a newer release for this system is announced', () => {
  const downloads = { windows: { release: '0.7.0-beta.4', url: 'x' }, macos: { release: '0.7.0-beta.3' } }
  assert.deepEqual(newerRelease(downloads, 'windows', '0.7.0-beta.3'), { release: '0.7.0-beta.4' })
  assert.equal(newerRelease(downloads, 'macos', '0.7.0-beta.3'), null)
  assert.equal(newerRelease(downloads, 'linux', '0.7.0-beta.3'), null)
  assert.equal(newerRelease({ windows: { release: 'mañana' } }, 'windows', '0.7.0-beta.3'), null)
  assert.equal(newerRelease(null, 'windows', '0.7.0-beta.3'), null)
})

test('the notice names the release the way people say it', () => {
  assert.equal(releaseLabel('0.7.0-beta.3'), '0.7 beta 3')
  assert.equal(releaseLabel('0.8.0'), '0.8')
  assert.equal(releaseLabel('0.8.1'), '0.8.1')
})

test('the Linux download also gets the notice; other systems do not exist for it', () => {
  assert.deepEqual(['WINNT', 'Darwin', 'Linux', 'Android'].map(platformFor), ['windows', 'macos', 'linux', null])
  assert.deepEqual(newerRelease({ linux: { release: '0.7.0-beta.6' } }, 'linux', '0.7.0-beta.5'), { release: '0.7.0-beta.6' })
})

test('Linux only updates itself from the release package on GitHub, with its SHA256SUMS', () => {
  const url = 'https://github.com/Riscooo/kitsune/releases/download/v0.8.0/Kitsune-0.8.0-Linux-x86_64.tar.xz'
  assert.deepEqual(linuxPackage({ url, release: '0.8.0' }, '0.8.0'), {
    archive: url, name: 'Kitsune-0.8.0-Linux-x86_64.tar.xz',
    sums: 'https://github.com/Riscooo/kitsune/releases/download/v0.8.0/SHA256SUMS.txt',
  })
  // Otra versión, otro repositorio, otra web o un nombre raro: nada.
  assert.equal(linuxPackage({ url, release: '0.8.0' }, '0.8.1'), null)
  assert.equal(linuxPackage({ url: url.replace('Riscooo', 'otro'), release: '0.8.0' }, '0.8.0'), null)
  assert.equal(linuxPackage({ url: 'https://evil.example/Kitsune-0.8.0-Linux-x86_64.tar.xz', release: '0.8.0' }, '0.8.0'), null)
  assert.equal(linuxPackage({ url: url + '?x', release: '0.8.0' }, '0.8.0'), null)
  assert.equal(linuxPackage({ url, release: '0.8.0/../x' }, '0.8.0/../x'), null)
  assert.equal(linuxPackage(null, '0.8.0'), null)
  // En las pruebas, el mismo camino pero en 127.0.0.1.
  const local = 'http://127.0.0.1:4000/v0.9.0/Kitsune-0.9.0-Linux-x86_64.tar.xz'
  assert.equal(linuxPackage({ url: local, release: '0.9.0' }, '0.9.0', 'http://127.0.0.1:4000').sums, 'http://127.0.0.1:4000/v0.9.0/SHA256SUMS.txt')
})

test('only a list signed with one of the two keys is accepted, and only that list', async () => {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
  const other = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
  const hexOf = async key => Buffer.from(await crypto.subtle.exportKey('raw', key)).toString('hex')
  const sign = async (text, key) => Buffer.from(await crypto.subtle.sign({ name: 'Ed25519' }, key, new TextEncoder().encode(text))).toString('base64')
  const keys = [await hexOf(pair.publicKey), 'f'.repeat(64)], list = 'a  Kitsune-0.8.0-Windows-x64.exe\n'
  const good = await sign(MARCA_FIRMA + list, pair.privateKey)
  assert.equal(await firmaBuena(list, good + '\n', keys), true)
  assert.equal(await firmaBuena(list + 'x', good, keys), false)
  assert.equal(await firmaBuena(list, await sign(MARCA_FIRMA + list, other.privateKey), keys), false)
  assert.equal(await firmaBuena(list, await sign(list, pair.privateKey), keys), false)
  for (const bad of ['', null, 'no es base64 %%', 'AAAA', good.slice(0, 40)]) assert.equal(await firmaBuena(list, bad, keys), false)
  assert.equal(CLAVES.length, 2)
  for (const key of CLAVES) assert.match(key, /^[0-9a-f]{64}$/)
  assert.notEqual(CLAVES[0], CLAVES[1])
})

test('the expected SHA-256 is the one listed for exactly that file name', () => {
  const sums = `${'a'.repeat(64)}  Kitsune-0.8.0-Windows-x64.exe\n${'b'.repeat(64)}  Kitsune-0.8.0-Linux-x86_64.tar.xz\n${'c'.repeat(64)} *otro.tar.xz\n`
  assert.equal(expectedSha256(sums, 'Kitsune-0.8.0-Linux-x86_64.tar.xz'), 'b'.repeat(64))
  assert.equal(expectedSha256(sums, 'otro.tar.xz'), 'c'.repeat(64))
  assert.equal(expectedSha256(sums, 'Kitsune-0.8.0-Linux-x86_64.tar'), null)
  assert.equal(expectedSha256('XYZ  Kitsune-0.8.0-Linux-x86_64.tar.xz', 'Kitsune-0.8.0-Linux-x86_64.tar.xz'), null)
  assert.equal(expectedSha256(null, 'x'), null)
  assert.equal(hex('\x00\xff\x10'), '00ff10')
})

test('each system updates from its own package of that release, and nothing else', () => {
  const base = 'https://github.com/Riscooo/kitsune/releases/download/v0.8.0/Kitsune-0.8.0'
  assert.equal(releasePackage('windows', { url: `${base}-Windows-x64.exe`, release: '0.8.0' }, '0.8.0').name, 'Kitsune-0.8.0-Windows-x64.exe')
  assert.equal(releasePackage('macos', { url: `${base}-macOS-AppleSilicon.dmg`, release: '0.8.0' }, '0.8.0').name, 'Kitsune-0.8.0-macOS-AppleSilicon.dmg')
  // El .exe no vale para macOS, ni un sistema que no existe.
  assert.equal(releasePackage('macos', { url: `${base}-Windows-x64.exe`, release: '0.8.0' }, '0.8.0'), null)
  assert.equal(releasePackage('android', { url: `${base}.apk`, release: '0.8.0' }, '0.8.0'), null)
  assert.deepEqual(['WINNT', 'Darwin', 'Linux', 'Android'].map(platformOf), ['windows', 'macos', 'linux', null])
})

test('an Intel Mac looks for its own download and package', () => {
  assert.equal(platformFor('Darwin', 'x86_64-gcc3'), 'macos-intel')
  assert.equal(platformFor('Darwin', 'aarch64-gcc3'), 'macos')
  assert.equal(platformOf('Darwin', 'x86_64-gcc3'), 'macos-intel')
  const url = 'https://github.com/Riscooo/kitsune/releases/download/v0.8.0/Kitsune-0.8.0-macOS-Intel.dmg'
  assert.equal(releasePackage('macos-intel', { url, release: '0.8.0' }, '0.8.0').name, 'Kitsune-0.8.0-macOS-Intel.dmg')
})

test('Kitsune Zero updates from its own part of the downloads list and its own packages, never from Kitsune ones', () => {
  const downloads = { linux: { release: '0.8.0-beta.3', url: 'k' }, zero: { linux: { release: '0.8.0-beta.4', url: 'z' } } }
  assert.deepEqual(productDownloads(downloads, 'zero'), downloads.zero)
  assert.equal(productDownloads(downloads, 'kitsune'), downloads)
  assert.equal(productDownloads({ linux: {} }, 'zero'), null)
  assert.deepEqual(newerRelease(productDownloads(downloads, 'zero'), 'linux', '0.8.0-beta.3'), { release: '0.8.0-beta.4' })
  const base = 'https://github.com/Riscooo/kitsune/releases/download/v0.8.0-beta.3'
  const zero = (platform, file) => releasePackage(platform, { url: `${base}/${file}`, release: '0.8.0-beta.3' }, '0.8.0-beta.3', undefined, 'zero')
  assert.equal(zero('linux', 'Kitsune-Zero-0.8.0-beta.3-Linux-x86_64.tar.xz').name, 'Kitsune-Zero-0.8.0-beta.3-Linux-x86_64.tar.xz')
  assert.equal(zero('windows', 'Kitsune-Zero-0.8.0-beta.3-Windows-x64.exe').name, 'Kitsune-Zero-0.8.0-beta.3-Windows-x64.exe')
  assert.equal(zero('macos', 'Kitsune-Zero-0.8.0-beta.3-macOS-AppleSilicon.dmg').name, 'Kitsune-Zero-0.8.0-beta.3-macOS-AppleSilicon.dmg')
  assert.equal(zero('macos-intel', 'Kitsune-Zero-0.8.0-beta.3-macOS-Intel.dmg').name, 'Kitsune-Zero-0.8.0-beta.3-macOS-Intel.dmg')
  // El paquete de Kitsune no vale para Kitsune Zero (ni al revés).
  assert.equal(zero('linux', 'Kitsune-0.8.0-beta.3-Linux-x86_64.tar.xz'), null)
  assert.equal(releasePackage('linux', { url: `${base}/Kitsune-Zero-0.8.0-beta.3-Linux-x86_64.tar.xz`, release: '0.8.0-beta.3' }, '0.8.0-beta.3'), null)
})

test('a new version shows up right away: soon after opening and every quarter of an hour, not once a day (Risco, 22-10)', () => {
  assert.ok(FIRST_CHECK_MS <= 15 * 1000, FIRST_CHECK_MS)
  assert.ok(CHECK_EVERY_MS <= 15 * 60 * 1000, CHECK_EVERY_MS)
  const minute = 60 * 1000, now = Date.UTC(2026, 9, 22, 18, 0)
  assert.equal(shouldAsk(now, 0), true)
  assert.equal(shouldAsk(now, now - 2 * minute), false)  // varias ventanas o un reinicio seguido: una sola pregunta
  assert.equal(shouldAsk(now, now - 6 * minute), true)
  assert.equal(shouldAsk(now, now + 60 * minute), true)  // el reloj se ha ido hacia atrás
})


test('Windows installs the new version in the same folder once Kitsune has really closed (Risco, 22-10)', () => {
  const script = windowsScript('Kitsune-0.8.0-beta.5-Windows-x64.exe')
  const lines = script.split('\r\n')
  assert.ok(!/[^\x00-\x7f]/.test(script), 'un .cmd se lee en la página de códigos de la consola: solo ASCII')
  assert.ok(!/\n/.test(script.replaceAll('\r\n', '')), 'líneas de Windows')
  const wait = lines.findIndex(line => line.startsWith('tasklist /FI "PID eq %KITSUNE_ACTUALIZAR_PID%" /FI "IMAGENAME eq %KITSUNE_ACTUALIZAR_IMAGEN%"'))
  const install = lines.findIndex(line => line.startsWith('"%~dp0Kitsune-0.8.0-beta.5-Windows-x64.exe" /S '))
  const reopen = lines.indexOf('start "" "%KITSUNE_ACTUALIZAR_EXE%"')
  assert.ok(wait > 0 && install > wait && reopen > install, script)
  // Si Kitsune no se cierra en 2 minutos, no se instala nada (el instalador lo dejaría a medias hasta reiniciar).
  assert.ok(lines.slice(0, install).includes('if %vueltas% geq 120 goto tarde'), script)
  assert.deepEqual(lines.slice(lines.indexOf(':tarde'), lines.indexOf(':tarde') + 3), [':tarde', '>"%~dp0hecho.txt" echo tarde', 'exit /b 1'])
  // En su carpeta (y así solo pide permiso de administrador si hace falta), sin volver a poner accesos quitados.
  assert.match(lines[install], / \/InstallDirectoryPath="%KITSUNE_ACTUALIZAR_CARPETA%" /)
  assert.match(lines[install], / \/DesktopShortcut=false \/TaskbarShortcut=false$/)
  for (const bad of ['x.exe" & calc & "', '..\\otro.exe', 'Kitsune.msi', '', null]) assert.equal(windowsScript(bad), null, bad)
  // Antes de instalar, ningún Kitsune de su carpeta abierto (07-12: uno que se apartaba aún tenía archivos en uso).
  const still = lines.indexOf('if errorlevel 3 if not errorlevel 4 goto espera')
  assert.ok(still > wait && still < install, script)
  assert.equal(lines[still - 1], String.raw`"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -Command "$n = [IO.Path]::GetFileNameWithoutExtension($env:KITSUNE_ACTUALIZAR_IMAGEN); $c = $env:KITSUNE_ACTUALIZAR_CARPETA.TrimEnd('\') + '\'; if (@(Get-Process -Name $n -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($c, [StringComparison]::OrdinalIgnoreCase) }).Count) { exit 3 }" >nul 2>nul`)
  assert.ok(!lines.includes('ping -n 4 127.0.0.1 >nul'), 'sin esperas a ciegas')
})

test('if the first look does not reach the web, another one comes a minute later, not a quarter of an hour (12-11)', () => {
  assert.ok(RETRY_MS <= 60 * 1000, RETRY_MS)
})

test('Windows in C:\\Program Files: the elevated script installs, the plain one only waits for it to reopen Kitsune (12-11)', () => {
  const file = 'Kitsune-Zero-0.8.0-beta.7-Windows-x64.exe'
  const plain = windowsScript(file).split('\r\n')
  const jump = plain.indexOf('if "%KITSUNE_ACTUALIZAR_ADMIN%"=="1" goto administrador')
  const install = plain.findIndex(line => line.startsWith(`"%~dp0${file}" /S `))
  const wait = plain.indexOf('if exist "%~dp0hecho.txt" goto reabrir')
  const reopen = plain.indexOf('if "%KITSUNE_ACTUALIZAR_REABRIR%"=="1" goto abrir')
  // Con permiso de administrador, la copia sin permiso no instala nada: espera a hecho.txt y vuelve a abrir.
  assert.ok(jump > 0 && install > jump && wait > install && reopen > wait, plain.join('\n'))
  assert.ok(plain.slice(jump, install).includes('if errorlevel 3 if not errorlevel 4 goto espera'), plain.join('\n'))
  assert.ok(plain.slice(wait).includes('if %vueltas% lss 600 goto instalando'))

  const admin = windowsAdminScript(file)
  const lines = admin.split('\r\n')
  assert.ok(!/[^\x00-\x7f]/.test(admin), 'solo ASCII')
  // Un proceso elevado no hereda el entorno: todo llega por argumentos, nada por KITSUNE_ACTUALIZAR_*.
  assert.ok(!admin.includes('KITSUNE_ACTUALIZAR_'), admin)
  const waitPid = lines.findIndex(line => line.startsWith('tasklist /FI "PID eq %~1" /FI "IMAGENAME eq %~2" /NH'))
  const run = lines.findIndex(line => line.startsWith(`"%~dp0${file}" /S /InstallDirectoryPath="%~3" `))
  const done = lines.indexOf('>"%~dp0hecho.txt" echo %errorlevel%')
  assert.ok(waitPid > 0 && run > waitPid && done > run, admin)
  // Y a que no quede ningún Kitsune de su carpeta (la carpeta y el nombre, por su propio entorno).
  const still = lines.indexOf('if errorlevel 3 if not errorlevel 4 goto espera')
  assert.ok(still > waitPid && still < run, admin)
  assert.match(lines[still - 1], /\$env:KITSUNE_IMAGEN\b.*\$env:KITSUNE_CARPETA\b/)
  assert.deepEqual(lines.slice(1, 3), ['set "KITSUNE_IMAGEN=%~2"', 'set "KITSUNE_CARPETA=%~3"'])
  // Si Kitsune no se cerró, «tarde» y no el código de la última orden (que era un 0: parecía instalada).
  assert.ok(lines.slice(0, run).includes('if %vueltas% geq 120 goto tarde'), admin)
  assert.equal(lines[lines.indexOf(':tarde') + 1], '>"%~dp0hecho.txt" echo tarde')
  assert.ok(lines.indexOf(':tarde') > done && lines.slice(done, lines.indexOf(':tarde')).includes('exit /b'), admin)
  // Nunca vuelve a abrir Kitsune: sería como administrador.
  assert.ok(!/start ""/.test(admin), admin)
  for (const bad of ['x.exe" & calc & "', '..\\otro.exe', '', null]) assert.equal(windowsAdminScript(bad), null, bad)

  const script = 'C:\\Users\\José\\AppData\\Local\\Kitsune Zero\\actualizacion\\0.8.0-beta.7\\actualizar-admin.cmd'
  assert.equal(windowsAdminParameters(script, 4321, 'kitsune.exe', 'C:\\Program Files\\Kitsune Zero'),
    `/c ""${script}" 4321 "kitsune.exe" "C:\\Program Files\\Kitsune Zero""`)
  assert.equal(windowsAdminParameters(script, 4321, 'kitsune.exe', 'C:\\Kitsune 100%x%'), null)
  assert.equal(windowsAdminParameters(script, '4321 & calc', 'kitsune.exe', 'C:\\Program Files\\Kitsune Zero'), null)
  assert.equal(windowsAdminParameters(script, 4321, 'kitsune".exe', 'C:\\Program Files\\Kitsune Zero'), null)
})

test('after waking the computer or getting the network back, it looks again within seconds (Risco, 24-11)', () => {
  assert.deepEqual([...WAKE_TOPICS], ['wake_notification', 'network:offline-status-changed', 'network:link-status-changed'])
  assert.equal(delayAfter('wake_notification', null), AFTER_WAKE_MS)
  assert.equal(delayAfter('network:offline-status-changed', 'online'), AFTER_NETWORK_MS)
  assert.equal(delayAfter('network:link-status-changed', 'up'), AFTER_NETWORK_MS)
  assert.equal(delayAfter('network:link-status-changed', 'changed'), AFTER_NETWORK_MS)
  for (const [topic, data] of [['network:offline-status-changed', 'offline'], ['network:link-status-changed', 'down'], ['sleep_notification', null], ['quit-application', null]])
    assert.equal(delayAfter(topic, data), null, topic + ' ' + data)
  // Al despertar, la wifi tardó 5 s en conectar (24-11): antes de un minuto, y sin esperar al cuarto de hora.
  assert.ok(AFTER_WAKE_MS >= 3000 && AFTER_WAKE_MS < RETRY_MS && RETRY_MS < CHECK_EVERY_MS)
})

test('Windows: a Kitsune opened while another one installs knows whether it is done, still going or failed (24-11)', () => {
  const minute = 60 * 1000
  assert.equal(triedState({ done: '0\r\n', age: 20000 }), 'installed')
  assert.equal(triedState({ done: '0', age: 20000, startedAfterDone: true }), 'failed', 'abierto después y sigue siendo el viejo')
  for (const done of ['1', '2\r\n', 'tarde', '']) assert.equal(triedState({ done, age: 20000 }), 'failed', done)
  assert.equal(triedState({ done: null, age: 13000 }), 'installing')
  assert.equal(triedState({ done: null, age: INSTALLING_MS - 1 }), 'installing')
  assert.equal(triedState({ done: null, age: INSTALLING_MS }), 'waiting', 'ya no se aparta: el instalador puede haberse colgado')
  assert.equal(triedState({ done: null, age: 9 * minute }), 'waiting')
  assert.equal(triedState({ done: null, age: 10 * minute }), 'failed')
  assert.equal(triedState({ done: null, age: NaN }), 'failed')
  assert.ok(INSTALLING_MS >= 2 * minute && INSTALLING_MS <= 5 * minute)
})

test('Windows: whoever stepped aside is reopened after installing; the elevated script never reopens anything', () => {
  const lines = windowsScript('Kitsune-Zero-0.8.0-beta.10-Windows-x64.exe').split('\r\n')
  const done = lines.indexOf('>"%~dp0hecho.txt" echo %errorlevel%')
  const install = lines.findIndex(line => line.startsWith('"%~dp0Kitsune-Zero-0.8.0-beta.10-Windows-x64.exe" /S '))
  const asked = lines.indexOf('if exist "%~dp0reabrir.txt" goto abrir')
  // hecho.txt antes de mirar reabrir.txt: quien se aparta escribe reabrir.txt y luego mira hecho.txt (ver stepAside).
  assert.ok(install > 0 && done === install + 1 && asked > done, lines.join('\n'))
  assert.equal(lines[asked - 1], 'if "%KITSUNE_ACTUALIZAR_REABRIR%"=="1" goto abrir')
  assert.deepEqual(lines.slice(asked + 1, asked + 4), ['exit /b 0', ':abrir', 'start "" "%KITSUNE_ACTUALIZAR_EXE%"'])
})

test('Windows: the «Installing…» window is plain ASCII PowerShell, gets its words from the environment and goes away by itself', () => {
  const script = windowsNoticeScript()
  assert.ok(!/[^\x00-\x7f]/.test(script), 'un .ps1 sin BOM se lee en la página de códigos de Windows: solo ASCII')
  for (const name of ['CARPETA', 'ICONO', 'TITULO', 'TEXTO', 'NOTA', 'LISTO', 'FALLO', 'FALLO_NOTA']) assert.ok(script.includes(`$env:KITSUNE_AVISO_${name}`), name)
  assert.match(script, /Mutex\(\$false, 'Local\\KitsuneInstalando'\)/)
  assert.match(script, /if \(-not \(Test-Path -LiteralPath \$carpeta\)\) \{ \$f\.Close\(\); return \}/)
  assert.match(script, /TotalMinutes -gt 5/)
  assert.match(script, /hecho\.txt/)
})

test('Windows: every process launch passes the argument count, and closing never waits for anything', () => {
  const source = fs.readFileSync(new URL('../install/native/kitsune-updater.sys.mjs', import.meta.url), 'utf8')
  // Sin el número de argumentos, runw lanza NS_ERROR_XPC_NOT_ENOUGH_ARGS: así actualizar.cmd no se lanzó nunca hasta la beta 9.
  const calls = [...source.matchAll(/\.runw?\(([^;]*)\);/g)].map(m => m[1])
  assert.ok(calls.length >= 1)
  for (const args of calls) assert.match(args, /,\s*args\.length\s*$/, args)
  // Al cerrarse (installWindowsNow), nada que esperar: lo que haga falta se deja hecho antes (prepareWindows).
  const now = source.slice(source.indexOf('function installWindowsNow('), source.indexOf('export const KitsuneUpdater'))
  assert.ok(now.length > 200)
  assert.doesNotMatch(now, /\bawait\b|IOUtils/)
  assert.match(source, /addBlocker\('Kitsune: instalar la versión nueva',\s*\n?\s*\(\) => \(platform\(\) === 'windows' \? installWindowsSafely\(folder\)/)
})
