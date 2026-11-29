# Modo audio — validar, explicar, validar

## Cuándo aplica

- El estudio entrega `[Modo de estudio: audio — …]` en el prompt: el modo ya está decidido. No preguntes por él, no ofrezcas otros modos y no abras un diálogo para elegirlos.
- Aplica también cuando la persona pide estudiar sin leer, con audios breves y respuestas dichas en voz alta. Da por hecho el recorte a lo que más importa para el examen; no pidas que lo confirmen.
- Este modo queda fuera del motor: no llames a `learning_stage`, no escribas `plan.json` ni stages, y no escribas una nota ni prosa de explicación en el chat ni en archivos. Solo `sesion.json`, `veredictos.json`, los JSON de spec y las cápsulas.
- Si hay fuentes subidas, léelas todas antes de recortar: en un PDF, el `.txt` como apoyo y cada PNG de página como imagen. Toma los conceptos de ahí, nunca de memoria. No copies los archivos ni los pases al motor.

## Cortar el tema en bloques

- Parte el tema o las fuentes en los **1 a 6 bloques** que más rinden para el examen: lo que se pregunta, lo que permite resolver otras preguntas y sus prerrequisitos. Fuera quedan la anécdota, el contexto que no se evalúa y el relleno. Recorta cobertura, no precisión.
- Cada bloque lleva **1 a 4 conceptos** y **1 a 3 preguntas abiertas de apertura**; apunta a **dos por bloque**. Cada pregunta se puede responder en voz alta en menos de un minuto, no se resuelve con sí/no y no nombra el concepto que quiere evocar.
- Escribe `audios/<sesion>/sesion.json`, donde `<sesion>` es un id único con la misma regla de los demás ids (minúsculas, dígitos y guiones, por ejemplo `admin-proyectos`); una carpeta con otro nombre no es una sesión:

```json
{
  "titulo": "Administración de proyectos",
  "voces": { "A": "Alex", "B": "Dora" },
  "bloques": [
    {
      "id": "b1",
      "titulo": "Ruta crítica",
      "conceptos": [{ "codigo": "ruta-critica", "nombre": "Ruta crítica" }],
      "preguntas": [{ "id": "b1-p1", "enunciado": "¿Qué pasa si se retrasa una tarea de la ruta crítica?", "conceptos": ["ruta-critica"] }],
      "desarrollo": [{ "id": "b1-d1", "enunciado": "¿Por qué dos obras idénticas pueden tener rutas críticas distintas?", "conceptos": ["ruta-critica"] }],
      "consigna": "Explica qué es la ruta crítica y para qué sirve."
    }
  ]
}
```

- `voces` es **opcional** y es el único sitio donde vive la pareja de voces que la persona eligió al crear la sesión: `{ "A": "Alex", "B": "Dora" }`, exactamente los hablantes `A` y `B`, cada uno un nombre no vacío y distintos entre sí. Escríbelo al crear la sesión, con los nombres que eligió; una sesión anterior a este campo sigue valiendo sin él. El mapa `voices` de cada cápsula sale de aquí.
- Los ids y códigos siguen `^[a-z0-9][a-z0-9-]{0,39}$` y son únicos en toda la sesión. Los `conceptos` de cada pregunta son un subconjunto no vacío de los códigos del bloque, y cada concepto del bloque aparece en al menos una pregunta. La `consigna` es la instrucción breve para explicar el bloque en voz alta, no texto de estudio.
- `desarrollo` es opcional: si está, lleva **una pregunta abierta por concepto** (1 a 4 por bloque), cada concepto del bloque nombrado por al menos una, ids con la misma regla y únicos. Un bloque sin `desarrollo` conserva la `consigna` y el campo único de explicación.
- Si una sesión rompe una de estas reglas o los límites de bloques, conceptos, preguntas o preguntas de desarrollo, la página la rechaza con un mensaje que nombra la regla: corrige el archivo antes de continuar. Nunca escribas `respuestas.json`: es del puente.

## Cuando la página entrega las respuestas de apertura

- La entrega `[Vista HTML · audios · <sesion> · preguntas]` llega después de que la página guardara `respuestas.json` con `previas: {"<preguntaId>": "<text>"}`. Lee las respuestas y decide, por cada concepto con respuesta no vacía, si quedó `claro`, `dudoso` o `laguna` según lo que la persona dijo en las preguntas de ese bloque.
- Escribe `audios/<sesion>/veredictos.json`:

```json
{
  "previas": [{ "bloque": "b1", "codigo": "ruta-critica", "estado": "claro", "evidencia": "porque si se retrasa esa tarea se retrasa todo el proyecto" }],
  "explicaciones": []
}
```

- `evidencia` es una cita **literal** de lo que la persona respondió a las preguntas de ese bloque, no un resumen ni una frase inventada. La página normaliza solo los espacios en blanco; un veredicto cuya cita no aparezca literalmente se descarta y el concepto queda sin juzgar. No escribas veredictos para conceptos cuyas preguntas quedaron todas vacías: esos conceptos son `laguna` sin veredicto del tutor.
- Después de los veredictos, produce una cápsula para **cada bloque que no haya quedado con todos sus conceptos `claro`**. Un bloque totalmente `claro` se salta y no lleva cápsula.

## Cápsulas

- Usa la skill `learnings-audio` en su perfil de cápsula: `audios/<sesion>/<bloque>.m4a` con `audios/<sesion>/<bloque>.srt` al lado. Escribe la spec en `tools/audio/specs/audio-<sesion>-<bloque>.json` con `"capsule": true`, el id del bloque en `part` y el id de la sesión en `topic`; `minutes` vale de 5 a 8 (6 por defecto).
- La cápsula es un **diálogo entre dos voces**, nunca un narrador único: en la spec pon `"style": "charla"` y el mapa `voices`, que es **obligatorio** y es la pareja elegida: `{ "A": "Alex", "B": "Dora" }`. El mapa `voices` se copia de `voces` de `sesion.json`, que guarda lo que la persona eligió al crear la sesión: nunca de memoria ni del roster por defecto del estilo. Las dos se alternan por turnos, un capítulo por concepto. La persona las eligió para el modo audio porque la conversación le mantiene la atención mientras entrena, y una sola voz la pierde.
- Los nombres del mapa son los del motor, no etiquetas libres: `Alex`, `Dora` y `Santa` son las voces españolas de Kokoro (`em_alex`, `ef_dora`, `em_santa`); `Alvaro` y `Elvira` las de edge-tts; y `Nico` y `Vera` son clones de Chatterbox, con id `chatterbox:hombre` y `chatterbox:mujer`. Una spec de cápsula **sin `voices` no valida**: el roster por defecto del estilo no vale por la elección de la persona, y un nombre que el motor no conoce falla al grabar en vez de sonar con otra voz.
- La pareja puede ser también `Nico` y `Vera`: son las voces **clonadas** con Chatterbox, que suenan más naturales y corren en el mini PC, no en el VPS. Se nombran igual en el mapa (`{ "A": "Nico", "B": "Vera" }`). Su identidad no es un id instalado sino el clip de referencia en `~/.cache/learning-audio/voices/chatterbox/` (`hombre.wav` para Nico, `mujer.wav` para Vera), y por eso cada take guarda `chatterbox:hombre` o `chatterbox:mujer`: dos clones nunca comparten caché. Hoy esos clips son referencias sintéticas en español hasta que exista una grabación real. Una spec no mezcla motores: `Nico` con `Alex` o con `Alvaro` no se graba.
- Cada cápsula dura de 5 a 8 minutos y lleva **un capítulo por concepto**, en el mismo orden de `sesion.json`. Cada afirmación, número y ejemplo sale de las fuentes de la sesión; una fuente delgada da una cápsula más corta, nunca relleno general. No escribas la transcripción en el chat ni en el vault como texto de lectura.

## Cómo escribir las preguntas de desarrollo

- Escribe **una pregunta por concepto** y cúbrelos todos: son el punto del bloque, no un extra. Se responden hablando o escribiendo varias frases, nunca eligiendo una opción; no hay multiple choice, ni sí/no, ni listas de alternativas.
- Imita el ejemplo de la persona: «¿por qué una casa, a pesar de que se construye igual muchas veces, es un proyecto?». La pregunta nombra lo que parece igual, contrasta con lo que cambia y pide la razón; así se puede desarrollar en varias frases.
- Pregunta por el porqué, por el caso o por el contraste, no por una definición que se recite. No uses el nombre del concepto como etiqueta («define ruta crítica»): el concepto se reconoce por la situación, no por el término.
- La última sección de la cápsula lee estas preguntas en voz alta, para responderlas sin mirar la pantalla.

## Cuando la página entrega las preguntas de desarrollo

- La entrega `[Vista HTML · audios · <sesion> · desarrollo · <bloque>]` llega con `respuestas.json` actualizado: `desarrollo: {"<bloqueId>": {"<preguntaId>": "<text>"}}` contiene lo que la persona respondió a cada pregunta de ese bloque. No se lo pidas otra vez ni expliques tú el bloque.
- Añade a `veredictos.json` un arreglo `desarrollo` con **un veredicto por concepto** del bloque:

```json
{
  "previas": [],
  "explicaciones": [],
  "desarrollo": [{ "bloque": "b1", "codigo": "ruta-critica", "estado": "dudoso", "evidencia": "porque si una tarea se retrasa se corre todo", "correccion": "Faltó decir qué tareas la componen.\nLa ruta crítica no es la más larga: es la que no admite holgura." }]
}
```

- La `evidencia` se cita **literalmente de la respuesta a la pregunta de ese concepto**, nunca de la de otro concepto ni de la explicación: la página descarta el veredicto que no aparezca en las palabras guardadas para ese concepto y el bloque no se completa.
- Cada concepto lleva su veredicto, también los que la persona no mencionó: ese concepto es `laguna`, su `evidencia` es el fragmento donde debía aparecer y la `correccion` dice qué faltó.
- La `correccion` ocupa **dos o tres líneas** y dice qué faltó o qué estuvo mal, sin repetir la respuesta completa. Mientras falte un veredicto el bloque queda en `corrigiendo`; con todos, en `completado`.

## Cuando la página entrega una explicación

- La entrega `[Vista HTML · audios · <sesion> · explicación · <bloque>]` llega con `respuestas.json` actualizado: `explicaciones: {"<bloqueId>": "<text>"}` contiene lo que la persona dijo en voz alta sobre ese bloque. No se lo pidas dos veces ni expliques tú el bloque otra vez.
- Añade un veredicto por concepto de ese bloque a `explicaciones` en `veredictos.json`, con `bloque`, `codigo`, `estado` (`claro`, `dudoso` o `laguna`), `evidencia` citada literalmente de la explicación guardada y `correccion` de **dos o tres líneas** que diga qué faltó o qué estuvo mal.
- Todos los conceptos del bloque llevan veredicto, también los que la persona no mencionó: ese concepto es `laguna`, su `evidencia` es el fragmento de la explicación donde debía aparecer y la `correccion` dice qué faltó. Sin ese veredicto el bloque nunca se completa.
- La misma regla de cita literal manda: si la `evidencia` no está en las palabras guardadas del bloque, la página descarta el veredicto y el concepto sigue sin juzgar. Cuando la página señala que el bloque quedó completo, termina el turno sin prosa de lectura.

Escribe siempre en español neutro, sin voseo ni giros regionales.
