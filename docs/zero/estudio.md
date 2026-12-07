# El bloc, el rotulador, el modo Estudio, Spotify y las plataformas de vídeo

Lo pidió Risco el 23-11-2026: un bloc de notas «ultra privado… rollo que sea algo en local», que la web, la IA y el bloc se
repartan solos, un modo Estudio cuyas páginas vuelvan aunque se cierren, un subrayador, unas estadísticas a toda la pantalla con
logros y que Spotify funcione sin pagar. Todo «clean, y no sobresaturar a la gente».

## Dónde está cada cosa

| Pieza | Puro (Node) | Dentro de Gecko |
|---|---|---|
| El cofre (cifrar y guardar) | `zero-cofre.mjs` | `zero-cofre.sys.mjs` |
| El bloc | `zero-notas.mjs` | `zero-notas-almacen.sys.mjs`, `zero-notas-editor.sys.mjs`, `zero-notas.sys.mjs` |
| El rotulador | `zero-notas.mjs` (anclas) | `zero-rotulador.sys.mjs`, `zero-rotulador-child.sys.mjs` |
| El reparto | `zero-reparto.mjs` | `zero-reparto.sys.mjs` |
| El modo Estudio | `zero-estudio.mjs` | `zero-estudio.sys.mjs` (el botón, en `zero-profiles`) |
| Estadísticas y logros | `zero-stats.mjs`, `zero-logros.mjs` | `zero-stats.sys.mjs` |
| Spotify | `zero-spotify.mjs` | `zero-spotify.sys.mjs`, `zero-spotify-child.sys.mjs`, `zero-spotify-app.sys.mjs` y su `.ps1` |
| Netflix, Prime Video, Disney+ y Max | `zero-video.mjs` | `zero-video.sys.mjs`, `zero-video-child.sys.mjs` |

Pruebas: `tests/zero_{notas,reparto,estudio,stats,spotify}.test.mjs` y, con el motor de verdad en Windows,
`node tests/windows/zero_estudio_native.mjs --motor <carpeta> [--spotify] [--claro]`.

## La privacidad, en concreto

- `<perfil>/kitsune-zero-notas/`: `llave.json`, `notas/<id>.cofre`, `subrayados.cofre`, `estudio.cofre` y `copias/` (siete días).
- AES-GCM de 256 bits. Cada archivo va atado a su nombre: no se puede poner uno en el sitio de otro.
- La llave la envuelve OSKeyStore de Gecko (Administrador de credenciales, Llavero, libsecret). Se abre sola con la sesión de la
  persona. **Quien tenga esa sesión abierta puede abrir el bloc**: para lo demás están las contraseñas por nota (PBKDF2-SHA-256,
  600 000 vueltas), que Risco quiso opcionales.
- **Si se reinstala el sistema, la llave se pierde.** Para eso está «Copia para otro ordenador» (cifrada con la contraseña que se
  le ponga). `llave.json` no se rehace nunca si ya existe.
- El asistente y el MCP no tienen ninguna herramienta que llegue a las notas, y el bloc no es una web: `pagina_leer` y el
  JavaScript del MCP de fuera no lo ven. Lo del asistente puede ir al bloc; al revés, no.
- Las webs no saben que hay bloc. Los subrayados se pintan con la API de resaltado de CSS, así que una web que mirase
  `CSS.highlights` podría saber qué se ha subrayado **en ella** (no lo demás). El rotulador no atiende a eventos inventados por la
  página.
- En las ventanas privadas no se guardan subrayados ni el origen de las citas.
- De las notas, las estadísticas solo cuentan cuántas.

## El modo Estudio

- Cada perfil tiene el suyo. Cada pestaña del estudio lleva su id en la sesión de Gecko (`kitsuneZeroEstudio`) y la lista va en el
  cofre, con su historial y por dónde iba la página (sin formularios ni almacenamiento de la web).
- Desde el 07-12 (Risco: «la gracia es que cierre el navegador y cuando abra en modo estudio, se reabra esa página; si cierro esa
  página, y no el navegador, que no se abra otra vez»): **cerrar Kitsune o la ventana** las deja apuntadas y vuelven al entrar;
  **cerrar una pestaña** (la ×, «Cerrar otras pestañas»…) la quita del estudio. Gecko no cierra las pestañas una a una al cerrar la
  ventana; por si acaso, desde `SSWindowClosing` ya no se olvida nada, ni al apagarse Kitsune, ni con una pestaña que se lleva a
  otra ventana (`TabClose` con `adoptedBy`). Ctrl+Mayús+T la devuelve, ya en el estudio.
- Estudiando, el pomodoro va encendido de serie (como en Currar) y los sonidos de fondo tienen su pastilla, debajo de los modos
  (`zero-sounds`): ponerlos o pararlos, el nivel de cada uno y si se paran en el descanso. Fuera del estudio no se ve.
- Con la privacidad en Estricto, al cerrar se borran las cookies: vuelven las páginas, pero puede haber que iniciar sesión.
- Desde Gecko 159, cerrar la última pestaña visible cierra la ventana aunque haya otras escondidas; `sinCerrarLaVentana` abre una
  nueva antes. Arregla también los perfiles.

## Spotify en Windows

Comprobado el 23-11-2026 con Gecko 159.0.1, `web-player.d977a0e9.js` y una cuenta iniciada:

1. **Widevine: 403.** Sin la firma de Google (VMP), `widevine-license/v1/audio/license` lo niega. Les pasa a Zen, Floorp o Waterfox;
   el síntoma es el mismo: canciones que se saltan.
2. **PlayReady: 404.** El reproductor aún lo lleva en el código, y Gecko puede crearlo en Windows (con
   `media.eme.mfcdm.origin-filter.enabled` = 0 y los niveles `SW_SECURE_*` traducidos a `2000`), pero
   `playready-license/v1/audio/license/<archivo>` contesta 404 también con los datos PlayReady que da la propia Spotify. Se quitó.
3. **Connect: funciona.** La web elige y la app de Spotify de este ordenador suena. Medido con el nivel de audio de Windows (no con
   los controles multimedia, que también dicen «suena» cuando la app solo refleja lo que pone la web).

Cómo va: cuando la web pide la licencia de Widevine (porque va a poner ella la canción), Kitsune **retiene esa petición** antes de que
salga, abre la app si está cerrada, pulsa «Conectar a un dispositivo» (el botón que sigue a la cola, sin depender del idioma), elige la
fila que acaba en el nombre del ordenador y le da a reproducir si no suena ya. La petición retenida no se cancela al momento: la web
la daría por fallida y saltaría de canción; al pasar a la app la deja ella sola. Si no se puede conectar, se suelta (403, como antes).
Hacerlo tras el 403 no valía: con la app cerrada (unos 15 s) la web saltaba varias canciones y se quedaba muda (Risco, 23-11).

Medido en el panel, de tocar a sonar: 16 s con la app cerrada (o si se cierra a mitad) y 7 s abierta; ya conectado, al momento. Abrir la
web no abre la app ni le quita la música a otro dispositivo. Con la DRM apagada (Estricto) la web no deja ni elegir dispositivo: sale
el «Activar DRM» de siempre, una vez.

Como el sonido no sale de la web, el minipanel y el panel de sonido se llevan con los controles multimedia de Windows
(`zero-spotify-app`, un PowerShell que vive mientras hace falta). La Web API y el Web Playback SDK piden Premium.

Lo único que haría sonar la web sola es la licencia de Widevine, que da Google a quien la pide. No se usan los binarios firmados de
Firefox: sería hacerse pasar por él ante Google, no se puede distribuir y se rompe con cada Gecko.

Rareza: `Subprocess` de Gecko con `stderr: 'ignore'` no arranca el proceso en Windows; se lee y se tira.

## Netflix, Prime Video, Disney+ y Max en Windows (07-12-2026)

Risco: «haz algo para que se pueda ver Netflix, Prime Video, Disney Plus y etc.». Es el mismo problema que Spotify: en Windows dan
Widevine solo con la firma de Google (VMP). Pero, a diferencia de Spotify, estas webs sí sirven **PlayReady** (la DRM de Windows, la de
Edge). `zero-video` (+ `zero-video-child`, `zero-video.mjs`):

1. Gecko solo da PlayReady a las webs de la lista de Mozilla (`mfcdm-origins-list` en Remote Settings: Netflix y Canal+ permitidas,
   Hulu y ORF vetadas), con `media.eme.mfcdm.origin-filter.enabled` = 4. Medido en Gecko 159.0.1: con **1**, solo las de la lista
   (Netflix); con **2**, todas menos las vetadas; con 0, todas. Kitsune pone 2 en la rama de serie.
2. En esas cuatro webs (y sus marcos), `requestMediaKeySystemAccess` dice que no hay Widevine: sus reproductores eligen PlayReady.
   Las demás webs siguen con Widevine. `kitsune.zero.video.playready` = false lo deja como Gecko.

Medido el 07-12 en el ordenador de Risco (RTX 5070): PlayReady de software (`.recommendation`, SL2000) y de hardware
(`.recommendation.3000`, SL3000, la del HD y el 4K) crean sus claves; con el servidor de pruebas de Microsoft la licencia entra
(`usable`) y su vídeo de prueba se reproduce con los dos (10 s, unos 260 cuadros, ninguno perdido). El de Axinom da la licencia, pero
Windows no la acepta (`UpdateSession` falla): es cosa de esa licencia, no del motor. Prueba: `node tests/windows/zero_video_native.mjs
--motor <carpeta> [--red]`.

**Falta comprobar con cuentas de verdad** que cada plataforma, al no ver Widevine, elige PlayReady con un Firefox (Netflix lo hace en
Firefox desde la 132; de Prime Video y Disney+ no hay nada publicado). Si alguna no lo hiciera, lo siguiente sería mirar qué le pide
al navegador antes de elegir.
