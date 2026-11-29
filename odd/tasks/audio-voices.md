# Audio: la cápsula habla con las voces elegidas

Issue #494 · rama `fix/494-audio-voces`. El motor de audio de Learnings y su
contrato quedan alineados: los nombres del tutor resuelven a ids reales y una
cápsula ya no puede caer en el roster por defecto sin avisar.

## Specs

- **S1** Las cápsulas de `admin-proyectos` hablan con Alex y Dora (`em_alex`,
  `ef_dora`), las dos voces que eligió la persona, no con el roster por defecto
  del estilo (`es-ES-AlvaroNeural` + `es-ES-ElviraNeural`).
- **S2** Una spec de cápsula sin mapa `voices` no valida:
  «a capsule declares the learner's voices: add a voices map».
- **S3** Los nombres del contrato resuelven a los ids del motor en una sola
  tabla: `Alex` → `em_alex`, `Dora` → `ef_dora`, `Santa` → `em_santa`;
  `Alvaro` → `es-ES-AlvaroNeural`, `Elvira` → `es-ES-ElviraNeural`.
- **S4** `report.json` registra por hablante el nombre y el id que habló, así un
  reporte no puede ocultar una voz sustituida.
- **S5** Un test barre las specs de cápsulas del repositorio y falla si alguna
  omite `voices`; el barrido no puede pasar por vacío.
- **S6** La elección de la persona vive en `audios/<sesion>/sesion.json` como
  `voces` y el tutor la lee de ahí en vez de recitarla en prosa.
- **S7** La página de la sesión muestra las dos voces con una muestra
  reproducible y guarda lo elegido.
- **S8** Las demás sesiones del vault se auditan; las que salieron con el roster
  por defecto se re-graban con la pareja que su propia elección exija.

## Tasks

- **T1** (S1-S5) Motor, contrato y guardia: `tools/audio/lib/spec.mjs`,
  `render.mjs`, `test/specs.test.mjs`, `modo-audio.md`, `audio-reference.test.mjs`,
  `README.md`, `SKILL.md` y las tres specs de `admin-proyectos`. Commit `(#494)`.
- **T2** (S6) `integrations/pi/bridge.ts`: `voces` en la sesión, validación y
  contrato del tutor. Route: worker.
- **T3** (S7) Página de la sesión con muestras de voz. Route: parent, design.
- **T4** (S8) Auditoría de las demás sesiones y re-grabación de las que hagan
  falta. Route: parent, operativo en el VPS.

## Log

- **L1** (2026-11-29, pedido original, verbatim): «las voces que genera
  https://10.154.59.151:8445/7617e390bc7f348c77f2676b713539a48fa6f44cc79cf096987d37015649e8dc/#/audio/admin-proyectos
  no son las mostradas en los ejemplos».
- **L2** (2026-11-29, verbatim): «cuando investigues, me vas a poner sobre la
  mesa todo lo que habria que hacer, arma el plan».
- **L3** (2026-11-29, decisiones): primero oír la cápsula b1 y después decidir
  la pareja; alcance completo, incluido D6; auditar y re-grabar las demás
  sesiones lo que haga falta; publicar el issue tal cual.
- **L4** (2026-11-29, evidencia): las tres specs de `admin-proyectos` no tenían
  `voices`; cada take del caché declara `es-ES-AlvaroNeural` /
  `es-ES-ElviraNeural`. El contrato pedía `Alex`/`Dora`, que ningún motor
  conocía (`spec.mjs` solo mapeaba Alvaro/Elvira; `kokoro.py` acepta los ids).
  Incidente: un parche mío dañó las tres specs; se reconstruyeron desde
  `concat.txt` + `take.json` + `report.json` con los 12 hashes de turno y los
  conteos de palabras idénticos (916 / 874 / 826).
- **L5** (2026-11-29): audio anterior respaldado en
  `~/Learnings/audios/admin-proyectos/.prev-edge/`.

## TSP (2026-11-29)

Dos defectos que el suite verde no veía, ambos arreglados con test que primero
falló: `tools/audio/lib/spec.mjs:49` aceptaba un `voices` que no era nombre de la
tabla ni id de motor, y `tools/audio/lib/spec.mjs:116` aceptaba una spec con
voces de dos motores. Un tercer hallazgo, el helper muerto
`tools/audio/test/fixtures.mjs:79`, no tiene comportamiento observable y se
borró. Registro en `docs/testing/test-plan.md` (F58, F59, F60; E62, E63, E64).

## Slice y entrega

`bff9a97` (T1), `d2bc28c` (T2) y `43e780a` (TSP) son la primera tajada — motor,
contrato y guardias, ~493 líneas autoradas. T3 (la página con muestras de voz)
va en su propia rama y su propio PR: cambia `studio/` y no comparte superficie
con esta, así que la revisión nativa ve una cosa a la vez.
- **L6** (2026-11-29, verbatim): «se sigue escuchando muy robotico, usa las mejores voces del
  mercado, gratis, como las de notebook lm». Requisito cambiado: Alex y Dora (Kokoro) no alcanzan.
  S9: el motor añade Gemini TTS (`gemini-3.8-flash-tts`, nivel gratuito «Free of charge»;
  `gemini-2.5-pro-preview-tts` es solo de pago), 30 voces predefinidas, modo multi-speaker de dos
  voces, español, salida WAV 24 kHz mono. S10: una petición por capítulo, no por turno: 2-3
  peticiones por cápsula caben en el cupo gratuito y el capítulo conserva su corte exacto. S11:
  antes de gastar cuota en una cápsula se graba una muestra de 30 s que la persona oye; si su
  cuenta no tiene TTS gratuito (403) se decide con ella entre pago mínimo o volver a Kokoro.
  Requiere una clave de API de Gemini que la persona deja en el VPS, fuera del repositorio y del
  chat; el sintetizador la lee del entorno o de un archivo que la persona nombra.
- **L7** (2026-11-29, verbatim): «me gusta mas chatterbox». Motor elegido de oído entre
  Supertonic 2, Chatterbox Multilingual y Kokoro: **Chatterbox Multilingual** (MIT, 500M, local,
  sin clave ni cupo) clonando dos referencias españolas (`em_alex` como hombre, `ef_dora` como
  mujer). S12: entra como tercer sintetizador del motor, con su propia tabla de voces y el mismo
  contrato de caché/cues estimados. Se sintetiza en el mini PC (12 núcleos) porque en el VPS
  (4 núcleos, 7 GB) sería inviable, y el render sigue donde está ffmpeg.
- **L8** (2026-11-29): Chatterbox entregado. Integración en `3fa7884` (64/64 tests del motor).
  Coste medido en el mini PC: carga del modelo 24 s, RTF 9,5 (voz masculina) y 11,2 (femenina);
  síntesis de 51, 45 y 44 minutos para b1, b2 y b3. Las tres entregadas en
  `~/Learnings/audios/admin-proyectos/` con `md5` idéntico local y vault, y verificadas en el
  puente desplegado: 200 `audio/mp4` de 5.817.311 / 5.466.472 / 5.327.562 bytes en estado
  `escuchar`. Las versiones Kokoro quedan en `.prev-kokoro/`.
