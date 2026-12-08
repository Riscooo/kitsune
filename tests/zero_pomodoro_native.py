"""Kitsune Zero · el pomodoro, en el motor real (perfil temporal, sin ventana en pantalla).

El tiempo se adelanta con el reloj del módulo (clock.now), para no esperar 25 minutos. El toque del final y el
aviso en la barra de tareas se sustituyen por un registro (la prueba no hace sonar nada).

1. Apagado de serie: no hay reloj y en los ajustes solo sale el interruptor «Pomodoro».
2. Al encenderlo sale arriba a la derecha, en el marco (sin tocar la tarjeta ni pegarse a la curva de la esquina;
   Risco, 15-10), y las filas de tiempos, descanso, guía y sonido.
3. Se entiende sin pasar el ratón (Risco, 08-12: «no me entero de cuándo he acabado»): parado dice los minutos y
   lleva un ▶ (no es un aro lleno, que parecía un botón de grabar); un clic empieza y la píldora dice los minutos
   que quedan; con el ratón encima se abre la tarjeta con la hora, saltar y reiniciar; el aro se va cerrando.
4. Es uno para todas las ventanas: otra ventana en Zero enseña lo mismo.
5. El último minuto, un halo respira alrededor del aro («ending»), con opacidad y transform (sin repintar).
6. Al acabar el trabajo (descanso suave): «terminado» se queda hasta que se atiende (respira, dice «Descanso de
   5 min» y tiene su botón), la isla avisa y suena el toque una vez; minutos después sigue ahí. Su botón empieza
   el descanso.
7. Al acabar el descanso, lo mismo con «Trabajo de 25 min» y el toque de vuelta; nada empieza solo.
8. Descanso estricto: al acabar el trabajo el descanso empieza solo y un cristal tapa la web (no la isla ni el
   raíl) con la guía y el tiempo; soltar «Mantén para saltar» antes de tiempo no salta y mantenerlo 1,5 s sí
   (y sigue el trabajo).
9. Con la web ampliada el reloj no está (decisión de Risco, 15-10); el tiempo sigue, al terminar se enciende el
   tirador de arriba y al salir el reloj dice «terminado».
10. Un clic en la hora no pausa (solo el aro y los botones), y con el teclado se abre igual que con el ratón.
11. Al cerrarse, sin tirones (Risco, 15-10): la hora se apaga en su sitio y la píldora se recoge sin saltos.
12. Apagarlo desde los ajustes: sus filas se recogen y el panel no da un salto al quitarlas; apagado no queda nada.
13. Al encenderlo no aparece de golpe (Risco, 15-10: «sale demasiado brusco»): se funde (sin rebote: nada rebota
    en Zero) y su aro se dibuja; al apagarlo se funde antes de irse.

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

MIN = 60_000


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.end_headers()
        self.wfile.write(b'<!doctype html><meta charset=utf-8><title>Kioto</title><body style="margin:0;background:#fbfaf7"><h1>Los zorros de Kioto</h1>')

    def log_message(self, *args):
        pass


POMO = """
const box = el => { const r = el?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom } : null; };
const seen = el => !!el && el.getBoundingClientRect().width > 2 && getComputedStyle(el).visibility !== 'hidden' && Number(getComputedStyle(el).opacity) > 0.5;
const pomo = document.getElementById('zero-pomo'); const brk = document.getElementById('zero-break');
const notch = document.getElementById('zero-notch');
const q = s => pomo?.querySelector(s);
return {
  pomo: pomo ? { box: box(pomo), seen: seen(pomo), status: pomo.getAttribute('status'), phase: pomo.getAttribute('phase'),
                 running: pomo.getAttribute('status') === 'running', ending: pomo.hasAttribute('ending'),
                 minutes: q('.zp-num')?.textContent.trim() ?? '', faceSeen: seen(q('.zp-now')), playSeen: Number(getComputedStyle(q('.zp-play')).opacity) > 0.5,
                 call: q('.zp-call')?.textContent.trim() ?? '', doneSeen: seen(q('.zp-done')), note: q('.zp-note')?.textContent.trim() ?? '',
                 big: q('.zp-big')?.textContent.trim() ?? '', cardSeen: seen(q('.zp-card')),
                 says: q('.zp-ring')?.getAttribute('aria-label') ?? '',
                 progress: Number(pomo.style.getPropertyValue('--zp-p') || 'NaN') } : null,
  card: box(document.getElementById('tabbrowser-tabpanels')), W: innerWidth,
  rows: [...document.querySelectorAll('#zero-settings .zero-row')].map(r => r.textContent.trim()),
  alert: document.getElementById('navigator-toolbox').hasAttribute('zero-island-alert') ? document.getElementById('zero-island-msg').textContent.trim() : '',
  brk: brk ? { seen: seen(brk), box: box(brk), text: brk.textContent.replace(/\\s+/g, ' ').trim() } : null,
  island: box(document.getElementById('nav-bar')), rail: box(document.getElementById('zero-rail')),
  notch: notch ? { seen: seen(notch), w: notch.getBoundingClientRect().width } : null,
  done: document.documentElement.getAttribute('zero-pomo-done'),
  full: document.documentElement.hasAttribute('zero-full'),
  signals: window.__signals ?? [],
};
"""
MODULE = "ChromeUtils.importESModule('chrome://browser/content/zero/zero-pomodoro.sys.mjs')"
CLOCK = f"{MODULE}.clock"
# Las animaciones que no paran (el halo del último minuto, el brillo de terminado): solo opacidad y transform.
ENDLESS = """const box = document.getElementById(arguments[0]); const own = ['offset', 'easing', 'composite', 'computedOffset', 'simulateComputeValuesFailure'];
    const anims = document.getAnimations().filter(a => a.effect?.getTiming().iterations === Infinity && box?.contains(a.effect.target));
    return { count: anims.length, props: [...new Set(anims.flatMap(a => a.effect.getKeyframes().flatMap(k => Object.keys(k).filter(p => !own.includes(p)))))] };"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--browser', type=Path, default=Path.home() / '.local/share/kitsune-browser/engine/current/kitsune')
    parser.add_argument('--zero-del-repo', action='store_true')
    args = parser.parse_args()
    root = Path(tempfile.mkdtemp(prefix='kitsune-zero-pomo-'))
    evidence = root / 'evidence'; evidence.mkdir()
    profile, _ = prepare_profile(root)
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
        return chrome(POMO)

    def until(condition, timeout=6):
        try:
            return eventually(condition, timeout=timeout)
        except AssertionError as error:
            raise AssertionError(f'{error} · {state()}') from None

    def element(selector):
        driver.context('chrome')
        return driver.command('POST', '/element', {'using': 'css selector', 'value': selector})

    def click(selector):
        driver.context('chrome')
        driver.command('POST', f"/element/{list(element(selector).values())[0]}/click", {})

    def pointer(actions):
        driver.context('chrome')
        driver.command('POST', '/actions', {'actions': [{'type': 'pointer', 'id': 'raton', 'parameters': {'pointerType': 'mouse'}, 'actions': actions}]})

    def away():
        pointer([{'type': 'pointerMove', 'origin': 'viewport', 'x': 700, 'y': 600}])

    def forward(ms):
        # Adelanta el reloj del pomodoro (y espera a su siguiente segundo).
        chrome(f"const c = {CLOCK}; const before = c.now; const extra = arguments[0]; c.now = () => before() + extra;", [ms])
        time.sleep(1.3)

    def sounds():
        return [s for s in state()['signals'] if s.startswith('sound')]

    try:
        driver = WebDriver(profile, evidence, browser=args.browser)
        zero_harness.prepare(chrome, args.zero_del_repo)
        driver.navigate(origin + '/kioto')
        eventually(lambda: chrome("return !!document.getElementById('kitsune-zero-key')"), timeout=10)
        chrome("document.getElementById('kitsune-zero-key').doCommand()")
        until(lambda: chrome("return !!document.getElementById('zero-mark')"))
        # Ni toque ni barra de tareas de verdad: se apuntan.
        chrome(f"const M = {MODULE}; window.__signals = []; M.signals.sound = (w, kind) => window.__signals.push('sound:' + kind); M.signals.attention = () => window.__signals.push('attention');")

        s = state()
        assert s['pomo'] is None or not s['pomo']['seen'], s
        click('#zero-mark')
        until(lambda: [r for r in state()['rows'] if r.startswith('Pomodoro')])
        rows = state()['rows']
        assert not any(r.startswith(('Tiempos', 'Descanso', 'Guía', 'Sonido')) for r in rows), rows
        check('Apagado de serie: no hay reloj y en los ajustes solo sale el interruptor')

        click('#zero-settings [data-pref="pomodoro"]')
        # Ya quieto (entra con su animación: ver 13).
        until(lambda: state()['pomo'] and state()['pomo']['seen'] and chrome(
            "return document.getElementById('zero-pomo').getAnimations({ subtree: true }).filter(a => a.constructor.name !== 'CSSTransition').length") == 0)
        s = state()
        p, card = s['pomo']['box'], s['card']
        # Arriba a la derecha, pero sin pegarse al borde (Risco, 15-10): la esquina redonda de la píldora, a 8 px o
        # más de la curva de la esquina de la ventana (48 px de radio).
        r = p['h'] / 2
        c = (s['W'] - (p['right'] - r), p['y'] + r)
        gap = 48 - ((48 - c[0]) ** 2 + (48 - c[1]) ** 2) ** 0.5 - r
        assert p['bottom'] <= card['y'] and s['W'] - p['right'] <= 40 and p['h'] <= 34 and gap >= 8, f'reloj a {gap:.1f} px de la curva · {s}'
        until(lambda: all(any(r.startswith(name) for r in state()['rows']) for name in ('Tiempos', 'Descanso', 'Guía', 'Sonido')))
        chrome("document.getElementById('zero-mark').click()")  # cierra los ajustes
        check('Al encenderlo sale arriba a la derecha, en el marco, y las filas de tiempos, descanso, guía y sonido')

        # Parado, sin el ratón encima: los minutos y un ▶ (no un aro lleno).
        s = state()['pomo']
        assert s['status'] == 'idle' and s['faceSeen'] and s['minutes'] == '25' and s['playSeen'] and 'Empezar' in s['says'], s
        click('#zero-pomo .zp-ring')
        until(lambda: state()['pomo']['running'] and state()['pomo']['phase'] == 'work')
        s = state()['pomo']
        assert s['faceSeen'] and s['minutes'] in ('25', '24') and not s['cardSeen'] and not s['playSeen'], s
        pointer([{'type': 'pointerMove', 'origin': element('#zero-pomo'), 'x': 0, 'y': 0}])
        until(lambda: state()['pomo']['cardSeen'] and state()['pomo']['big'] in ('25:00', '24:59', '24:58', '24:57') and 'Trabajo 1 de 4' in state()['pomo']['says'])
        assert chrome("return ['skip', 'reset'].every(a => document.querySelector(`#zero-pomo [data-action=${a}]`).getBoundingClientRect().width > 10)")
        first = state()['pomo']['progress']
        forward(10 * MIN)
        until(lambda: state()['pomo']['progress'] > first + 0.3 and state()['pomo']['big'].startswith(('15:00', '14:5')))
        away()
        until(lambda: not state()['pomo']['cardSeen'] and state()['pomo']['minutes'] == '15')
        check('Se entiende sin el ratón: parado, los minutos y ▶; corriendo, los minutos que quedan; encima, la tarjeta; el aro se cierra')

        chrome("window.__otra = OpenBrowserWindow();")
        until(lambda: chrome("return !!window.__otra.gBrowserInit?.delayedStartupFinished && !!window.__otra.document.getElementById('kitsune-zero-key')"), timeout=15)
        chrome("const d = window.__otra.document; if (!d.documentElement.hasAttribute('zero')) d.getElementById('kitsune-zero-key').doCommand();")  # desde Zero ya nace en Zero
        until(lambda: chrome("const p = window.__otra.document.getElementById('zero-pomo'); return !!p && p.getAttribute('phase') === 'work' && p.getAttribute('status') === 'running'"), timeout=8)
        chrome("window.__otra.close(); delete window.__otra;")
        check('Es uno para todas las ventanas: otra ventana en Zero lo enseña igual')

        forward(14 * MIN + 20_000)
        until(lambda: state()['pomo']['ending'])
        moving = chrome(ENDLESS, ['zero-pomo'])
        assert moving['count'] >= 1 and set(moving['props']) <= {'opacity', 'transform'}, f'animaciones que no paran en el pomodoro: {moving}'
        check('El último minuto, un halo respira alrededor del aro')

        forward(MIN)
        until(lambda: state()['pomo']['status'] == 'done' and state()['pomo']['phase'] == 'waiting' and 'Trabajo terminado' in state()['alert'])
        s = state()
        assert s['pomo']['doneSeen'] and s['pomo']['call'] == 'Descanso de 5 min' and s['done'] == 'work', s
        assert sounds() == ['sound:work'], s['signals']
        moving = chrome(ENDLESS, ['zero-pomo'])
        assert moving['count'] >= 1 and set(moving['props']) <= {'opacity', 'transform'}, f'terminado no respira (o repinta): {moving}'
        forward(3 * MIN)
        s = state()
        assert s['pomo']['status'] == 'done' and s['pomo']['phase'] == 'waiting' and s['pomo']['note'] == 'hace 3 min' and sounds() == ['sound:work'], s
        click('#zero-pomo .zp-go')
        until(lambda: state()['pomo']['running'] and state()['pomo']['phase'] == 'short' and state()['done'] is None)
        check('Al acabar el trabajo, «terminado» se queda hasta que se atiende (con la isla y un toque); su botón empieza el descanso')

        forward(5 * MIN + 2000)
        until(lambda: state()['pomo']['status'] == 'done' and state()['pomo']['phase'] == 'waiting' and 'Descanso terminado' in state()['alert'])
        s = state()
        assert s['pomo']['call'] == 'Trabajo de 25 min' and s['done'] == 'rest' and sounds() == ['sound:work', 'sound:rest'], s
        forward(MIN)
        assert state()['pomo']['status'] == 'done', state()
        check('Al acabar el descanso, «Trabajo de 25 min» espera a que se pulse')

        chrome("Services.prefs.setStringPref('kitsune.zero.pomodoro.break', 'strict')")
        click('#zero-pomo .zp-ring')
        until(lambda: state()['pomo']['running'] and state()['pomo']['phase'] == 'work')
        forward(25 * MIN + 2000)
        until(lambda: state()['brk'] and state()['brk']['seen'] and state()['pomo']['phase'] == 'short' and state()['pomo']['running'])
        # El cristal entra con su animación: se mide cuando ya ha llegado.
        until(lambda: (s := state())['brk'] and abs(s['brk']['box']['x'] - s['card']['x']) <= 2 and abs(s['brk']['box']['w'] - s['card']['w']) <= 2)
        s = state()
        b = s['brk']['box']
        # (Lo que dice la isla no se comprueba aquí: el logro del primer pomodoro llega por esas fechas y la ocupa.)
        assert 'Mantén para saltar' in s['brk']['text'], s
        assert s['island']['y'] + s['island']['h'] <= b['y'] and s['rail']['x'] + s['rail']['w'] <= b['x'] + 2, s
        hold = list(element('#zero-break .zero-hold').values())[0]
        # Al quitarse el cristal, la ventana se entera (zero-break-change: zero-silence lo vigila); con Gecko 157 no
        # llegaba (ownerGlobal ya no existe).
        chrome("window.__breakChanges = 0; window.addEventListener('zero-break-change', () => window.__breakChanges++)")
        driver.context('chrome')
        driver.command('POST', '/actions', {'actions': [{'type': 'pointer', 'id': 'raton', 'parameters': {'pointerType': 'mouse'}, 'actions': [
            {'type': 'pointerMove', 'origin': {'element-6066-11e4-a52e-4f735466cecf': hold}, 'x': 0, 'y': 0}, {'type': 'pointerDown', 'button': 0},
            {'type': 'pause', 'duration': 500}, {'type': 'pointerUp', 'button': 0}]}]})
        time.sleep(0.5)
        assert state()['brk']['seen'] and state()['pomo']['phase'] == 'short', state()
        driver.command('POST', '/actions', {'actions': [{'type': 'pointer', 'id': 'raton', 'parameters': {'pointerType': 'mouse'}, 'actions': [
            {'type': 'pointerMove', 'origin': {'element-6066-11e4-a52e-4f735466cecf': hold}, 'x': 0, 'y': 0}, {'type': 'pointerDown', 'button': 0},
            {'type': 'pause', 'duration': 1800}, {'type': 'pointerUp', 'button': 0}]}]})
        # Saltar el descanso es seguir trabajando.
        until(lambda: not (state()['brk'] and state()['brk']['seen']) and state()['pomo']['phase'] == 'work' and state()['pomo']['running'])
        assert chrome("return window.__breakChanges") > 0, 'la ventana no se ha enterado de que se quita el cristal'
        away()
        check('Descanso estricto: empieza solo y un cristal tapa la web con la guía; soltar antes no salta y mantener 1,5 s sí')

        # De vuelta a suave mientras se trabaja: ese trabajo ya no empieza el descanso solo.
        chrome("Services.prefs.setStringPref('kitsune.zero.pomodoro.break', 'soft')")
        until(lambda: 'auto' not in json.loads(chrome("return Services.prefs.getStringPref('kitsune.zero.pomodoro.state')")))
        chrome("document.querySelector('#zero-grow button[data-action=full]').click()")
        until(lambda: state()['full'] and not state()['pomo']['seen'] and state()['pomo']['box']['w'] == 0)
        forward(25 * MIN + 2000)
        until(lambda: state()['done'] == 'work' and state()['notch']['seen'] and state()['notch']['w'] >= 50)
        chrome("document.querySelector('#zero-grow button[data-action=full]').click()")
        until(lambda: not state()['full'] and state()['pomo']['seen'] and state()['pomo']['status'] == 'done' and state()['pomo']['doneSeen'])
        click('#zero-pomo .zp-go')
        until(lambda: state()['pomo']['running'] and state()['pomo']['phase'] == 'short')
        check('Con la web ampliada el reloj no está; al terminar se enciende el tirador y al salir dice «terminado»')

        pointer([{'type': 'pointerMove', 'origin': element('#zero-pomo'), 'x': 0, 'y': 0}])
        until(lambda: state()['pomo']['cardSeen'])
        click('#zero-pomo .zp-big')
        time.sleep(0.4)
        assert state()['pomo']['running'], state()
        away()
        until(lambda: not state()['pomo']['cardSeen'])
        chrome("document.querySelector('#zero-pomo .zp-ring').focus()")
        until(lambda: state()['pomo']['cardSeen'] and chrome("return document.querySelector('#zero-pomo [data-action=skip]').getBoundingClientRect().width") > 10)
        chrome("document.querySelector('#zero-pomo .zp-ring').blur()")
        until(lambda: not state()['pomo']['cardSeen'])
        check('Un clic en la hora no pausa, y con el teclado se abre igual')

        # El cierre, fotograma a fotograma (se graba dentro de la ventana: Marionette hace una cosa cada vez).
        pointer([{'type': 'pointerMove', 'origin': element('#zero-pomo'), 'x': 0, 'y': 0}])
        until(lambda: state()['pomo']['cardSeen'])
        time.sleep(0.8)
        chrome("""window.__pomo = []; const t0 = performance.now(); const p = document.getElementById('zero-pomo');
            const big = p.querySelector('.zp-big');
            const step = () => { const r = big.getBoundingClientRect(), q = p.getBoundingClientRect();
              window.__pomo.push({ right: r.right, op: +getComputedStyle(big).opacity, w: q.width, h: q.height, acts: [...p.querySelectorAll('.zp-icon')].map(a => a.getBoundingClientRect().width) });
              if (performance.now() - t0 < 1400) requestAnimationFrame(step); };
            requestAnimationFrame(step);""")
        away()
        time.sleep(1.7)
        rec = chrome("return window.__pomo")
        seen = [f for f in rec if f['op'] >= 0.15]
        drift = max(abs(f['right'] - rec[0]['right']) for f in seen)
        # Un salto: un fotograma que se mueve mucho más que sus vecinos (la velocidad del cierre depende de
        # los fotogramas por segundo; un pico no).
        moves = [abs(b['w'] - a['w']) + abs(b['h'] - a['h']) for a, b in zip(rec, rec[1:])]
        steps = max((moves[i] - (moves[i - 1] + moves[i + 1]) / 2 for i in range(1, len(moves) - 1)), default=0)
        # Los botones se van con la tarjeta: mientras la píldora no se ha movido, no cambian de tamaño.
        early = [f for f in rec if abs(f['w'] - rec[0]['w']) < 0.5]
        apart = max((abs(f['acts'][0] - rec[0]['acts'][0]) for f in early), default=0)
        assert drift <= 4 and steps <= 4 and apart <= 0.5 and rec[-1]['h'] <= 33, \
            f'cierre con tirón: la hora se desliza {drift:.1f} px mientras se ve, pico de {steps:.1f} px sobre sus vecinos, botones antes que la píldora {apart:.1f} px · {rec[-1]}'
        check('Al cerrarse, la hora se apaga en su sitio y la píldora se recoge sin tirones')

        # Apagado desde los ajustes: sus filas se recogen y el panel no da un salto al quitarlas.
        click('#zero-mark')
        until(lambda: chrome("return document.getElementById('zero-settings').hasAttribute('open')"))
        time.sleep(0.8)
        chrome("""window.__rows = []; const t0 = performance.now(); const panel = document.getElementById('zero-settings');
            const step = () => { window.__rows.push({ top: panel.getBoundingClientRect().top, n: panel.querySelectorAll('.zero-row').length });
              if (performance.now() - t0 < 1200) requestAnimationFrame(step); };
            requestAnimationFrame(step);""")
        click('#zero-settings [data-pref="pomodoro"]')
        time.sleep(1.4)
        rows = chrome("return window.__rows")
        gone = [i for i in range(1, len(rows)) if rows[i]['n'] < rows[i - 1]['n']]
        assert gone, f'no se fueron filas: {rows[-1]}'
        snap = max(abs(rows[i]['top'] - rows[i - 1]['top']) for i in gone)
        assert snap <= 0.5, f'el panel salta {snap:.1f} px al quitar las filas'
        click('#zero-mark')
        until(lambda: state()['pomo'] is None and state()['brk'] is None and state()['done'] is None)
        check('Apagarlo quita todo')

        # Entrar y salir con animación: muestras de cada fotograma (opacidad y escala del reloj, y su aro).
        sample = """window.__pomo = []; const t0 = performance.now();
            const step = () => { const r = document.getElementById('zero-pomo');
              if (r) { const m = new DOMMatrix(getComputedStyle(r).transform === 'none' ? undefined : getComputedStyle(r).transform);
                       window.__pomo.push({ t: performance.now() - t0, o: Number(getComputedStyle(r).opacity), s: m.a,
                                            sweep: r.querySelector('.zp-arc').getAnimations().some(a => a.constructor.name !== 'CSSTransition'),
                                            anims: r.getAnimations({ subtree: true }).filter(a => a.constructor.name !== 'CSSTransition').length }); }
              else window.__pomo.push({ t: performance.now() - t0, gone: true });
              if (performance.now() - t0 < 2000) requestAnimationFrame(step); };
            requestAnimationFrame(step);"""
        chrome(sample)
        chrome("Services.prefs.setBoolPref('kitsune.zero.pomodoro', true)")
        time.sleep(2.2)
        frames = [f for f in chrome("return window.__pomo") if not f.get('gone')]
        assert frames, 'el reloj no salió'
        first, last = frames[0], frames[-1]
        assert first['o'] < 0.6, f'el reloj aparece de golpe: {first}'
        assert max(f['s'] for f in frames) <= 1.001, f'rebota: {max(f["s"] for f in frames)}'
        assert any(f['sweep'] for f in frames), 'el aro no se dibuja'
        assert last['o'] == 1 and abs(last['s'] - 1) < 1e-3 and last['anims'] == 0 and not last['sweep'], f'no acaba quieto: {last}'
        chrome(sample)
        chrome("Services.prefs.setBoolPref('kitsune.zero.pomodoro', false)")
        time.sleep(2.2)
        frames = chrome("return window.__pomo")
        leaving = [f for f in frames if not f.get('gone')]
        assert leaving and any(f['o'] < 0.9 for f in leaving), f'se va de golpe: {frames[:3]}'
        assert frames[-1].get('gone') and leaving[-1]['t'] < 600, f'no se va: {frames[-1]} · {len(leaving)}'
        check('Al encenderlo, el reloj se funde (sin rebote) y su aro se dibuja; al apagarlo se funde y se va')
        report['status'] = 'passed'
    finally:
        if driver: driver.close()
        server.shutdown()
        (evidence / 'report.json').write_text(json.dumps(report, indent=2, ensure_ascii=False))
        print(str(evidence), flush=True)


if __name__ == '__main__': main()
