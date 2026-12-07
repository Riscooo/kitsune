/* Kitsune se actualiza solo: descarga la versión nueva, la comprueba y la instala al cerrar.
 *
 * Cuando kitsune-updates.sys.mjs ve una versión más nueva, aquí se prepara:
 *  1. se descargan su paquete y su SHA256SUMS.txt, solo de las versiones de Riscooo/kitsune
 *     en GitHub;
 *  2. la lista tiene que llevar la firma de Kitsune (SHA256SUMS.txt.firma, Ed25519, hecha con
 *     tools/firmar.mjs) y el paquete tiene que dar su SHA-256; si no, se borra y queda el aviso de
 *     siempre, con «Descargar». La firma no depende de GitHub: quien entrase en la cuenta podría
 *     subir otro paquete y otra lista, pero no firmarla;
 *  3. se deja en la carpeta de caché (en Linux, ya descomprimido) y se marca como listo;
 *  4. al cerrar Kitsune se instala, así un Kitsune abierto nunca mezcla dos versiones:
 *     - Linux (el paquete de instalar.sh, en ~/.local/share/kitsune): su instalar.sh, que
 *       cambia la carpeta de golpe y guarda la anterior en kitsune.anterior;
 *     - macOS: se monta el .dmg, se copia la app al lado de la tuya, se le quita la cuarentena
 *       (la nueva viene del mismo sitio que la que ya abriste) y se cambia de golpe;
 *     - Windows: en cuanto Kitsune se ha cerrado del todo, su instalador en silencio (/S) en la
 *       misma carpeta (actualizar.cmd, ver windowsScript). Si esa carpeta es de administrador
 *       (C:\Program Files, lo normal si al instalar se dijo «Sí» a Windows), no se instala a
 *       escondidas al cerrar: el instalador pediría el permiso desde un proceso oculto, ya sin
 *       ventana, y Windows lo deja parpadeando en la barra de tareas (nadie lo ve y no se instala).
 *       Entonces el permiso se pide con «Instalar y reiniciar», delante y con Kitsune abierto
 *       (actualizar-admin.cmd, ver windowsAdminScript y runElevated).
 * «Reiniciar ahora» cierra Kitsune (con lo que se instala) y lo vuelve a abrir ya nuevo. En Windows, mientras tanto, una
 * ventanita dice «Instalando…, se abre solo» (Risco, 24-11: no se veía nada, lo abrió a mano y siguió con la versión vieja).
 * Si aun así se abre un Kitsune mientras se instala, se aparta (se cierra y lo vuelve a abrir el instalador, ya nuevo); y
 * si una ventana vieja sigue abierta cuando ya está instalada, su aviso es «Reiniciar» y no «Descargar».
 * kitsune.update.auto lo enciende o lo apaga (queda solo el aviso). En Linux y en Windows viene
 * encendido (Risco, 22-10: en el portátil del insti tuvo que bajarse la beta 4 a mano); en macOS,
 * apagado hasta probarlo en un Mac de verdad.
 */
const GITHUB = 'https://github.com/Riscooo/kitsune/releases/download';
const RELEASE = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:-beta\.\d{1,4})?$/;
/** Las claves públicas que valen (Ed25519, en hexadecimal): la de siempre y la de reserva. Las privadas no están aquí ni en
 *  GitHub (ver tools/firmar.mjs). */
export const CLAVES = Object.freeze(['8b7fe858a931fe4def5005e43371381ea2dd3a6f86f21d15ce160744d451026f', 'b262c328205a2c70172df3219bdc3a34e288b080e1f13883c622eb84bd07c445']);
/** Lo que se firma empieza por esto: una firma de otra cosa no vale para una lista. */
export const MARCA_FIRMA = 'kitsune-sha256sums-v1\n';
const READY = 'listo.json';
// Windows: el instalador corre cuando Kitsune ya se ha cerrado, así que si ha ido bien solo se sabe en la próxima
// apertura. Esta marca dice que se intentó; si entonces sigue la versión vieja, esa versión ya no se intenta sola
// (kitsune.update.failed) y queda el aviso con «Descargar».
const TRIED = 'intentado.json';
const FAILED = 'kitsune.update.failed';
const MINUTE = 60 * 1000;
// Windows: el código del instalador (lo escriben actualizar.cmd y actualizar-admin.cmd al acabar; «tarde» si Kitsune no
// llegó a cerrarse) y la petición de volver a abrir Kitsune de quien se apartó mientras se instalaba.
const DONE = 'hecho.txt';
const REOPEN = 'reabrir.txt';
const NOTICE = 'instalando.ps1';
/** Windows: un Kitsune que se abre mientras otro instala solo se aparta en estos primeros minutos; luego, ni eso (si el
 *  instalador se ha quedado colgado, no se deja a nadie sin navegador). A los diez, se da por fallida. */
export const INSTALLING_MS = 3 * MINUTE;
const GIVE_UP_MS = 10 * MINUTE;

/** Windows: en qué está una versión que se intentó instalar al cerrar otro Kitsune. `done`, lo que dice hecho.txt (null
 *  si aún no está); `age`, desde cuándo se intentó; `startedAfterDone`, si este Kitsune se abrió después de acabar (y
 *  aun así es el viejo: no se instaló de verdad). 'installed', 'failed', 'installing' (recién empezada) o 'waiting'. */
export function triedState({ done, age, startedAfterDone = false }) {
  if (done !== null && done !== undefined) return String(done).trim() === '0' && !startedAfterDone ? 'installed' : 'failed';
  if (!Number.isFinite(age) || age >= GIVE_UP_MS) return 'failed';
  return age < INSTALLING_MS ? 'installing' : 'waiting';
}

// El paquete de cada sistema, como lo publica tools/seguir_firefox.py. Kitsune Zero (kitsune.product = "zero", el
// navegador aparte desde la 0.8 beta 3) tiene los suyos, Kitsune-Zero-<versión>-…, y su carpeta en Linux.
const PACKAGES = Object.freeze({
  linux: 'Linux-x86_64.tar.xz', windows: 'Windows-x64.exe', macos: 'macOS-AppleSilicon.dmg', 'macos-intel': 'macOS-Intel.dmg',
});
const PRODUCTS = Object.freeze({
  kitsune: { file: 'Kitsune', folder: 'kitsune', name: 'Kitsune' },
  zero: { file: 'Kitsune-Zero', folder: 'kitsune-zero', name: 'Kitsune Zero' },
});
const productNow = () => { try { return Services.prefs.getStringPref('kitsune.product', 'kitsune') === 'zero' ? 'zero' : 'kitsune'; } catch { return 'kitsune'; } };
export const platformOf = (os, abi = '') => os === 'Darwin' && /^x86_64/.test(abi) ? 'macos-intel'
  : ({ WINNT: 'windows', Darwin: 'macos', Linux: 'linux' })[os] ?? null;

/** El paquete de una versión para un sistema (de Kitsune o de Kitsune Zero) y su lista de SHA-256, si la dirección
 *  es la de esa versión. */
export function releasePackage(platform, entry, release, origin = GITHUB, product = 'kitsune') {
  if (!PACKAGES[platform] || !PRODUCTS[product] || !RELEASE.test(release ?? '') || !entry || typeof entry.url !== 'string' || entry.release !== release) return null;
  const name = `${PRODUCTS[product].file}-${release}-${PACKAGES[platform]}`;
  const folder = `${origin}/v${release}/`;
  return entry.url === folder + name ? { archive: folder + name, sums: `${folder}SHA256SUMS.txt`, name } : null;
}
export const linuxPackage = (entry, release, origin = GITHUB) => releasePackage('linux', entry, release, origin);

/** El SHA-256 de `name` en un SHA256SUMS.txt («<64 cifras hex>  <nombre>»), o null. */
export function expectedSha256(text, name) {
  for (const line of String(text ?? '').split('\n')) {
    const match = /^([0-9a-f]{64}) [ *](.+)$/.exec(line.trimEnd());
    if (match && match[2] === name) return match[1];
  }
  return null;
}

/** ¿Lleva esta lista la firma de Kitsune? (`firma`, en base64) */
export async function firmaBuena(texto, firma, claves = CLAVES, crypto = globalThis.crypto) {
  let bytes;
  try { bytes = Uint8Array.fromBase64(String(firma ?? '').trim()); } catch { return false; }
  if (bytes.length !== 64) return false;
  const datos = new TextEncoder().encode(MARCA_FIRMA + String(texto ?? ''));
  for (const clave of claves) {
    try {
      const publica = await crypto.subtle.importKey('raw', Uint8Array.fromHex(clave), { name: 'Ed25519' }, false, ['verify']);
      if (await crypto.subtle.verify({ name: 'Ed25519' }, publica, bytes, datos)) return true;
    } catch { /* otra clave */ }
  }
  return false;
}

/** Los bytes de nsICryptoHash.finish(false) en hexadecimal. */
export const hex = binary => Array.from(binary, character => character.charCodeAt(0).toString(16).padStart(2, '0')).join('');

let lazy = null;
const modules = () => lazy ??= {
  ...ChromeUtils.importESModule('resource://gre/modules/AsyncShutdown.sys.mjs'),
  ...ChromeUtils.importESModule('resource://gre/modules/Downloads.sys.mjs'),
  ...ChromeUtils.importESModule('resource://gre/modules/Subprocess.sys.mjs'),
  ...ChromeUtils.importESModule('resource://gre/modules/Timer.sys.mjs'),
};
const home = () => Services.dirsvc.get('Home', Ci.nsIFile).path;
const xdg = (name, fallback) => Services.env.get(name) || PathUtils.join(home(), ...fallback);
const platform = () => platformOf(Services.appinfo.OS, Services.appinfo.XPCOMABI);
/** Dónde se prepara la versión nueva: la caché de cada sistema (Kitsune y Kitsune Zero, cada uno la suya). */
function cacheRoot() {
  // Las pruebas (solo contra 127.0.0.1) usan su carpeta: así no tocan lo que esté preparando el Kitsune de verdad.
  const test = testing() && Services.prefs.getStringPref('kitsune.update.testCacheDir', '');
  if (test) return test;
  const { name, folder } = PRODUCTS[productNow()];
  if (platform().startsWith('macos')) return PathUtils.join(home(), 'Library', 'Caches', name, 'actualizacion');
  if (platform() === 'windows') {
    let local = null;
    try { local = Services.dirsvc.get('LocalAppData', Ci.nsIFile).path; } catch { local = Services.env.get('LOCALAPPDATA'); }
    return PathUtils.join(local || Services.dirsvc.get('TmpD', Ci.nsIFile).path, name, 'actualizacion');
  }
  return PathUtils.join(xdg('XDG_CACHE_HOME', ['.cache']), folder, 'actualizacion');
}
/** La app de macOS en uso (…/Kitsune.app), o null. */
function macBundle() {
  const bundle = PathUtils.parent(PathUtils.parent(Services.dirsvc.get('GreBinD', Ci.nsIFile).path));
  return bundle?.endsWith('.app') ? bundle : null;
}
const realPath = path => {
  const file = Cc['@mozilla.org/file/local;1'].createInstance(Ci.nsIFile);
  file.initWithPath(path);
  try { file.normalize(); } catch { /* no existe */ }
  return file.path;
};
let installing = null;
// Windows: «Reiniciar ahora» pidió volver a abrir Kitsune después de instalar.
let reopen = false;
// Windows: la carpeta cuya instalación ya corre con permiso de administrador (actualizar-admin.cmd, pedido delante).
let elevated = null;
// Windows: lo que se deja hecho antes de cerrarse (prepareWindows): { folder, ready, admin }. Al cerrarse, solo lo justo
// y sin esperar a nada (installWindowsNow): si algo tardara o fallara, Kitsune no se queda a medio cerrar.
let prepared = null;
// … y la promesa de esa preparación, para «Reiniciar ahora» pulsado justo al quedar lista.
let preparing = Promise.resolve();
// Solo las pruebas cambian la lista de descargas (y solo a 127.0.0.1); entonces vale su carpeta de instalación.
const testing = () => /^http:\/\/127\.0\.0\.1:\d{2,5}\//.test(Services.prefs.getStringPref('kitsune.update.testUrl', ''));

/** ¿Se puede actualizar solo este Kitsune? (el paquete de Linux, una app de macOS o una instalación de Windows) */
async function installed() {
  if (platform() === 'linux') return !!await packagedFolder();
  if (platform().startsWith('macos')) return !!macBundle();
  return platform() === 'windows';
}

/** Windows: ¿hace falta permiso de administrador para escribir en la carpeta de Kitsune? (C:\Program Files…)
 *  Es la misma prueba que hace el instalador de Mozilla antes de pedir el permiso él solo. */
async function needsAdmin() {
  if (platform() !== 'windows') return false;
  const folder = testing() && Services.prefs.getStringPref('kitsune.update.testInstallDir', '') || Services.dirsvc.get('GreBinD', Ci.nsIFile).path;
  const probe = PathUtils.join(folder, `.kitsune-escritura-${Services.appinfo.processID}`);
  try {
    await IOUtils.writeUTF8(probe, '');
    await IOUtils.remove(probe, { ignoreAbsent: true });
    return false;
  } catch {
    return true;
  }
}

/** La carpeta del paquete de Linux en uso, o null si este Kitsune no se instaló con instalar.sh. */
async function packagedFolder() {
  const folder = testing() ? Services.prefs.getStringPref('kitsune.update.testInstallDir', '') : Services.dirsvc.get('GreBinD', Ci.nsIFile).path;
  if (!folder || !await IOUtils.exists(PathUtils.join(folder, 'instalar.sh'))) return null;
  // instalar.sh instala en $XDG_DATA_HOME/kitsune (o kitsune-zero): si este está en otro sitio, no serviría de nada.
  if (!testing() && realPath(folder) !== realPath(PathUtils.join(xdg('XDG_DATA_HOME', ['.local', 'share']), PRODUCTS[productNow()].folder))) return null;
  return folder;
}

/** SHA-256 de un archivo, a trozos para no parar la ventana con un paquete de 90 MB. */
async function sha256File(path) {
  const hasher = Cc['@mozilla.org/security/hash;1'].createInstance(Ci.nsICryptoHash);
  hasher.init(Ci.nsICryptoHash.SHA256);
  const file = Cc['@mozilla.org/file/local;1'].createInstance(Ci.nsIFile);
  file.initWithPath(path);
  const stream = Cc['@mozilla.org/network/file-input-stream;1'].createInstance(Ci.nsIFileInputStream);
  stream.init(file, -1, -1, 0);
  try {
    for (let left = stream.available(); left > 0; left = stream.available()) {
      hasher.updateFromStream(stream, Math.min(left, 4 * 1024 * 1024));
      await new Promise(resolve => Services.tm.dispatchToMainThread(resolve));
    }
  } finally { stream.close(); }
  return hex(hasher.finish(false));
}

/** Ejecuta una orden, leyendo lo que escriba (si nadie lo lee, se queda esperando), con tiempo máximo. */
async function run(command, args, timeoutMs) {
  const { Subprocess, setTimeout, clearTimeout } = modules();
  const process = await Subprocess.call({ command, arguments: args, stderr: 'stdout' });
  const timer = setTimeout(() => process.kill(), timeoutMs);
  try {
    while (await process.stdout.readString()) { /* se descarta */ }
    return (await process.wait()).exitCode;
  } finally { clearTimeout(timer); }
}

/** macOS: la app del .dmg pasa a ser la tuya, de golpe (la anterior se borra al final). */
async function installMac(folder) {
  const app = macBundle();
  const { file } = await IOUtils.readJSON(PathUtils.join(folder, READY));
  if (!app || typeof file !== 'string') return false;
  const mount = PathUtils.join(folder, 'disco');
  await IOUtils.makeDirectory(mount, { ignoreExisting: true });
  if (await run('/usr/bin/hdiutil', ['attach', PathUtils.join(folder, file), '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount], 2 * MINUTE) !== 0) return false;
  try {
    const source = (await IOUtils.getChildren(mount)).find(path => path.endsWith('.app'));
    if (!source) return false;
    const fresh = `${app}.nuevo`, previous = `${app}.anterior`;
    await IOUtils.remove(fresh, { recursive: true, ignoreAbsent: true });
    await IOUtils.remove(previous, { recursive: true, ignoreAbsent: true });
    if (await run('/usr/bin/ditto', [source, fresh], 5 * MINUTE) !== 0) return false;
    // Sin cuarentena: si no, macOS volvería a pedir «Abrir igualmente» con cada versión.
    await run('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', fresh], MINUTE);
    await IOUtils.move(app, previous);
    await IOUtils.move(fresh, app);
    await IOUtils.remove(previous, { recursive: true, ignoreAbsent: true });
    return true;
  } finally {
    await run('/usr/bin/hdiutil', ['detach', mount, '-quiet'], MINUTE);
  }
}

/** Windows, en actualizar.cmd y actualizar-admin.cmd: vuelve a :espera mientras siga abierto algún Kitsune de su carpeta
 *  (también los procesos de las pestañas, o uno que se abrió mientras tanto y se está apartando): si no, el instalador
 *  se encuentra archivos en uso. Antes solo se esperaba al proceso que se cerraba, y luego 3 s a ciegas. Los nombres le
 *  llegan por el entorno (`image`, `folder`: Unicode, sin pasar por la página de códigos). Sale con 3 si sigue abierto:
 *  si PowerShell fallara por otra cosa, se instala igual (como antes), no se queda esperando. */
export function windowsStillOpen(image, folder) {
  return [
    String.raw`"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -Command ` +
      '"$n = [IO.Path]::GetFileNameWithoutExtension($env:' + image + '); $c = $env:' + folder + String.raw`.TrimEnd('\') + '\'; ` +
      'if (@(Get-Process -Name $n -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($c, [StringComparison]::OrdinalIgnoreCase) }).Count) { exit 3 }" >nul 2>nul',
    'if errorlevel 3 if not errorlevel 4 goto espera',
  ];
}

/**
 * Windows: la orden (actualizar.cmd) que instala la versión nueva cuando Kitsune se ha cerrado del todo.
 * - El instalador no puede cambiar los archivos de un Kitsune abierto ni de sus procesos: si lo intenta, deja la
 *   instalación a medias hasta reiniciar el equipo. Así que espera a que acabe el proceso de Kitsune y a que no quede
 *   ninguno de su carpeta (windowsStillOpen); si en 2 minutos no se ha cerrado, no instala nada. Lo busca por número y por nombre: el número de un proceso
 *   que acaba se reutiliza (en Wine, enseguida, hasta para el propio tasklist).
 * - Instala en la misma carpeta (/InstallDirectoryPath): así solo pide permiso de administrador si esa carpeta lo
 *   necesita (sin ella, el instalador de Mozilla lo pide siempre). No vuelve a poner los accesos del escritorio ni de
 *   la barra de tareas que hayas quitado.
 * - Al acabar deja hecho.txt con el código del instalador («tarde» si Kitsune no se cerró): así un Kitsune que se abra
 *   mientras tanto sabe si ya está.
 * - Con «Reiniciar ahora», o si un Kitsune que se abrió mientras tanto se apartó (reabrir.txt), después lo vuelve a abrir.
 * - Si la instala actualizar-admin.cmd (carpeta de administrador, KITSUNE_ACTUALIZAR_ADMIN=1), aquí no se instala:
 *   solo se espera a que acabe (su marca hecho.txt) para volver a abrir Kitsune sin permiso de administrador.
 * Las rutas llegan por el entorno (KITSUNE_ACTUALIZAR_*), no escritas aquí: un .cmd se lee en la página de códigos
 * de la consola, y una carpeta con tildes saldría estropeada.
 */
export function windowsScript(file) {
  if (!/^[\w.-]+\.exe$/.test(file ?? '')) return null;
  return [
    '@echo off',
    'set vueltas=0',
    ':espera',
    'ping -n 2 127.0.0.1 >nul',
    'set /a vueltas+=1',
    'if %vueltas% geq 120 goto tarde',
    'tasklist /FI "PID eq %KITSUNE_ACTUALIZAR_PID%" /FI "IMAGENAME eq %KITSUNE_ACTUALIZAR_IMAGEN%" /NH 2>nul | find " %KITSUNE_ACTUALIZAR_PID% " >nul && goto espera',
    'if "%KITSUNE_ACTUALIZAR_ADMIN%"=="1" goto administrador',
    ...windowsStillOpen('KITSUNE_ACTUALIZAR_IMAGEN', 'KITSUNE_ACTUALIZAR_CARPETA'),
    `"%~dp0${file}" /S /InstallDirectoryPath="%KITSUNE_ACTUALIZAR_CARPETA%" /DesktopShortcut=false /TaskbarShortcut=false`,
    '>"%~dp0hecho.txt" echo %errorlevel%',
    'goto reabrir',
    ':tarde',
    '>"%~dp0hecho.txt" echo tarde',
    'exit /b 1',
    ':administrador',
    'set vueltas=0',
    ':instalando',
    'if exist "%~dp0hecho.txt" goto reabrir',
    'ping -n 2 127.0.0.1 >nul',
    'set /a vueltas+=1',
    'if %vueltas% lss 600 goto instalando',
    ':reabrir',
    'if "%KITSUNE_ACTUALIZAR_REABRIR%"=="1" goto abrir',
    'if exist "%~dp0reabrir.txt" goto abrir',
    'exit /b 0',
    ':abrir',
    'start "" "%KITSUNE_ACTUALIZAR_EXE%"',
    '',
  ].join('\r\n');
}

/**
 * Windows, carpeta de administrador: la orden (actualizar-admin.cmd) que corre ya con permiso de administrador.
 * Un proceso elevado no hereda el entorno de quien lo pide, así que llega todo por argumentos (Unicode, sin pasar por
 * la página de códigos): %1 el número del proceso de Kitsune, %2 su nombre y %3 su carpeta. Espera a que se cierre
 * como actualizar.cmd, instala y deja hecho.txt con el código del instalador («tarde» si Kitsune no llegó a cerrarse:
 * antes dejaba el código de la última orden, un 0). Nunca vuelve a abrir Kitsune: lo
 * abriría como administrador (eso lo hace actualizar.cmd, sin permiso).
 */
export function windowsAdminScript(file) {
  if (!/^[\w.-]+\.exe$/.test(file ?? '')) return null;
  return [
    '@echo off',
    // Para windowsStillOpen, por el entorno de este proceso (los argumentos ya vienen sin comillas ni %).
    'set "KITSUNE_IMAGEN=%~2"',
    'set "KITSUNE_CARPETA=%~3"',
    'set vueltas=0',
    ':espera',
    'ping -n 2 127.0.0.1 >nul',
    'set /a vueltas+=1',
    'if %vueltas% geq 120 goto tarde',
    'tasklist /FI "PID eq %~1" /FI "IMAGENAME eq %~2" /NH 2>nul | find " %~1 " >nul && goto espera',
    ...windowsStillOpen('KITSUNE_IMAGEN', 'KITSUNE_CARPETA'),
    `"%~dp0${file}" /S /InstallDirectoryPath="%~3" /DesktopShortcut=false /TaskbarShortcut=false`,
    '>"%~dp0hecho.txt" echo %errorlevel%',
    'exit /b',
    ':tarde',
    '>"%~dp0hecho.txt" echo tarde',
    '',
  ].join('\r\n');
}

/**
 * Windows: la ventanita «Instalando…, se abre solo» (instalando.ps1), mientras Kitsune está cerrado. Un PowerShell del
 * sistema con Windows Forms: sin nada que instalar. Los textos le llegan por el entorno (KITSUNE_AVISO_*: un .ps1 sin BOM se
 * lee en la página de códigos de Windows y las tildes saldrían mal). Mira cada medio segundo la carpeta de la versión:
 * con hecho.txt dice «Listo» (o que no se pudo) y se va a los pocos segundos; si la carpeta ya no está (la ha borrado el
 * Kitsune nuevo al abrirse), enseguida. Como mucho, cinco minutos. Una sola a la vez.
 */
export function windowsNoticeScript() {
  return [
    "$ErrorActionPreference = 'Stop'",
    "$mutex = New-Object System.Threading.Mutex($false, 'Local\\KitsuneInstalando')",
    'if (-not $mutex.WaitOne(0)) { exit }',
    `try { Add-Type -Namespace Kitsune -Name Pantalla -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'; [void][Kitsune.Pantalla]::SetProcessDPIAware() } catch { }`,
    'Add-Type -AssemblyName System.Windows.Forms, System.Drawing',
    '[System.Windows.Forms.Application]::EnableVisualStyles()',
    '$carpeta = $env:KITSUNE_AVISO_CARPETA',
    '$g = [System.Drawing.Graphics]::FromHwnd([IntPtr]::Zero); $e = $g.DpiX / 96; $g.Dispose()',
    'function px([double] $n) { [int][Math]::Round($n * $e) }',
    '$f = New-Object System.Windows.Forms.Form',
    '$f.Text = $env:KITSUNE_AVISO_TITULO',
    "$f.FormBorderStyle = 'FixedSingle'; $f.MaximizeBox = $false; $f.MinimizeBox = $false",
    "$f.StartPosition = 'CenterScreen'; $f.TopMost = $true; $f.BackColor = [System.Drawing.Color]::White",
    '$f.ClientSize = New-Object System.Drawing.Size((px 420), (px 132))',
    'try { $icono = [System.Drawing.Icon]::ExtractAssociatedIcon($env:KITSUNE_AVISO_ICONO); $f.Icon = $icono } catch { $icono = $null }',
    'if ($icono) {',
    '  $foto = New-Object System.Windows.Forms.PictureBox',
    "  $foto.SizeMode = 'Zoom'; $foto.Image = (New-Object System.Drawing.Icon($icono, (px 48), (px 48))).ToBitmap()",
    '  $foto.SetBounds((px 24), (px 26), (px 40), (px 40)); $f.Controls.Add($foto)',
    '}',
    '$titulo = New-Object System.Windows.Forms.Label',
    "$titulo.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 11)",
    '$titulo.ForeColor = [System.Drawing.Color]::FromArgb(29, 35, 33); $titulo.AutoEllipsis = $true',
    '$titulo.Text = $env:KITSUNE_AVISO_TEXTO; $titulo.SetBounds((px 80), (px 24), (px 320), (px 26)); $f.Controls.Add($titulo)',
    '$nota = New-Object System.Windows.Forms.Label',
    "$nota.Font = New-Object System.Drawing.Font('Segoe UI', 9.5)",
    '$nota.ForeColor = [System.Drawing.Color]::FromArgb(96, 104, 101)',
    '$nota.Text = $env:KITSUNE_AVISO_NOTA; $nota.SetBounds((px 80), (px 50), (px 320), (px 22)); $f.Controls.Add($nota)',
    // La barra: un tramo azul que va y viene sobre un carril gris (la de Windows, tan fina, sale negra).
    '$carril = New-Object System.Windows.Forms.Panel',
    '$carril.BackColor = [System.Drawing.Color]::FromArgb(229, 233, 238); $carril.SetBounds((px 80), (px 90), (px 316), (px 4)); $f.Controls.Add($carril)',
    '$tramo = New-Object System.Windows.Forms.Panel',
    '$tramo.BackColor = [System.Drawing.Color]::FromArgb(64, 112, 230); $tramo.SetBounds(0, 0, (px 90), (px 4)); $carril.Controls.Add($tramo)',
    '$paso = 0',
    '$mueve = New-Object System.Windows.Forms.Timer; $mueve.Interval = 16',
    '$mueve.Add_Tick({ $script:paso = ($script:paso + 1) % 120; $x = [Math]::Sin($script:paso / 120 * 2 * [Math]::PI); $tramo.Left = [int](($carril.Width - $tramo.Width) * (0.5 + 0.5 * $x)) })',
    '$inicio = Get-Date; $fin = $null',
    '$reloj = New-Object System.Windows.Forms.Timer; $reloj.Interval = 500',
    '$reloj.Add_Tick({',
    '  $ahora = Get-Date',
    '  if (-not (Test-Path -LiteralPath $carpeta)) { $f.Close(); return }',
    "  $hecho = Join-Path $carpeta 'hecho.txt'",
    '  if (-not $script:fin -and (Test-Path -LiteralPath $hecho)) {',
    '    $script:fin = $ahora',
    '    $codigo = "$(Get-Content -LiteralPath $hecho -Raw -ErrorAction SilentlyContinue)".Trim()',
    '    $mueve.Stop(); $tramo.Left = 0; $tramo.Width = $carril.Width',
    "    if ($codigo -eq '0') { $titulo.Text = $env:KITSUNE_AVISO_LISTO; $nota.Text = '' } else { $titulo.Text = $env:KITSUNE_AVISO_FALLO; $nota.Text = $env:KITSUNE_AVISO_FALLO_NOTA }",
    '  }',
    '  if (($script:fin -and ($ahora - $script:fin).TotalSeconds -gt 8) -or ($ahora - $inicio).TotalMinutes -gt 5) { $f.Close() }',
    '})',
    // Las pruebas (tests/windows/actualizar_native.mjs --sin-ventanas): la misma ventana, pero transparente y sin quitar el foco.
    "$prueba = $env:KITSUNE_AVISO_PRUEBA -eq '1'",
    'if ($prueba) { $f.Opacity = 0; $f.ShowInTaskbar = $false; $f.TopMost = $false }',
    '$f.Add_Shown({ $reloj.Start(); $mueve.Start(); if (-not $prueba) { $f.Activate() } })',
    '[void]$f.ShowDialog()',
    '',
  ].join('\r\n');
}

/** Windows: la línea con la que cmd.exe corre actualizar-admin.cmd. null si una ruta trae " o % (cmd /c las
 *  rompería): entonces no se instala solo y queda «Descargar». */
export function windowsAdminParameters(script, pid, image, folder) {
  if ([script, image, folder].some(value => typeof value !== 'string' || !value || /["%]/.test(value)) || !/^\d+$/.test(String(pid))) return null;
  return `/c ""${script}" ${pid} "${image}" "${folder}""`;
}

/** Windows: lanza `file` con permiso de administrador (ShellExecuteExW, «runas»). El aviso de Windows sale delante
 *  solo si se le da la ventana que está delante (sin ella, o desde un proceso oculto, Windows lo deja parpadeando en
 *  la barra de tareas). Devuelve false si se dice que no o si algo falla. */
function runElevated(win, file, parameters) {
  const { ctypes } = ChromeUtils.importESModule('resource://gre/modules/ctypes.sys.mjs');
  const shell32 = ctypes.open('shell32.dll');
  try {
    const text = ctypes.char16_t.ptr;
    const INFO = new ctypes.StructType('SHELLEXECUTEINFOW', [
      { cbSize: ctypes.uint32_t }, { fMask: ctypes.uint32_t }, { hwnd: ctypes.voidptr_t }, { lpVerb: text },
      { lpFile: text }, { lpParameters: text }, { lpDirectory: text }, { nShow: ctypes.int },
      { hInstApp: ctypes.voidptr_t }, { lpIDList: ctypes.voidptr_t }, { lpClass: text }, { hkeyClass: ctypes.voidptr_t },
      { dwHotKey: ctypes.uint32_t }, { hIconOrMonitor: ctypes.voidptr_t }, { hProcess: ctypes.voidptr_t },
    ]);
    const ShellExecuteExW = shell32.declare('ShellExecuteExW', ctypes.winapi_abi, ctypes.int32_t, INFO.ptr);
    const verb = ctypes.char16_t.array()('runas'), target = ctypes.char16_t.array()(file);
    const args = ctypes.char16_t.array()(parameters);
    const info = new INFO();
    info.cbSize = INFO.size;
    info.fMask = 0x100 | 0x400; // SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI
    const handle = win?.docShell?.treeOwner?.QueryInterface(Ci.nsIBaseWindow).nativeHandle;
    info.hwnd = handle ? ctypes.voidptr_t(ctypes.UInt64(BigInt(handle).toString())) : ctypes.voidptr_t(0);
    info.lpVerb = verb.addressOfElement(0);
    info.lpFile = target.addressOfElement(0);
    info.lpParameters = args.addressOfElement(0);
    info.nShow = 0; // SW_HIDE: sin ventana de consola
    return ShellExecuteExW(info.address()) !== 0;
  } catch (error) {
    console.warn('Kitsune: no se ha podido pedir permiso de administrador', error);
    return false;
  } finally {
    shell32.close();
  }
}

// Textos en el idioma de Kitsune (kitsune-i18n.sys.mjs); sin Gecko, en castellano.
const t = (spanish, english) => {
  try { return ChromeUtils.importESModule('chrome://browser/content/kitsune-i18n.sys.mjs').t(spanish, english); } catch { return spanish; }
};
/** «0.8.0-beta.10» → «0.8 beta 10» (como en el aviso de kitsune-updates). */
const releaseLabel = release => {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/.exec(release ?? '');
  if (!match) return release ?? '';
  const version = match[3] === '0' ? `${match[1]}.${match[2]}` : `${match[1]}.${match[2]}.${match[3]}`;
  return match[4] ? `${version} beta ${match[4]}` : version;
};

/** Un archivo de la carpeta, como nsIFile. */
const fileAt = path => { const file = Cc['@mozilla.org/file/local;1'].createInstance(Ci.nsIFile); file.initWithPath(path); return file; };
/** Al cerrarse: escribir (UTF-8) y borrar al momento, sin esperar a nada (ver `prepared`). */
function writeNow(path, text) {
  const out = Cc['@mozilla.org/network/file-output-stream;1'].createInstance(Ci.nsIFileOutputStream);
  out.init(fileAt(path), 0x02 | 0x08 | 0x20, 0o600, 0); // escribir, crear, vaciar
  try { const bytes = String.fromCharCode(...new TextEncoder().encode(text)); out.write(bytes, bytes.length); } finally { out.close(); }
}
function removeNow(path) { const file = fileAt(path); if (file.exists()) file.remove(false); }

/** Lanza un programa aparte y sin ventana (nsIProcess: sigue vivo cuando Kitsune se cierra). runw pide el número de
 *  argumentos: sin él lanza NS_ERROR_XPC_NOT_ENOUGH_ARGS y no arranca nada. Así, hasta la beta 9, actualizar.cmd no
 *  llegó a lanzarse nunca en Windows (medido el 07-12 en Gecko 159). */
function runHidden(exe, args) {
  const process = Cc['@mozilla.org/process/util;1'].createInstance(Ci.nsIProcess);
  process.init(fileAt(exe));
  process.startHidden = true;
  process.runw(false, args, args.length);
}

/** SessionStore de Gecko: Gecko 157 lo movió a moz-src: (ver kitsune-spaces); con uno anterior, su dirección de antes. */
function sessionStore() {
  for (const url of ['moz-src:///browser/components/sessionstore/SessionStore.sys.mjs', 'resource:///modules/sessionstore/SessionStore.sys.mjs']) {
    try { return ChromeUtils.importESModule(url).SessionStore; } catch { /* la siguiente */ }
  }
  return null;
}

/** Pide a Gecko que se cierre. true si de verdad se cierra: `Services.startup.shuttingDown` aún es false al volver de
 *  quit() (medido en Gecko 159), pero quit-application-granted ya ha llegado. */
function quitNow(flags) {
  const granted = { seen: false, observe() { this.seen = true; } };
  Services.obs.addObserver(granted, 'quit-application-granted');
  try { Services.startup.quit(flags); } finally { Services.obs.removeObserver(granted, 'quit-application-granted'); }
  return granted.seen || Services.startup.shuttingDown;
}

/** Windows: escribe la ventanita de «Instalando…» en la carpeta de la versión (antes de cerrarse: luego ya no da tiempo). */
async function writeNotice(folder) {
  await IOUtils.writeUTF8(PathUtils.join(folder, NOTICE), windowsNoticeScript());
}

/** Windows: la enseña (un proceso aparte, que sigue cuando Kitsune se ha cerrado). Sin esperar a nada. */
function showNotice(folder, release) {
  try {
    const name = PRODUCTS[productNow()].name, dir = key => Services.dirsvc.get(key, Ci.nsIFile).path;
    const texts = {
      KITSUNE_AVISO_CARPETA: folder,
      KITSUNE_AVISO_ICONO: dir('XREExeF'),
      KITSUNE_AVISO_TITULO: name,
      KITSUNE_AVISO_TEXTO: t(`Instalando ${name} ${releaseLabel(release)}…`, `Installing ${name} ${releaseLabel(release)}…`),
      KITSUNE_AVISO_NOTA: t('Se abre solo en cuanto acabe.', 'It opens by itself when it is done.'),
      KITSUNE_AVISO_LISTO: t(`Listo. Abriendo ${name}…`, `Done. Opening ${name}…`),
      KITSUNE_AVISO_FALLO: t('No se ha podido instalar.', 'It could not be installed.'),
      KITSUNE_AVISO_FALLO_NOTA: t(`${name} se abre como estaba.`, `${name} opens as it was.`),
    };
    for (const [key, value] of Object.entries(texts)) Services.env.set(key, value);
    runHidden(PathUtils.join(dir('SysD'), 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', PathUtils.join(folder, NOTICE)]);
    return true;
  } catch (error) {
    console.warn('Kitsune: no se ha podido enseñar «Instalando…»', error);
    return false;
  }
}

/** Windows: ¿se abrió este Kitsune después de `file`? (Si es el viejo y se abrió después de instalar, no se instaló.) */
async function startedAfter(file) {
  try {
    const started = Services.startup.getStartupInfo().process?.getTime?.();
    const { lastModified } = await IOUtils.stat(file);
    return Number.isFinite(started) && started > lastModified + 2000;
  } catch { return false; }
}

/** Windows: en qué está la versión `release` (ver triedState), o 'ready' si está lista, o null. */
async function folderState(folder, release) {
  let ready = null, tried = null, done = null;
  try { ready = await IOUtils.readJSON(PathUtils.join(folder, READY)); } catch { /* no está lista */ }
  try { tried = await IOUtils.readJSON(PathUtils.join(folder, TRIED)); } catch { /* no se intentó */ }
  if (tried?.release === release) {
    const doneFile = PathUtils.join(folder, DONE);
    try { done = await IOUtils.readUTF8(doneFile); } catch { /* aún no ha acabado */ }
    return triedState({ done, age: Date.now() - Date.parse(tried.at), startedAfterDone: done !== null && await startedAfter(doneFile) });
  }
  return ready?.release === release ? 'ready' : null;
}

/** Windows, carpeta de administrador: pide el permiso ahora (con Kitsune abierto y delante) y deja corriendo
 *  actualizar-admin.cmd, que instala en cuanto Kitsune se cierre. false si no se da el permiso. */
async function launchElevatedInstaller(folder, win) {
  const ready = await IOUtils.readJSON(PathUtils.join(folder, READY));
  const text = windowsAdminScript(ready?.file);
  if (!text) return false;
  const script = PathUtils.join(folder, 'actualizar-admin.cmd');
  await IOUtils.writeUTF8(script, text);
  await IOUtils.remove(PathUtils.join(folder, 'hecho.txt'), { ignoreAbsent: true });
  const dir = name => Services.dirsvc.get(name, Ci.nsIFile).path;
  const parameters = windowsAdminParameters(script, Services.appinfo.processID, PathUtils.filename(dir('XREExeF')), dir('GreBinD'));
  if (!parameters) return false;
  if (!runElevated(win, Services.env.get('ComSpec') || 'C:\\Windows\\System32\\cmd.exe', parameters)) return false;
  elevated = folder;
  return true;
}

/** Windows: deja hecho, antes de cerrarse, todo lo que se pueda: actualizar.cmd, la ventanita, y si la carpeta de Kitsune
 *  pide permiso de administrador. Sin restos de un intento anterior de esta versión. */
async function prepareWindows(folder) {
  const ready = await IOUtils.readJSON(PathUtils.join(folder, READY));
  const text = windowsScript(ready?.file);
  if (!text) return null;
  await IOUtils.writeUTF8(PathUtils.join(folder, 'actualizar.cmd'), text);
  await writeNotice(folder);
  for (const name of [DONE, REOPEN]) await IOUtils.remove(PathUtils.join(folder, name), { ignoreAbsent: true });
  return { folder, ready, admin: await needsAdmin() };
}

/** Windows, al cerrarse y sin esperar a nada: deja la versión como «intentada» y lanza actualizar.cmd aparte (nsIProcess,
 *  que no muere con Kitsune). En una carpeta de administrador, solo si el permiso ya se dio delante
 *  (launchElevatedInstaller): si no, no se lanza nada y queda lista para «Instalar y reiniciar». */
function installWindowsSafely(folder) {
  try { return installWindowsNow(folder); } catch (error) { console.warn('Kitsune: no se ha podido instalar la versión nueva', error); return false; }
}
function installWindowsNow(folder) {
  if (prepared?.folder !== folder) return false;
  const admin = elevated === folder;
  if (!admin && prepared.admin) return false;
  const dir = name => Services.dirsvc.get(name, Ci.nsIFile).path;
  const env = {
    KITSUNE_ACTUALIZAR_PID: String(Services.appinfo.processID),
    KITSUNE_ACTUALIZAR_CARPETA: dir('GreBinD'),
    KITSUNE_ACTUALIZAR_EXE: dir('XREExeF'),
    KITSUNE_ACTUALIZAR_IMAGEN: PathUtils.filename(dir('XREExeF')),
    KITSUNE_ACTUALIZAR_REABRIR: reopen ? '1' : '',
    KITSUNE_ACTUALIZAR_ADMIN: admin ? '1' : '',
    // Al volver a abrirse (con «Reiniciar ahora» o porque otro Kitsune se apartó), con este mismo perfil, como cuando
    // Gecko se reinicia (AppShutdown::MaybeDoRestart).
    XRE_PROFILE_PATH: dir('ProfD'), XRE_PROFILE_LOCAL_PATH: dir('ProfLD'),
  };
  for (const [name, value] of Object.entries(env)) Services.env.set(name, value);
  // De «listo» a «intentado»: la próxima apertura mira si se instaló (resume).
  writeNow(PathUtils.join(folder, TRIED), JSON.stringify({ ...prepared.ready, at: new Date().toISOString() }));
  removeNow(PathUtils.join(folder, READY));
  // Con permiso de administrador ya instala actualizar-admin.cmd; actualizar.cmd solo hace falta para volver a abrir.
  if (!admin || reopen) runHidden(Services.env.get('ComSpec') || 'C:\\Windows\\System32\\cmd.exe', ['/c', PathUtils.join(folder, 'actualizar.cmd')]);
  return true;
}

export const KitsuneUpdater = {
  /** ¿Puede este Kitsune actualizarse solo? */
  async available() {
    return !!platform() && Services.prefs.getBoolPref('kitsune.update.auto', ['linux', 'windows'].includes(platform())) && await installed();
  },

  /** Descarga, comprueba y deja lista la versión; la instala al cerrar. Devuelve su carpeta o lanza. */
  async stage({ release, entry, origin = GITHUB }) {
    const found = releasePackage(platform(), entry, release, origin, productNow());
    if (!found) throw new Error('La dirección del paquete no es la de esa versión de Kitsune.');
    if (Services.prefs.getStringPref(FAILED, '') === release) throw new Error('Esta versión no se pudo instalar sola; queda «Descargar».');
    const folder = PathUtils.join(cacheRoot(), release);
    // Windows: el instalador de esta versión puede estar aún trabajando (se volvió a abrir Kitsune enseguida).
    if (await IOUtils.exists(PathUtils.join(folder, TRIED))) throw new Error('Esta versión ya se está instalando.');
    const ready = PathUtils.join(folder, READY);
    if (await IOUtils.exists(ready) && (await IOUtils.readJSON(ready))?.release === release) {
      this.installAtQuit(folder);
      return folder;
    }
    await IOUtils.remove(folder, { recursive: true, ignoreAbsent: true });
    await IOUtils.makeDirectory(folder, { createAncestors: true, permissions: 0o700 });
    try {
      const ask = address => fetch(address, { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
      const response = await ask(found.sums);
      const sums = response.ok ? await response.text() : '';
      const signature = await ask(`${found.sums}.firma`).then(answer => (answer.ok ? answer.text() : ''), () => '');
      // Las pruebas (solo contra 127.0.0.1) van sin firma.
      if (!testing() && !await firmaBuena(sums, signature)) throw new Error('La lista de la versión no lleva la firma de Kitsune.');
      const expected = expectedSha256(sums, found.name);
      if (!expected) throw new Error('La versión no trae el SHA-256 de su paquete.');
      const archive = PathUtils.join(folder, found.name);
      await modules().Downloads.fetch(found.archive, archive);
      if (await sha256File(archive) !== expected) throw new Error('El paquete descargado no coincide con su SHA-256.');
      if (platform() === 'linux') {
        const tar = await modules().Subprocess.pathSearch('tar');
        if (await run(tar, ['-xJf', archive, '-C', folder, '--no-same-owner'], 5 * MINUTE) !== 0) throw new Error('No se ha podido descomprimir el paquete.');
        await IOUtils.remove(archive);
        for (const name of ['instalar.sh', 'kitsune']) {
          if (!await IOUtils.exists(PathUtils.join(folder, PRODUCTS[productNow()].folder, name))) throw new Error('Al paquete le falta ' + name + '.');
        }
      }
      await IOUtils.writeJSON(ready, { release, sha256: expected, file: found.name, at: new Date().toISOString() });
    } catch (error) {
      await IOUtils.remove(folder, { recursive: true, ignoreAbsent: true });
      throw error;
    }
    this.installAtQuit(folder);
    return folder;
  },

  /** Al abrirse: una versión ya preparada en otra sesión (más nueva que la instalada) se instala al cerrar; y en Windows,
   *  una que se intentó instalar dice en qué está. { release, state: 'ready' | 'installed' | 'installing' | 'waiting',
   *  folder }, o null. */
  async resume(installed, newer) {
    const root = cacheRoot();
    if (!await IOUtils.exists(root)) return null;
    let found = null;
    for (const folder of await IOUtils.getChildren(root)) {
      const release = PathUtils.filename(folder);
      const state = newer(release, installed) === 1 ? await folderState(folder, release) : null;
      if (state === 'ready' && found?.state !== 'ready') {
        found = { release, state, folder };
        this.installAtQuit(folder);
      } else if (state && state !== 'ready' && state !== 'failed') {
        // Windows: se está instalando, o ya está y este Kitsune es el de antes.
        found ??= { release, state, folder };
      } else {
        // Windows: se intentó y sigue la versión vieja (falló el instalador, o Kitsune no llegó a cerrarse). Sin el
        // permiso de administrador ya no se llega aquí: entonces no se intenta (queda lista, ver installWindowsNow).
        if (state === 'failed') Services.prefs.setStringPref(FAILED, release);
        // Ya instalada, más vieja o a medias: sobra.
        await IOUtils.remove(folder, { recursive: true, ignoreAbsent: true });
      }
    }
    return found;
  },

  /** Windows: en qué está la versión `release` ('ready', 'installed', 'installing', 'waiting', 'failed'), o null. */
  async state(release) {
    if (platform() !== 'windows' || !RELEASE.test(release ?? '')) return null;
    const folder = PathUtils.join(cacheRoot(), release);
    return await IOUtils.exists(folder) ? folderState(folder, release) : null;
  },

  /** Windows: este Kitsune se ha abierto con los archivos de antes mientras otro instala la versión nueva. Se aparta: pide
   *  que lo vuelva a abrir actualizar.cmd (reabrir.txt), enseña «Instalando…» y se cierra, con sus pestañas. Una sola vez
   *  por versión (reabrir.txt ya estaba: no se aparta), y no si el instalador ya ha acabado. true si se cierra. */
  async stepAside({ release, folder }) {
    if (platform() !== 'windows') return false;
    const reopenFile = PathUtils.join(folder, REOPEN);
    if (await IOUtils.exists(reopenFile)) return false;
    // Primero la petición y luego mirar si ha acabado: actualizar.cmd escribe hecho.txt antes de mirar reabrir.txt, así
    // que si aquí aún no hay hecho.txt, la verá.
    await IOUtils.writeUTF8(reopenFile, '');
    if (await IOUtils.exists(PathUtils.join(folder, DONE))) {
      await IOUtils.remove(reopenFile, { ignoreAbsent: true });
      return false;
    }
    // Desde aquí, pase lo que pase, se cierra: si no, se quedaría abierto con el instalador ya en marcha. (Con la
    // dirección de antes de SessionStore, que en Gecko 159 ya no está, esto lanzaba y no se cerraba: los archivos
    // seguían en uso y la instalación fallaba.)
    try { await writeNotice(folder); } catch { /* sin ventanita */ }
    // Las pestañas, ya abiertas: así se guardan y vuelven al abrirse ya nuevo.
    const restored = sessionStore()?.promiseAllWindowsRestored;
    try { await Promise.race([restored ?? Promise.resolve(), new Promise(resolve => modules().setTimeout(resolve, 10000))]); } catch { /* da igual */ }
    Services.prefs.setBoolPref('browser.sessionstore.resume_session_once', true);
    if (!quitNow(Ci.nsIAppStartup.eAttemptQuit)) {
      // Algo ha parado el cierre: sigue abierto, así que no hay que volver a abrirlo.
      await IOUtils.remove(reopenFile, { ignoreAbsent: true }).catch(() => {});
      return false;
    }
    showNotice(folder, release);
    return true;
  },

  installAtQuit(folder) {
    if (installing) return;
    installing = folder;
    // Windows: todo lo que haya que esperar, ahora; al cerrarse, solo lo inmediato (ver `prepared`).
    if (platform() === 'windows') preparing = prepareWindows(folder).then(ready => { prepared = ready; }, () => { prepared = null; });
    // En Windows, sin promesas: el bloqueo acaba en cuanto se ha lanzado actualizar.cmd.
    modules().AsyncShutdown.appShutdownConfirmed.addBlocker('Kitsune: instalar la versión nueva',
      () => (platform() === 'windows' ? installWindowsSafely(folder) : this.install(folder)));
  },

  /** Lo que se hace al cerrar. Si ha ido bien, fuera lo preparado (en Windows, en la próxima apertura). */
  async install(folder) {
    try {
      let done = false;
      if (platform() === 'linux') done = await run('/bin/sh', [PathUtils.join(folder, PRODUCTS[productNow()].folder, 'instalar.sh')], 2 * MINUTE) === 0;
      else if (platform().startsWith('macos')) done = await installMac(folder);
      else if (platform() === 'windows') return installWindowsNow(folder);
      if (done) await IOUtils.remove(folder, { recursive: true, ignoreAbsent: true });
      return done;
    } catch {
      return false;
    }
  },

  /** Windows: ¿instalarla pide permiso de administrador? (Kitsune en C:\Program Files) */
  needsAdmin,

  /** «Reiniciar ahora» («Instalar y reiniciar»): se cierra como siempre (preguntando si hay descargas, etc.) y vuelve
   *  a abrir. `win`, la ventana del aviso: en Windows, el permiso de administrador se pide delante de ella. */
  async restart(win) {
    const cancel = Cc['@mozilla.org/supports-PRBool;1'].createInstance(Ci.nsISupportsPRBool);
    Services.obs.notifyObservers(cancel, 'quit-application-requested', 'restart');
    if (cancel.data) return;
    if (platform() !== 'windows' || !installing) {
      Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit | Ci.nsIAppStartup.eRestart);
      return;
    }
    await preparing;
    // Sin preparar (no se pudo escribir actualizar.cmd), al cerrarse no se instalaría nada: mejor un reinicio normal que
    // cerrarse y no volver.
    if (prepared?.folder !== installing) {
      Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit | Ci.nsIAppStartup.eRestart);
      return;
    }
    // Windows en C:\Program Files: el permiso, ahora y delante; si se dice que no, Kitsune sigue abierto como estaba.
    if (elevated !== installing && prepared.admin && !await launchElevatedInstaller(installing, win)) return;
    // Windows: Gecko volvería a abrir el Kitsune viejo antes de que el instalador pudiera cambiarlo. Se cierra sin
    // más y lo vuelve a abrir actualizar.cmd, ya nuevo y con las pestañas de ahora, como tras un reinicio.
    const SESSION = 'browser.sessionstore.resume_session_once';
    const resumed = Services.prefs.getBoolPref(SESSION, false);
    const folder = installing, release = PathUtils.filename(folder);
    reopen = true;
    Services.prefs.setBoolPref(SESSION, true);
    // Antes miraba Services.startup.shuttingDown, que en Gecko 159 aún es false al volver de quit(): no salía la ventanita
    // y actualizar.cmd no volvía a abrir Kitsune (Risco, 24-11: lo abrió a mano y siguió con la versión vieja).
    if (quitNow(Ci.nsIAppStartup.eAttemptQuit)) {
      // Mientras se instala, «Instalando…, se abre solo».
      showNotice(folder, release);
      return;
    }
    reopen = false;
    if (!resumed) Services.prefs.clearUserPref(SESSION);
  },
};
