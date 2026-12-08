"""Kitsune Zero · las descargas, en el motor real (perfil temporal, sin ventana en pantalla).

Risco (08-12): la isla ya no se convierte en la descarga; surge un botón redondo a su derecha, con su rueda, y al
pulsarlo, un desplegable con cada descarga.

1. Al empezar una descarga surge el botón a la derecha de la isla, a su altura, y la isla sigue siendo la isla
   (el dominio a la vista, sin aviso ni actividad); la rueda avanza.
2. El panel de Gecko no se abre solo (ni con browser.download.alwaysOpenPanel ni la primera vez).
3. Mientras se descarga, la isla se usa como siempre y el botón sigue su borde derecho (también escribiendo).
4. En la pestaña nueva, junto al buscador del centro.
5. Al acabar, ✓ (data-phase="done"); al pulsarlo, el desplegable con la descarga terminada; Esc lo cierra y, visto,
   el botón se va solo al rato.
6. Sin Zero no queda nada y el panel de Gecko vuelve a ser el suyo.

--zero-del-repo: Zero sale de zero/ del repositorio (ver zero_harness.py).
"""
import argparse
import http.server
import json
from pathlib import Path
import tempfile
import threading
import time

from browser_smoke import WebDriver, prepare_profile, eventually
import zero_harness

SIZE = 2_000_000


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith(('/informe', '/lento')):
            # Un archivo que llega despacio (unos 2,5 s, o unos 16 s el lento), para ver el progreso.
            slow = self.path.startswith('/lento')
            self.send_response(200)
            self.send_header('Content-Type', 'application/octet-stream')
            self.send_header('Content-Disposition', f'attachment; filename="{"lento" if slow else "informe"}-zorros.bin"')
            self.send_header('Content-Length', str(SIZE))
            self.end_headers()
            chunk = b'z' * 100_000
            try:
                for _ in range(SIZE // len(chunk)):
                    self.wfile.write(chunk); self.wfile.flush(); time.sleep(0.8 if slow else 0.12)
            except OSError:
                pass  # la prueba ya acabó y cerró
            return
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.end_headers()
        self.wfile.write(b'<!doctype html><meta charset=utf-8><title>Web</title><h1>Una web</h1>')

    def log_message(self, *args):
        pass


STATE = """
const button = document.getElementById('zero-downloads'); const toolbox = document.getElementById('navigator-toolbox');
const sheet = document.getElementById('zero-downloads-sheet');
const b = button?.getBoundingClientRect(), t = toolbox.getBoundingClientRect();
const arc = button?.querySelector('.zero-dl-arc');
return { exists: !!button, shown: !!button?.hasAttribute('shown'), phase: button?.getAttribute('data-phase') ?? '',
         offset: arc && !button.hasAttribute('spinning') ? parseFloat(arc.style.strokeDashoffset) : null,
         left: b?.left ?? 0, mid: b ? b.top + b.height / 2 : 0, size: b?.width ?? 0,
         islandRight: t.right, islandMid: t.top + t.height / 2, islandWidth: t.width, island: toolbox.getAttribute('zero-island') ?? '',
         alert: toolbox.hasAttribute('zero-island-alert') || toolbox.hasAttribute('zero-island-live'),
         host: Number(getComputedStyle(document.getElementById('zero-host')).opacity),
         gecko: !!DownloadsPanel.isPanelShowing || !!DownloadsPanel._waitingDataForOpen,
         open: !!sheet?.hasAttribute('open'),
         rows: sheet ? [...sheet.querySelectorAll('.zero-dl-item')].map(r => [r.querySelector('.zero-dl-name').textContent, r.getAttribute('data-state')]) : [] };
"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--browser', type=Path, default=Path.home() / '.local/share/kitsune-browser/engine/current/kitsune')
    parser.add_argument('--zero-del-repo', action='store_true')
    args = parser.parse_args()
    root = Path(tempfile.mkdtemp(prefix='kitsune-zero-descargas-'))
    evidence = root / 'evidence'; evidence.mkdir()
    profile, downloads = prepare_profile(root)
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f'http://127.0.0.1:{server.server_port}'
    report = {'root': str(root), 'checks': []}
    driver = None

    def check(name):
        report['checks'].append(name); print('PASS ' + name, flush=True)

    def chrome(script, arguments=()):
        driver.context('chrome'); return driver.script(script, list(arguments))

    def state():
        return chrome(STATE)

    def until(condition, timeout=8):
        try:
            return eventually(condition, timeout=timeout)
        except AssertionError as error:
            raise AssertionError(f'{error} · {state()}') from None

    def beside(s):
        # A la derecha de la isla (8 px) y centrado en su altura.
        return abs(s['left'] - (s['islandRight'] + 8)) < 1.5 and abs(s['mid'] - s['islandMid']) < 1.5

    try:
        driver = WebDriver(profile, evidence, browser=args.browser)
        zero_harness.prepare(chrome, args.zero_del_repo)
        driver.navigate(origin + '/')
        eventually(lambda: chrome("return !!document.getElementById('kitsune-zero-key')"), timeout=10)
        chrome("document.getElementById('kitsune-zero-key').doCommand()")
        eventually(lambda: chrome("return !!document.getElementById('zero-downloads')"), timeout=5)
        assert not state()['shown'], 'sin descargas no hay botón'
        # Que Gecko quisiera abrir su panel: siempre y como si fuera la primera descarga.
        chrome("Services.prefs.setBoolPref('browser.download.alwaysOpenPanel', true); Services.prefs.setBoolPref('browser.download.panel.shown', false)")

        chrome("gBrowser.selectedBrowser.loadURI(Services.io.newURI(arguments[0]), { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() })", [origin + '/lento'])
        offsets = []
        def downloading():
            s = state()
            if s['offset'] is not None and s['phase'] == 'active':
                offsets.append(s['offset'])
            return s['shown'] and s['phase'] == 'active' and beside(s) and len(set(offsets)) >= 2
        until(downloading, timeout=12)
        assert offsets == sorted(offsets, reverse=True), offsets  # la rueda solo avanza
        s = state()
        assert not s['alert'] and s['host'] > 0.95 and abs(s['islandWidth'] - 176) < 1, s
        check('Al descargar surge el botón a la derecha de la isla, con su rueda, y la isla sigue siendo la isla')
        assert not state()['gecko']
        check('El panel de Gecko no se abre solo (alwaysOpenPanel y primera vez)')

        chrome("gURLBar.focus()")
        until(lambda: (s := state())['island'] == 'typing' and s['islandWidth'] > 300 and beside(s), timeout=5)
        chrome("gURLBar.value = 'zorros'")
        assert chrome("return gURLBar.value") == 'zorros'
        chrome("gURLBar.value = ''; gURLBar.blur(); gBrowser.selectedBrowser.focus()")
        until(lambda: (s := state())['island'] == '' and abs(s['islandWidth'] - 176) < 1 and beside(s), timeout=5)
        check('Mientras se descarga, la isla se usa como siempre y el botón sigue su borde derecho')

        chrome("gBrowser.selectedTab = gBrowser.addTrustedTab('about:newtab')")
        until(lambda: chrome("return document.documentElement.hasAttribute('zero-empty')"), timeout=5)
        until(lambda: (s := state())['shown'] and s['size'] > 40 and beside(s), timeout=5)
        chrome("gBrowser.removeTab(gBrowser.selectedTab)")
        check('En la pestaña nueva, junto al buscador del centro y de su alto')

        until(lambda: state()['phase'] == 'done', timeout=30)
        chrome("document.getElementById('zero-downloads').click()")
        until(lambda: (s := state())['open'] and ['lento-zorros.bin', 'done'] in s['rows'], timeout=5)
        assert chrome("return document.activeElement?.classList.contains('zero-dl-main')"), 'con el teclado, el foco en la descarga'
        chrome("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
        until(lambda: not state()['open'], timeout=3)
        until(lambda: not state()['shown'], timeout=12)
        check('Al acabar, ✓; el desplegable la enseña, Esc lo cierra y, vista, el botón se va solo')

        chrome("document.getElementById('kitsune-zero-key').doCommand()")
        eventually(lambda: chrome("return !document.getElementById('zero-downloads') && !document.getElementById('zero-downloads-sheet') && !DownloadsPanel.showPanel.toString().startsWith('(')"), timeout=5)
        check('Sin Zero no queda nada y el panel de Gecko vuelve a ser el suyo')
        report['status'] = 'passed'
    finally:
        if driver: driver.close()
        server.shutdown()
        (evidence / 'report.json').write_text(json.dumps(report, indent=2, ensure_ascii=False))
        print(str(evidence), flush=True)


if __name__ == '__main__': main()
