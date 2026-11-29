// La puerta que revisa una explicación también se prueba: una que acepta todo no
// sirve de nada.
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { leerNota } from './explain-check/nota.mjs';
import { notaDeHtml } from './register/nota-html.mjs';
import ruta from './explain-check/rules/ruta.mjs';
import figuras from './explain-check/rules/figuras.mjs';
import prosaEnCajas from './explain-check/rules/prosa-en-cajas.mjs';
import cifrasEnCajas from './explain-check/rules/cifras-en-cajas.mjs';

const TOOLS = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'explain-check-'));
// Un recorrido de fórmula mínimo, sin símbolos: el primer sitio donde aparece
// una fórmula es el recorrido, así la regla nueva no se mezcla con la leyenda.
const STORY_SIMPLE = `<lk-story>
<script type="application/json">
{"kind":"formula","title":"Una cuenta","viewBox":"0 0 360 250","formula":{"size":18,"atoms":[{"t":"1","id":"one"},{"t":" + ","id":"plus"},{"t":"1","id":"one2"},{"t":" = ","id":"eq"},{"t":"2","id":"two"}]},"summary":{"title":"Lo que queda","metrics":[["Pasos","3"],["Resultado","2"]]},"steps":[
 {"title":"La cuenta","facts":[["1 + 1","la cuenta entera"],["2","el resultado"]],"focus":[],"narrator":"Es la cuenta entera.","stage":{"scene":{"actors":[{"id":"n","x":140,"y":90,"w":80,"h":40,"label":"1 + 1","tone":"blue"}],"labels":[{"x":180,"y":160,"text":"la cuenta"}]}}},
 {"title":"El resultado","ring":"n","focus":["two"],"narrator":"El resultado es «2».","stage":{"scene":{"actors":[{"id":"n","x":140,"y":90,"w":80,"h":40,"label":"2","tone":"green"}],"labels":[{"x":180,"y":160,"text":"el resultado"}]}}},
 {"title":"Otra vez","focus":[],"narrator":"La cuenta se lee igual.","stage":{"scene":{"actors":[{"id":"n","x":140,"y":90,"w":80,"h":40,"label":"1 + 1","tone":"blue"}],"labels":[{"x":180,"y":160,"text":"la cuenta"}]}}}
]}
</script>
</lk-story>`;

const run = (file) => spawnSync(process.execPath, [join(TOOLS, 'explain-check.mjs'), file], { encoding: 'utf8' });

// S29: las dos reglas nuevas de figuras, medidas sin abrir un navegador.
const etapaDePasos = (n) => `<lk-stage>\n<script type="application/json">\n{"steps":[${Array.from({ length: n }, () => '{}').join(',')}]}\n</script>\n</lk-stage>`;
const notaConSecciones = (secciones) => '# Parte 1\n\n' +
  secciones.map(([titulo, cuerpo]) => `## ${titulo}\n\n${cuerpo}`).join('\n\n');
const figurasRow = (src) => figuras.check(leerNota(src, false), { file: 'figuras.md', tools: TOOLS });

// El lenguaje de historia (#237): el recorrido de la parte se dibuja con
// `<lk-story>` (actores con estado, movimientos y marcas) o con una pieza. Un
// `<lk-walkthrough>` clásico ya no cuenta: sus cajas y flechas libres se dibujan
// mal, y es el camino que tomó el modelo débil.
// El actor es un personaje con su dibujo (#245): el robot se dibuja con
// `kind:"robot"`, no como una caja que dice «robot».
const HISTORIA = `<lk-story>
<script type="application/json">
{"kind":"derivation","title":"El robot sube","viewBox":"0 0 360 300","summary":{"title":"Lo que queda","metrics":[["Pasos","3"],["Coste por paso","0,04"]]},"steps":[
 {"title":"La salida","facts":[["r","el robot"],["casilla","la de abajo"]],"narrator":"El robot empieza en la casilla de abajo.","stage":{"scene":{"actors":[{"id":"r","kind":"robot","x":110,"y":210,"size":56,"tone":"slate","tag":"robot"}]}}},
 {"title":"Sube","ring":"u","narrator":"El robot sube una casilla y deja la de abajo.","stage":{"scene":{"actors":[{"id":"r","kind":"robot","x":110,"y":210,"size":56,"tone":"slate","state":"faded"},{"id":"u","kind":"robot","x":110,"y":80,"size":56,"tone":"blue","tag":"arriba"}],"marks":[{"kind":"ok","actors":["u"]}]}}},
 {"title":"Paga","narrator":"Cada paso cuesta menos cero coma cero cuatro.","stage":{"scene":{"actors":[{"id":"u","kind":"robot","x":110,"y":80,"size":56,"tone":"blue","tag":"arriba"}],"marks":[{"kind":"ok","actors":["u"]}]}}}
]}
</script>
</lk-story>`;

// La escena se dibuja: el ejemplo se mira, y el recorrido no la sustituye.
// Una escena quieta dibuja un personaje, no solo cajas: el engranaje del proceso
// es lo que la separa de «dos cajas y una flecha» (#245).
const ESCENA = `<lk-scene>
<script type="application/json">
{"viewBox":"0 0 760 200","caption":"El estado entra y la acción sale.","scene":{"boxes":[{"x":88,"y":48,"w":212,"h":100,"label":"el estado","tone":"blue","size":22}],"icons":[{"kind":"gear","x":352,"y":98,"size":72,"tone":"slate"}]}}
</script>
</lk-scene>
`;

const CUMPLE = `# Parte 1

## Ruta

1. Qué es el estado
2. Qué es la acción
3. Cómo se combinan

## 1. El estado

Imagina un robot aspirador en la sala.

${ESCENA}
**Estado**: es todo lo que hace falta saber para decidir.

Antes, el robot sabía poco. Ahora sabe que la sala está sucia.

## 2. La acción

**Acción**: es lo que el robot puede hacer.

Antes de aspirar, la batería está al 70 %. Después de aspirar, baja al 68 %.

${HISTORIA}

<lk-quiz>{"id":"q1"}</lk-quiz>
`;

// La misma parte sin su recorrido: las pruebas que traen su propio recorrido de
// fórmula lo cambian por este, para no gastar el tope de un recorrido por parte.
const CUMPLE_SIN_HISTORIA = CUMPLE.replace(HISTORIA, '');

// El recorrido clásico: un `<lk-walkthrough>` de tres pasos que dibuja. Es lo que
// el estándar ya no acepta como único recorrido de una parte.
const CLASICO = `<lk-walkthrough class="lk-wt-compact">
<script type="application/json">
{"title":"El robot sube","viewBox":"0 0 360 300","steps":[
 {"title":"La salida","text":"El robot empieza abajo.","scene":{"boxes":[{"x":110,"y":210,"w":140,"h":56,"label":"robot"}]}},
 {"title":"Sube","text":"Sube una casilla.","scene":{"boxes":[{"x":110,"y":80,"w":140,"h":56,"label":"arriba"}],"arrows":[{"x1":180,"y1":210,"x2":180,"y2":136,"label":"sube","labelBeside":true}]}},
 {"title":"Paga","text":"Cada paso cuesta menos cero coma cero cuatro.","scene":{"boxes":[{"x":110,"y":80,"w":140,"h":56,"label":"arriba"}]}}
]}
</script>
</lk-walkthrough>`;

test('acepta una parte que cumple el estándar', () => {
  const f = join(dir, 'cumple.md');
  writeFileSync(f, CUMPLE);
  const r = run(f);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /cumple el estándar/);
});

// El mini-quiz es el quiz que el mismo estándar pide, no una tercera idea: su
// heading no gasta una de las dos secciones de contenido. El motor cuenta igual
// (`contentSections` en `internal/engine/standard_secciones.go`), para que el tutor y el
// motor coincidan.
test('un heading de mini-quiz no es una sección de contenido', () => {
  const f = join(dir, 'con-heading-quiz.md');
  writeFileSync(f, `${CUMPLE}\n## Mini-quiz\n\n1. ¿Qué es el estado?\n`);
  const r = run(f);
  // El encabezado no cuenta como sección. Su lista numerada sí es un hallazgo del mini-quiz (#265): el quiz
  // es el lk-quiz interactivo, no una lista.
  assert.match(r.stdout, /ok\s+secciones/);
  assert.match(r.stdout, /FALLA mini-quiz\s+la lista numerada bajo «Mini-quiz»/);
});

test('rechaza una tercera sección de contenido', () => {
  const f = join(dir, 'tres-secciones.md');
  writeFileSync(f, `${CUMPLE}\n## 3. Otra idea\n\nOtra cosa que pide su propia parte.\n`);
  const r = run(f);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FALLA secciones/);
});

test('rechaza una parte sin ruta', () => {
  const f = join(dir, 'sin-ruta.md');
  writeFileSync(f, CUMPLE.replace(/## Ruta[\s\S]*?(?=## 1\.)/, ''));
  const r = run(f);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FALLA ruta/);
});

// La prelectura (S27, S28): una parte escrita al contrato nuevo abre con una
// introducción en palabras llanas antes de `## Ruta` (cuatro a seis frases, unas 60 a 160
// palabras, en párrafos cortos), y cada línea numerada de la ruta nombra el paso y añade
// una frase de diez palabras o más con lo que se verá ahí. Ni el resumen ni la ruta
// nombran un término que la parte explica después sin parafrasearlo. Una parte antigua
// sigue pasando igual (S10).
const RUTA_ETAPA = `<lk-stage>
<script type="application/json">
{"actors":[],"steps":[]}
</script>
</lk-stage>`;
const RUTA_PRELECTURA = 'Antes de entrar en materia, imagina un robot que limpia una sala sin que nadie le diga cómo hacerlo. '
  + 'Al principio prueba al azar y casi todo le sale mal. '
  + 'Poco a poco descubre qué le conviene hacer en cada momento y lo repite. '
  + 'En esta parte vas a ver qué mira antes de moverse y por qué el premio que recibe llega tarde. '
  + 'Al terminar, podrás contar con tus palabras cómo aprende algo tan simple como limpiar.';
const RUTA_CORTA = 'Esta parte trata del robot que aprende a limpiar sin que nadie le diga cómo. '
  + 'Verás qué mira antes de decidir y por qué el premio llega tarde.';
const RUTA_CON_TERMINO = RUTA_PRELECTURA.replace('qué mira antes de moverse',
  'cómo la especificación se conecta con lo que el robot debe hacer');
const RUTA_DETALLADA = `1. El robot y la sala — qué mira el robot antes de decidir cada movimiento que hace.
2. El premio tardío — por qué la recompensa llega muchos pasos después de la acción.
3. La política — qué acción elige el robot en cada casilla del mapa que recorre.`;
// La misma ruta con descripciones de menos de diez palabras: se quedan cortas.
const RUTA_BREVE = `1. El robot y la sala — lo que mira antes de elegir.
2. El premio tardío — lo que espera después de actuar.
3. La política — lo que elige en cada casilla.`;
const RUTA_PELADA = `1. El robot y la sala
2. El premio tardío
3. La política`;
const RUTA_CUERPO = '**Especificación**: es el documento que dice qué debe hacer el sistema.';
const rutaNotaConCuerpo = (prelectura, lineas, cuerpo, figura = RUTA_ETAPA) =>
  ['# Parte 1', prelectura, '## Ruta', lineas, '## 1. El robot', cuerpo, figura]
    .filter(Boolean).join('\n\n');
const rutaNota = (prelectura, lineas, figura = RUTA_ETAPA) =>
  rutaNotaConCuerpo(prelectura, lineas, 'El robot mira la sala y elige.', figura);
const rutaRow = (src) => ruta.check(leerNota(src, false));

test('la ruta nueva pide la prelectura antes de ## Ruta', () => {
  const row = rutaRow(rutaNota('', RUTA_DETALLADA));
  assert.equal(row.ok, false);
  assert.match(row.detail, /prelectura/);
});

test('la ruta nueva pide una frase descriptiva de diez palabras en cada línea', () => {
  const row = rutaRow(rutaNota(RUTA_PRELECTURA, RUTA_BREVE));
  assert.equal(row.ok, false);
  assert.match(row.detail, /línea 1/);
  assert.match(row.detail, /línea 3/);
});

test('la ruta nueva pasa con prelectura y descripciones', () => {
  const row = rutaRow(rutaNota(RUTA_PRELECTURA, RUTA_DETALLADA));
  assert.equal(row.ok, true, row.detail);
});

test('la prelectura de dos frases se queda corta (S28)', () => {
  const row = rutaRow(rutaNota(RUTA_CORTA, RUTA_DETALLADA));
  assert.equal(row.ok, false);
  assert.match(row.detail, /prelectura/);
});

test('la prelectura no nombra un término que la parte explica después', () => {
  const row = rutaRow(rutaNotaConCuerpo(RUTA_CON_TERMINO, RUTA_DETALLADA, RUTA_CUERPO));
  assert.equal(row.ok, false);
  assert.match(row.detail, /especificación/i);
});

test('la prelectura pasa si parafrasea el término entre paréntesis', () => {
  const parafrasis = RUTA_CON_TERMINO.replace('la especificación',
    'la especificación (el documento que dice qué debe hacer el sistema)');
  const row = rutaRow(rutaNotaConCuerpo(parafrasis, RUTA_DETALLADA, RUTA_CUERPO));
  assert.equal(row.ok, true, row.detail);
});

test('la línea de ruta no nombra un término que la parte explica después', () => {
  const lineas = RUTA_DETALLADA.replace('antes de decidir cada movimiento que hace',
    'antes de decidir según la especificación del ejercicio');
  const row = rutaRow(rutaNotaConCuerpo(RUTA_PRELECTURA, lineas, RUTA_CUERPO));
  assert.equal(row.ok, false);
  assert.match(row.detail, /línea 1/);
  assert.match(row.detail, /especificación/i);
});

test('una nota completa al contrato nuevo pasa entera', () => {
  const row = rutaRow(rutaNotaConCuerpo(RUTA_PRELECTURA, RUTA_DETALLADA, RUTA_CUERPO));
  assert.equal(row.ok, true, row.detail);
});

test('la parte antigua conserva su ruta sin prelectura (S10)', () => {
  const row = rutaRow(rutaNota('', RUTA_PELADA, '<lk-scene>\n<script type="application/json">\n{"viewBox":"0 0 760 200","scene":{}}\n</script>\n</lk-scene>'));
  assert.equal(row.ok, true, row.detail);
});

test('rechaza una parte que cierra con resumen', () => {
  const f = join(dir, 'resumen.md');
  writeFileSync(f, `${CUMPLE}\n## Resumen para guardar\n\nTodo lo dicho, otra vez.\n`);
  const r = run(f);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FALLA sin-resumen/);
});

test('rechaza una parte que pasa del tope de prosa', () => {
  const f = join(dir, 'larga.md');
  writeFileSync(f, `${CUMPLE}\n${'palabra '.repeat(500)}\n`);
  const r = run(f);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FALLA tamaño/);
});

test('rechaza una parte sin mini-quiz', () => {
  const f = join(dir, 'sin-quiz.md');
  writeFileSync(f, CUMPLE.replace('<lk-quiz>{"id":"q1"}</lk-quiz>', ''));
  const r = run(f);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FALLA mini-quiz/);
});

// Una lista es una idea por línea: tres viñetas cortas, cada una con su punto,
// no son un párrafo de tres frases. Una viñeta con tres frases dentro sí lo es.
test('una lista de viñetas cortas no es un párrafo muro', () => {
  const f = join(dir, 'lista-corta.md');
  writeFileSync(f, CUMPLE.replace('1. Qué es el estado\n2. Qué es la acción\n3. Cómo se combinan',
    '1. Qué es el estado.\n2. Qué es la acción.\n3. Cómo se combinan.'));
  const r = run(f);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+parrafos/);
});

test('una viñeta con tres frases es un párrafo muro', () => {
  const f = join(dir, 'vineta-muro.md');
  writeFileSync(f, CUMPLE.replace('1. Qué es el estado', '- El estado es lo que hace falta saber. Cambia en cada paso. Sin él no se decide.'));
  const r = run(f);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FALLA parrafos/);
});

// «Las partes de matemáticas deben indicar qué es cada elemento» y «dices c/(1−γ)
// pero no lo habías nombrado antes»: una fórmula sin su leyenda de símbolos es un muro.
const CON_FORMULA = CUMPLE.replace('**Estado**: es todo lo que hace falta saber para decidir.',
  '**Estado**: es todo lo que hace falta saber para decidir.\n\nEl valor se escribe así:\n\n<lk-math>Q(s,a) = c/(1-\\gamma)</lk-math>\n');

test('una fórmula con su leyenda de símbolos pasa', () => {
  const f = join(dir, 'formula-con-leyenda.md');
  writeFileSync(f, `${STORY_SIMPLE}\n\n${CON_FORMULA.replace(HISTORIA, '')}\nDonde:\n\n- \`Q\` es el valor de hacer \`a\` en \`s\`.\n- \`c\` es el coste de un paso.\n- \`\\gamma\` es el descuento.\n`);
  const r = run(f);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+leyenda/);
});

// Un símbolo se nombra con su misma letra: `Q` y `q` son símbolos distintos, y una
// `q` suelta en otro JSON de la página no nombra a `Q`.
test('un símbolo no se nombra con otra caja', () => {
  const f = join(dir, 'otra-caja.md');
  writeFileSync(f, `${CON_FORMULA}\nDonde:\n\n- \`q\` es el valor de hacer \`a\` en \`s\`.\n- \`c\` es el coste de un paso.\n- \`\\gamma\` es el descuento.\n`);
  const r = run(f);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FALLA leyenda/);
  assert.match(r.stdout, /Q/);
});

test('una fórmula con símbolos sin nombrar falla la leyenda', () => {
  const f = join(dir, 'formula-sin-leyenda.md');
  writeFileSync(f, CON_FORMULA);
  const r = run(f);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FALLA leyenda/);
  assert.match(r.stdout, /gamma/);
});

// La fórmula viva de una parte real: los comandos de LaTeX no son símbolos, \pi y
// `e` son constantes, y las griegas sí. Antes de esto la leyenda pedía nombrar
// \frac, \sqrt, \left, \right, \pi y e, y el tutor corregía una fórmula correcta.
const VIVA = 'f(x) = \\frac{1}{\\sigma\\sqrt{2\\pi}} e^{-\\frac{1}{2}\\left(\\frac{x-\\mu}{\\sigma}\\right)^2}';
// Sin escena: el JSON de una escena trae claves como `"x":88`, y la leyenda las lee
// como si nombraran la `x` de la fórmula. Lo que se mide aquí es la fórmula sola.
const CON_VIVA = `# Parte 1

## Ruta

1. Qué es la densidad
2. Qué es la media
3. Cómo se leen

## 1. La densidad

Imagina una campana de valores.

**Densidad**: es la forma de la campana.

Antes de calcularla, la curva parece plana. Después, con la fórmula, se ve el pico.

La densidad se escribe así:

<lk-math>${VIVA}</lk-math>

<lk-quiz>{"id":"q1"}</lk-quiz>
`;

/** Los símbolos que la leyenda pide nombrar, sin la barra de las macros. */
const pedidos = (stdout) => {
  const detalle = /símbolo\(s\) sin nombrar: ([^·]+)/.exec(stdout);
  assert.ok(detalle, `no legend detail in ${stdout}`);
  return detalle[1].split(',').map((s) => s.trim().replace(/^\\/, '')).sort();
};

test('la leyenda de una fórmula real pide sus símbolos, no sus comandos', () => {
  const f = join(dir, 'formula-viva.md');
  writeFileSync(f, CON_VIVA);
  const r = run(f);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FALLA leyenda/);
  // f y x son símbolos; \sigma y \mu también. \frac, \sqrt, \left, \right, \pi y
  // e no: dan forma, operan o son constantes.
  assert.deepEqual(pedidos(r.stdout), ['f', 'mu', 'sigma', 'x']);
});

test('la misma fórmula pasa cuando su leyenda nombra sus cuatro símbolos', () => {
  const f = join(dir, 'formula-viva-leyenda.md');
  writeFileSync(f, `${STORY_SIMPLE}\n\n${CON_VIVA.replace(HISTORIA, '')}\nDonde:\n\n- \`f\` es la densidad.\n- \`x\` es el valor que miras.\n- \`\\sigma\` es el ancho.\n- \`\\mu\` es el centro.\n`);
  const r = run(f);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+leyenda/);
});

// El rechazo del ritmo cita el primer muro: sin sus primeras palabras el tutor no
// sabe cuál de los párrafos partir.
test('el rechazo de párrafos cita el primer muro', () => {
  const f = join(dir, 'muro-citado.md');
  writeFileSync(f, CUMPLE.replace('**Estado**: es todo lo que hace falta saber para decidir.', 'Una. Dos. Tres.'));
  const r = run(f);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FALLA parrafos/);
  assert.match(r.stdout, /el primero abre «Una\. Dos\. Tres\.»/);
});

// La fórmula anotada: la escena dibuja la fórmula símbolo por símbolo y sus
// callouts son la leyenda. Un símbolo que ningún callout nombra es una fórmula
// que no se puede leer, y el arreglo es la escena, nunca <lk-math>.
const FORMULA_ANOTADA = `<lk-scene>
<script type="application/json">
{"viewBox":"0 0 760 380","caption":"Cada número señala un símbolo de la fórmula y dice qué es.","scene":{
  "formulas":[{"x":380,"y":104,"size":28,"atoms":[{"t":"f"},{"t":"("},{"t":"x"},{"t":")"},{"t":" = "},{"t":"1/(σ√(2π))"},{"t":" · "},{"t":"exp(−(x−μ)²/(2σ²))"}]}],
  "callouts":[{"n":1,"x":96,"y":40,"to":[96,92],"tone":"blue"},{"n":2,"x":150,"y":40,"to":[150,92],"tone":"amber"},{"n":3,"x":420,"y":40,"to":[420,92],"tone":"green"},{"n":4,"x":300,"y":40,"to":[300,92],"tone":"slate"},{"n":5,"x":560,"y":40,"to":[560,92],"tone":"red"},{"n":6,"x":660,"y":40,"to":[660,92],"tone":"blue"}],
  "labels":[
    {"x":380,"y":190,"text":"① f: la densidad, la altura de la curva"},
    {"x":380,"y":222,"text":"② x: el valor que miras, la latencia"},
    {"x":380,"y":254,"text":"③ μ: el centro, dónde está el pico"},
    {"x":380,"y":286,"text":"④ σ: el ancho, cuánto se abre la campana"},
    {"x":380,"y":318,"text":"⑤ 1/(σ√(2π)): el factor que normaliza; π: 3,1416"},
    {"x":380,"y":350,"text":"⑥ exp(…): el exponente, la distancia al centro"}
  ]}}
</script>
</lk-scene>
`;

const SIN_SIGMA = FORMULA_ANOTADA.replace('    {"x":380,"y":286,"text":"④ σ: el ancho, cuánto se abre la campana"},\n', '');

test('una fórmula anotada con un callout por símbolo pasa la leyenda', () => {
  const f = join(dir, 'formula-anotada.md');
  writeFileSync(f, CUMPLE.replace(ESCENA, FORMULA_ANOTADA));
  const r = run(f);
  assert.match(r.stdout, /ok\s+leyenda/);
});

// Un símbolo que la escena dibuja y ningún callout nombra es una fórmula que no
// se puede leer. El arreglo que se imprime es la escena anotada, no el elemento
// de la ecuación: <lk-math> dibuja una fórmula limpia y sin flechas, que es lo
// que el alumno rechazó.
test('una fórmula anotada con un símbolo sin callout falla la leyenda', () => {
  const f = join(dir, 'formula-anotada-incompleta.md');
  writeFileSync(f, CUMPLE.replace(ESCENA, SIN_SIGMA));
  const r = run(f);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FALLA leyenda/);
  assert.match(r.stdout, /σ/);
  assert.match(r.stdout, /escena anotada/);
  assert.match(r.stdout, /un callout numerado por símbolo/);
  assert.doesNotMatch(r.stdout, /para que el kit la dibuje/);
});

// La fórmula en LaTeX plano se lee igual, y el arreglo es la escena anotada;
// <lk-math> queda para una cuenta.
const PLANA = CUMPLE.replace('**Estado**: es todo lo que hace falta saber para decidir.',
  '**Estado**: es todo lo que hace falta saber para decidir.\n\nEl valor se escribe así:\n\n$$Q(s,a) = c/(1-\\gamma)$$');

test('una fórmula en LaTeX plano sin leyenda falla y nombra la escena anotada', () => {
  const f = join(dir, 'formula-plana.md');
  writeFileSync(f, PLANA);
  const r = run(f);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FALLA leyenda/);
  assert.match(r.stdout, /gamma/);
  assert.match(r.stdout, /escena anotada/);
  assert.match(r.stdout, /<lk-math> es para una cuenta/);
  assert.doesNotMatch(r.stdout, /para que el kit la dibuje/);
});

test('una fórmula plana con su leyenda pasa', () => {
  const f = join(dir, 'formula-plana-leyenda.md');
  writeFileSync(f, `${STORY_SIMPLE}\n\n${PLANA.replace(HISTORIA, '')}\nDonde:\n\n- \`Q\` es el valor de hacer \`a\` en \`s\`.\n- \`c\` es el coste de un paso.\n- \`\\gamma\` es el descuento.\n`);
  const r = run(f);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+leyenda/);
});

// La primera fórmula de la parte se enseña con un recorrido de fórmula: un
// <lk-math> suelto no sustituye al recorrido, y el arreglo lo nombra.
const FORMULA_STORY = `<lk-story>
<script type="application/json">
{"kind":"formula","title":"La densidad","viewBox":"0 0 360 250","formula":{"size":18,"atoms":[{"t":"f","id":"f"},{"t":"(","id":"open"},{"t":"x","id":"x"},{"t":")","id":"close"}]},
 "summary":{"title":"La densidad en el ejemplo","metrics":[["μ","120 ms"],["σ","32 ms"],["f(184)","0,000 65"]]},
 "steps":[
  {"title":"La fórmula entera","focus":[],"facts":[["f","la densidad: la altura de la curva"],["x","el punto que miras"]],"narrator":"Es la densidad «f» en el punto «x».","stage":{"scene":{"actors":[{"id":"curva","x":120,"y":80,"w":120,"h":40,"label":"f(x)","tone":"blue"}],"labels":[{"x":180,"y":170,"text":"la campana"}]}}},
  {"title":"f: la densidad","focus":["f"],"ring":"curva","narrator":"«f» es la densidad: la altura de la curva.","stage":{"scene":{"actors":[{"id":"curva","x":120,"y":80,"w":120,"h":40,"label":"f(x)","tone":"blue"}],"labels":[{"x":180,"y":170,"text":"la altura"}]}}},
  {"title":"x: el punto","focus":["x"],"narrator":"«x» es el punto que miras.","stage":{"scene":{"actors":[{"id":"curva","x":120,"y":80,"w":120,"h":40,"label":"f(x)","tone":"blue"}],"labels":[{"x":180,"y":170,"text":"la latencia"}]}}},
  {"title":"Con el ejemplo","focus":[],"narrator":"Con «x = 184», «f(184) = 0,000 65».","stage":{"scene":{"actors":[{"id":"curva","x":120,"y":80,"w":120,"h":40,"label":"f(184)","tone":"green"}],"labels":[{"x":180,"y":170,"text":"el resultado"}]}}}
 ]}
</script>
</lk-story>
`;

test('rechaza una fórmula que no tiene recorrido de fórmula', () => {
  const f = join(dir, 'formula-sin-recorrido.md');
  writeFileSync(f, CUMPLE.replace('## 2. La acción', '## 2. La fórmula\n\nLa densidad se escribe así:\n\n<lk-math>f(x) = 1/(\\sigma\\sqrt{2\\pi})</lk-math>\n\nDonde `f` es la densidad, `x` el punto y `\\sigma` el ancho.'));
  const r = run(f);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FALLA formula-walkthrough/);
  assert.match(r.stdout, /<lk-story kind="formula">/);
  assert.match(r.stdout, /paso 1 la fórmula entera/);
});

test('acepta la fórmula con su recorrido de fórmula', () => {
  const f = join(dir, 'formula-con-recorrido.md');
  writeFileSync(f, CUMPLE.replace(HISTORIA, '').replace('## 2. La acción', `## 2. La fórmula\n\nLa densidad se explica paso a paso.\n\n${FORMULA_STORY}`));
  const r = run(f);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+formula-walkthrough/);
  assert.match(r.stdout, /ok\s+recorrido\s+1 recorrido/);
});

// Las piezas visuales (tarjetas, memoria, tablas, conjuntos): se miran, no se leen.
// Su JSON no gasta el tope de prosa ni se cuenta como frases, una pieza ocupa el
// lugar de la escena (una figura por parte) y se mide con `scene-lint`.
const TARJETAS = `<lk-cards>
<script type="application/json">
{"caption":"Cada caso, con su veredicto.","cards":[{"verdict":"ok","pill":"COMPILA","title":"Muchas «&»","draw":{"refs":[{"text":"&s"},{"text":"&s"}],"target":{"text":"s"}},"reason":"Todos leen a la vez y nadie escribe jamás en el valor compartido durante ese tiempo largo que dura el préstamo completo."},{"verdict":"no","pill":"NO COMPILA","title":"Mezcla","draw":{"refs":[{"text":"&s"},{"text":"&mut s"}],"target":{"text":"s"}},"reason":"Uno escribiría."}]}
</script>
</lk-cards>
`;

test('una pieza es la figura de la parte: su JSON no es prosa', () => {
  const f = join(dir, 'pieza.md');
  writeFileSync(f, CUMPLE.replace(ESCENA, TARJETAS));
  const r = run(f);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+frases\s+0 frase/);
  assert.match(r.stdout, /ok\s+figuras/);
});

test('una escena y una pieza son dos figuras y la parte solo admite una', () => {
  const f = join(dir, 'pieza-y-escena.md');
  writeFileSync(f, CUMPLE.replace(ESCENA, `${ESCENA}\n${TARJETAS}`));
  const r = run(f);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FALLA escena\s+2 escena\(s\)/);
});

// El lenguaje de historia (#237): el recorrido de la parte se dibuja con
// `<lk-story>` o con una pieza. Un `<lk-walkthrough>` clásico solo no cuenta, y el
// rechazo nombra el elemento que hay que usar. La parte real que el alumno
// rechazó —Parte 1 de SQL, escrita por el estudio con agy— es la prueba.
const PARTE_SQL = join(TOOLS, '..', 'internal', 'engine', 'testdata', 'sql-parte-1.md');

test('la parte real con solo un walkthrough clásico falla la historia y nombra el arreglo', () => {
  const r = run(PARTE_SQL);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA historia/);
  assert.match(r.stdout, /usa una historia por pasos <lk-story> o una pieza: <lk-cards>, <lk-memory>, <lk-tables>, <lk-venn>/);
  assert.match(r.stdout, /un <lk-walkthrough> clásico no cuenta/);
});

test('una parte cuyo único recorrido es el walkthrough clásico falla la historia', () => {
  const file = join(dir, 'walkthrough-clasico.md');
  writeFileSync(file, CUMPLE_SIN_HISTORIA.replace('## 2. La acción', `## 2. La acción\n\nLa acción se recorre paso a paso.\n\n${CLASICO}`));
  const r = run(file);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FALLA historia/);
});

test('una pieza es el lenguaje de historia: la parte sin recorrido la pasa', () => {
  const file = join(dir, 'pieza-sin-historia.md');
  writeFileSync(file, CUMPLE_SIN_HISTORIA.replace(ESCENA, TARJETAS));
  const r = run(file);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+historia/);
  assert.match(r.stdout, /ok\s+recorrido\s+0 recorrido/);
});

test('una historia por pasos pasa la historia', () => {
  const file = join(dir, 'historia.md');
  writeFileSync(file, CUMPLE);
  const r = run(file);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+historia/);
  // La historia de CUMPLE es de derivación: un cálculo, no un recorrido, y no gasta el tope (#324).
  assert.match(r.stdout, /ok\s+recorrido\s+0 recorrido/);
});

// Las instrucciones que lee el modelo dicen lo mismo que la puerta: el contrato
// aprobado es Mermaid primero y, para lo que un diagrama no puede llevar de la
// mano, los cinco elementos nuevos. Las figuras antiguas son legado de las partes
// ya publicadas. Si el AGENTS.md del vault sigue pidiendo historias, el tutor
// vuelve a tomar el camino viejo (S10, S15, S16, S24).
const ElementosNuevos = ['<lk-stage>', '<lk-codestep>', '<lk-tablestep>', '<lk-guided>', '<lk-lanes>'];
const ElementosLegado = ['<lk-story>', '<lk-walkthrough>', '<lk-scene>', '<lk-figure>'];

test('la skill, los visuales y el AGENTS.md de Learnings describen el contrato nuevo', () => {
  const repo = join(TOOLS, '..');
  const skill = readFileSync(join(repo, 'skills', 'explicacion-interactiva', 'SKILL.md'), 'utf8');
  const visuales = readFileSync(join(repo, 'skills', 'explicacion-interactiva', 'references', 'visuales.md'), 'utf8');
  const agents = readFileSync(join(repo, 'deploy', 'vps', 'learnings', 'AGENTS.md'), 'utf8');
  for (const [name, text] of [['SKILL.md', skill], ['visuales.md', visuales], ['AGENTS.md', agents]]) {
    for (const el of ElementosNuevos) assert.ok(text.includes(el), `${name} no nombra ${el}`);
    assert.match(text, /mermaid/i, `${name} no manda usar Mermaid`);
    assert.match(text, /diagrama estándar|diagrama pued/i, `${name} no da prioridad al diagrama estándar`);
    assert.match(text, /legado|legacy|partes (ya )?publicadas/i, `${name} no dice que las figuras antiguas son legado`);
    for (const el of ElementosLegado.slice(0, 3)) assert.ok(text.includes(el), `${name} no nombra ${el} como legado`);
    assert.doesNotMatch(text, /usa una historia por pasos <lk-story> o una pieza/, `${name} sigue pidiendo historias para material nuevo`);
  }
  // El mensaje del motor para una nota sin recorrido sigue vivo como diagnóstico,
  // pero el arreglo que manda la skill son los elementos nuevos.
  assert.match(skill, /the part carries no story and no piece/);
  assert.match(skill, /el recorrido es un `<lk-stage>`, `<lk-guided>`, `<lk-codestep>`, `<lk-tablestep>` o `<lk-lanes>`/);
});

// La puerta tiene que aceptar una nota escrita solo con el contrato nuevo: los
// cinco ejemplos canónicos del kit, sin copiarlos aquí, más un Mermaid. Antes del
// contrato los JSON contaban como prosa y las reglas de historia exigían un
// `<lk-story>`: la nota ni se leía ni pasaba.
const EJEMPLOS = join(TOOLS, '..', 'integrations', 'pi', 'kit', 'examples');
const ejemploDe = (archivo, etiqueta) => {
  const html = readFileSync(join(EJEMPLOS, archivo), 'utf8');
  const bloque = html.match(new RegExp(`<${etiqueta}[\\s\\S]*?</${etiqueta}>`));
  assert.ok(bloque, `falta el ejemplo ${etiqueta} en ${archivo}`);
  return bloque[0];
};

// Los ejemplos canónicos del kit se escribieron con tres pasos; S29 ya pide
// cuatro. El fixture del test los completa con una copia real de su último paso
// (no se toca el ejemplo del kit, que es otra superficie).
const conCuatroPasos = (bloque) => bloque.replace(/<script type="application\/json">([\s\S]*?)<\/script>/,
  (_, json) => {
    const spec = JSON.parse(json);
    if (Array.isArray(spec.steps) && spec.steps.length) {
      while (spec.steps.length < 4) spec.steps.push(structuredClone(spec.steps[spec.steps.length - 1]));
    }
    return `<script type="application/json">${JSON.stringify(spec)}</script>`;
  });

const notaDelContratoNuevo = () => {
  const figuras = [
    ejemploDe('lk-stage-robot.html', 'lk-stage'),
    ejemploDe('lk-codestep.html', 'lk-codestep'),
    ejemploDe('lk-tablestep.html', 'lk-tablestep'),
    ejemploDe('lk-guided.html', 'lk-guided'),
    ejemploDe('lk-lanes.html', 'lk-lanes'),
  ].map(conCuatroPasos);
  return `# Parte 1

Imagina un robot en una sala con dos tareas: limpiar y cargar. El robot elige una y aprende de lo que pasa después.

En esta parte verás cómo se mueve y qué gana en cada paso. Su código y sus filas dicen qué cambia cuando elige.

Una fórmula resume al final todo lo que el robot gana. Al terminar, podrás contarlo con tus propias palabras.

## Ruta

1. Recorrido — qué mira el robot antes de elegir entre limpiar o cargar.
2. Código — cómo cambia el estado del robot en cada paso del cálculo.
3. Fórmula — qué símbolo vale qué y cuándo se comparte el recurso.

## 1. El recorrido

Imagina un robot. Elige entre limpiar y cargar.

${figuras[0]}

**Recompensa**: es lo que gana al elegir. Mira su valor en cada paso.

Cómo leerlo: sigue al robot. Mira cada paso.

## 2. El cálculo

El código cambia. Las filas también.

${figuras[1]}

Cómo leerlo: mira la línea activa. Mira sus variables.

${figuras[2]}

Cómo leerlo: compara las filas. Mira las vivas.

${figuras[3]}

Cómo leerlo: lee cada símbolo. Después, ve los números.

La estructura se ve de un vistazo.

\`\`\`mermaid
flowchart LR; Pedido --> Preparacion --> Servicio;
\`\`\`

Cómo leerlo: recorre las flechas. Ve de izquierda a derecha.

${figuras[4]}

Cómo leerlo: sigue el recurso. Mira el tiempo.

<lk-quiz>{"id":"q1"}</lk-quiz>
`;
};

const ESCENA_ROTA = `<lk-scene>
<script type="application/json">
{"viewBox":"0 0 200 80","scene":{"boxes":[{"x":10,"y":10,"w":40,"h":20,"label":"antes"},{"x":140,"y":10,"w":40,"h":20,"label":"despu\u00e9s"}],"arrows":[{"x1":50,"y1":20,"x2":140,"y2":20}]}}
</script>
</lk-scene>`;

const ETAPA_NUEVA = ejemploDe('lk-stage-robot.html', 'lk-stage');

test('pasa una nota con Mermaid y los cinco ejemplos canónicos', () => {
  const file = join(dir, 'contrato-nuevo.md');
  writeFileSync(file, notaDelContratoNuevo());
  const r = run(file);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  for (const regla of ['historia', 'escena', 'formula-walkthrough', 'leyenda', 'tama\u00f1o', 'frases', 'paso-resumen']) {
    assert.match(r.stdout, new RegExp(`ok\\s+${regla}`), `${regla} fall\u00f3: ${r.stdout}`);
  }
});

test('una escena legada rota sigue fallando aunque la nota traiga un elemento nuevo', () => {
  const file = join(dir, 'escena-legacy-con-elemento-nuevo.md');
  writeFileSync(file, CUMPLE_SIN_HISTORIA.replace(ESCENA, `${ESCENA_ROTA}\n\n${ETAPA_NUEVA}`));
  const r = run(file);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA escenario-de-cajas/);
});

// Una parte con solo una escena (o un SVG) no trae historia ni pieza: el lenguaje
// de historia es obligatorio, no una opción. El rechazo nombra el elemento que hay
// que usar, y el motor devuelve el mismo veredicto (`storyLanguageFindings`).
test('una parte con solo una escena falla la historia', () => {
  const file = join(dir, 'solo-escena.md');
  writeFileSync(file, CUMPLE_SIN_HISTORIA);
  const r = run(file);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FALLA historia/);
  assert.match(r.stdout, /usa una historia por pasos <lk-story> o una pieza: <lk-cards>, <lk-memory>, <lk-tables>, <lk-venn>/);
});

test('una parte con solo un SVG falla la historia', () => {
  const file = join(dir, 'solo-svg.md');
  writeFileSync(file, CUMPLE_SIN_HISTORIA.replace(ESCENA,
    '<svg viewBox="0 0 100 50" role="img" aria-label="una figura"><text x="10" y="20">hola</text></svg>'));
  const r = run(file);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FALLA historia/);
});

// ── S29: más pasos y una figura por sección ─────────────────────────────────
// El alumno: «en todos los visuales … los que son paso a paso, solamente tiene 2
// pasos, en todos». Una figura del contrato nuevo lleva al menos cuatro pasos y
// cada sección de contenido lleva al menos una figura; una nota antigua no se mide.

test('una figura de paso con dos pasos falla y nombra el elemento, su índice y los pasos', () => {
  const row = figurasRow(notaConSecciones([['1. El robot', etapaDePasos(2)]]));
  assert.equal(row.ok, false);
  assert.match(row.detail, /lk-stage 1 has 2 steps \(minimum 4\)/);
});

test('una figura de paso con cuatro pasos pasa', () => {
  const row = figurasRow(notaConSecciones([['1. El robot', etapaDePasos(4)]]));
  assert.equal(row.ok, true, row.detail);
});

test('una sección de contenido sin figura falla y nombra la sección', () => {
  const row = figurasRow(notaConSecciones([
    ['1. El robot', etapaDePasos(4)],
    ['2. La acción', 'Sólo hay prosa en esta sección.'],
  ]));
  assert.equal(row.ok, false);
  assert.match(row.detail, /La acción/);
});

test('todas las secciones con figura pasan', () => {
  const row = figurasRow(notaConSecciones([
    ['1. El robot', etapaDePasos(4)],
    ['2. La acción', '```mermaid\nflowchart LR; A --> B;\n```'],
  ]));
  assert.equal(row.ok, true, row.detail);
});

test('una nota antigua sigue pasando las reglas de figuras', () => {
  const row = figurasRow(notaConSecciones([
    ['1. El robot', '<lk-figure><script type="application/json">{"boxes":[{"label":"robot"}]}</script></lk-figure>'],
    ['2. La acción', 'Sólo prosa, como en las partes publicadas.'],
  ]));
  assert.equal(row.ok, true, row.detail);
});

// #399 (L8): un ejemplo resuelto de solo tarjetas de texto no enseña nada que cambie, y el gate
// lo mide paso a paso: cada paso con tarjetas lleva sus datos en ese mismo paso.
const guiadoPorPasos = (form, ...bloquesPorPaso) => `<lk-guided>\n<script type="application/json">\n{"form":"${form}","kicker":"K","question":"¿Cuánto gana?","steps":[${bloquesPorPaso.map((bloques) => `{"title":"Paso","blocks":[${bloques}]}`).join(',')}]}\n</script>\n</lk-guided>`;
const guiadoDeEjemplo = (form, bloques) => guiadoPorPasos(form, bloques, bloques, bloques, bloques);
const TARJETAS_SOLAS = '{"kind":"cards","cards":[{"label":"Ventas","value":"120"},{"label":"Coste","value":"80"}],"focus":0,"tone":"blue"}';
const NUMEROS_DEL_EJEMPLO = '{"kind":"numbers","values":[{"label":"Ventas","value":"120"}],"focusList":[0],"tone":"green"}';

test('un ejemplo resuelto de solo tarjetas de texto falla y nombra el elemento', () => {
  const row = figurasRow(notaConSecciones([['1. La gestión', guiadoDeEjemplo('example', TARJETAS_SOLAS)]]));
  assert.equal(row.ok, false);
  assert.match(row.detail, /lk-guided 1: pasos 1, 2, 3, 4 solo con tarjetas de texto/);
});

test('un ejemplo resuelto con tarjetas junto a sus números pasa', () => {
  const row = figurasRow(notaConSecciones([['1. La gestión', guiadoDeEjemplo('example', `${TARJETAS_SOLAS},${NUMEROS_DEL_EJEMPLO}`)]]));
  assert.equal(row.ok, true, row.detail);
});

test('unas tarjetas fuera de un ejemplo resuelto no activan esta regla', () => {
  const row = figurasRow(notaConSecciones([['1. La gestión', guiadoDeEjemplo('numbers', TARJETAS_SOLAS)]]));
  assert.equal(row.ok, true, row.detail);
});

const FORMULA_DEL_EJEMPLO = '{"kind":"formula","tokens":[{"text":"C"},{"text":" = 100"}],"focus":0,"tone":"blue"}';
const NOTA_DEL_EJEMPLO = '{"kind":"note","text":"Cómo se lee."}';

// #399 (L8): cada paso de solo tarjetas falla aunque otro paso traiga datos, y el aviso nombra
// los pasos ofensores. Caso observado: tres pasos de tarjetas y el cuarto con números.
test('un paso de solo tarjetas falla aunque otro paso traiga datos y nombra sus pasos', () => {
  const observado = guiadoPorPasos('example', TARJETAS_SOLAS, TARJETAS_SOLAS, TARJETAS_SOLAS, `${TARJETAS_SOLAS},${NUMEROS_DEL_EJEMPLO}`);
  const row = figurasRow(notaConSecciones([['1. La gestión', observado]]));
  assert.equal(row.ok, false);
  assert.match(row.detail, /lk-guided 1: pasos 1, 2, 3 solo con tarjetas de texto/);
  const datoPrimero = guiadoPorPasos('example', `${TARJETAS_SOLAS},${NUMEROS_DEL_EJEMPLO}`, TARJETAS_SOLAS, TARJETAS_SOLAS, TARJETAS_SOLAS);
  assert.match(figurasRow(notaConSecciones([['1. La gestión', datoPrimero]])).detail, /pasos 2, 3, 4 solo con tarjetas de texto/);
});

test('una fórmula en el mismo paso que las tarjetas cuenta como datos', () => {
  const row = figurasRow(notaConSecciones([['1. La gestión', guiadoDeEjemplo('example', `${TARJETAS_SOLAS},${FORMULA_DEL_EJEMPLO}`)]]));
  assert.equal(row.ok, true, row.detail);
});

test('una nota no cuenta como dato: tarjetas con nota fallan en cada paso', () => {
  const row = figurasRow(notaConSecciones([['1. La gestión', guiadoDeEjemplo('example', `${TARJETAS_SOLAS},${NOTA_DEL_EJEMPLO}`)]]));
  assert.equal(row.ok, false);
  assert.match(row.detail, /pasos 1, 2, 3, 4 solo con tarjetas de texto/);
});

// `part-check` corre las puertas del estudio (`studio/checks.ts`), y entre ellas `explain-check`,
// que escribe una fila `FALLA <regla> <detalle>`. Esta prueba lee esa misma fila.
test('explain-check rechaza el paso de solo tarjetas en una nota del contrato nuevo', () => {
  const f = join(dir, 'tarjetas-por-paso.md');
  const observado = guiadoPorPasos('example', TARJETAS_SOLAS, TARJETAS_SOLAS, TARJETAS_SOLAS, `${TARJETAS_SOLAS},${NUMEROS_DEL_EJEMPLO}`);
  writeFileSync(f, `${notaDelContratoNuevo()}\n## 3. La gestión\n\n${observado}\n`);
  const r = run(f);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  // La nota ya trae antes el lk-guided del kit: el añadido es el segundo, y el aviso numera por posición.
  assert.match(r.stdout, /FALLA\s+figuras\s+.*lk-guided 2: pasos 1, 2, 3 solo con tarjetas de texto/);
});

// ── #484: la figura de paso se ve, y el paso que solo resume falla ───────────
// El alumno rechazó la Parte 3 de un tema real: la puerta decía «ok figuras sin
// figuras» porque su único payload —un `<lk-guided>` de cuatro pasos de tarjetas y
// números— no se contaba como figura. La parte pasaba por no verse. Su pie de paso
// es un título y cuatro palabras («Suma de obras.»): resume, no explica.
const PARTE_DE_RESUMEN = join(TOOLS, 'explain-check', 'fixtures', 'parte-3-resumen.md');
const PASO_QUE_ENSENA = (caption) => ({
  title: 'Costo',
  label: '1 · Obras',
  caption,
  blocks: [
    { kind: 'cards', focus: 0, cards: [{ label: 'Obras', value: 'Salas', note: '900k' }, { label: 'Riesgo', value: 'Sin fondo', note: 'Base', wrong: true }] },
    { kind: 'numbers', focusList: [0], values: [{ label: 'Costo', value: '900k' }, { label: 'Riesgo', value: '0' }] },
  ],
});
const figuraGuiada = (pasos) => `<lk-guided>\n<script type="application/json">\n${JSON.stringify({
  form: 'example', kicker: 'PRESUPUESTO', question: '¿Cómo se estructura el presupuesto?', steps: pasos,
})}\n</script>\n</lk-guided>`;

// El corpus aprobado fija el pie: los 8 pies del `lk-guided` del kit miden 8 palabras
// (45 caracteres) como mínimo, y cada uno va con un bloque `note` o `formula` que enseña.
const PIE_DE_RESUMEN = 'Suma de obras.';
const PIE_QUE_ENSENA = 'El costo de las obras suma el primer bloque del presupuesto aprobado.';

const GUIDADO_ROTO = `<lk-guided>\n<script type="application/json">\n{"form":"example","steps":[{"title":"Paso"\n</script>\n</lk-guided>`;

test('la figura de paso de la parte real se mide: la puerta no dice «sin figuras» (#484)', () => {
  const r = run(PARTE_DE_RESUMEN);
  assert.doesNotMatch(r.stdout, /ok\s+figuras\s+sin figuras/);
  assert.match(r.stdout, /figura\(s\) de paso/);
});

test('la parte real que solo resume sus pasos falla paso-resumen y nombra el pie (#484)', () => {
  const r = run(PARTE_DE_RESUMEN);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA\s+paso-resumen/);
  assert.match(r.stdout, /Suma de obras/);
});

test('un paso cuyo pie enseña, con su bloque note, pasa paso-resumen (#484)', () => {
  const file = join(dir, 'pie-que-ensena.md');
  const paso = PASO_QUE_ENSENA(PIE_DE_RESUMEN);
  paso.blocks.push({ kind: 'note', text: 'Las obras se pagan con la línea base; el riesgo todavía no tiene fondo.' });
  writeFileSync(file, notaDelContratoNuevo().replace(/<lk-guided[\s\S]*?<\/lk-guided>/, figuraGuiada([paso, paso, paso, paso])));
  const r = run(file);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+paso-resumen/);
});

test('una figura de paso cuyo JSON no se lee se reporta, no se cuenta como ausente (#484)', () => {
  assert.throws(() => JSON.parse(GUIDADO_ROTO.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1]), 'la figura del test tiene que estar ilegible de verdad');
  const row = figurasRow(notaConSecciones([['1. La gestión', GUIDADO_ROTO]]));
  assert.equal(row.ok, false, 'una spec que nadie puede leer pasó como «sin figuras»');
  assert.match(row.detail, /ilegible/);
});

test('las tarjetas y los números de un paso se miden con el rasero de las cajas (#484)', () => {
  const paso = PASO_QUE_ENSENA(PIE_QUE_ENSENA);
  paso.blocks[0].cards[0].note = 'El total sube cada mes y no baja jamás de ahí.';
  const salida = reglaDeProsa(figuraGuiada([paso, paso, paso, paso]));
  assert.equal(salida.ok, false, 'el contenido de las tarjetas del paso no se midió');
  assert.match(salida.detail, /frases en las cajas/);
});

test('un paso con etiquetas cortas y su pie pasa prosa-en-cajas (#484)', () => {
  const salida = reglaDeProsa(figuraGuiada([PASO_QUE_ENSENA(PIE_QUE_ENSENA)]));
  assert.equal(salida.ok, true, salida.detail);
});

test('el ejemplo aprobado de lk-guided pasa prosa-en-cajas (#484)', () => {
  const salida = reglaDeProsa(ejemploDe('lk-guided.html', 'lk-guided'));
  assert.equal(salida.ok, true, salida.detail);
});

// ── #495: una cantidad que cambia se dibuja con barras, no con tarjetas ─────
// El alumno lo dijo cuatro veces: «siguen siendo cajas con texto dentro». El presupuesto de la
// Parte 3 —900k, 950k, 50k, 1M— se dibuja como cuatro tarjetas con un número dentro, y una
// tarjeta con «900.000 USD» es una celda de tabla con borde. El payload real del rechazo vive en
// `explain-check/fixtures/parte-3-presupuesto.md`, copiado de la parte que el alumno rechazó.
const PARTE_DEL_PRESUPUESTO = join(TOOLS, 'explain-check', 'fixtures', 'parte-3-presupuesto.md');
const reglaDeCifras = (src) => cifrasEnCajas.check(leerNota(src, false), { file: 'cifras.md', tools: TOOLS });
// La misma cantidad, dibujada: una barra por fondo y la misma escala en las tres.
const PRESUPUESTO_EN_BARRAS = `<lk-scene>
<script type="application/json">
{"viewBox":"0 0 760 200","caption":"La base crece de 900k a 950k y el total llega a 1M.","scene":{"bars":[{"x":60,"y":40,"rows":[{"label":"Base","value":900,"max":1000,"display":"900k"},{"label":"Línea base","value":950,"max":1000,"display":"950k"},{"label":"Total","value":1000,"max":1000,"display":"1M"}]}]}}
</script>
</lk-scene>`;

test('la parte real del presupuesto dibuja sus cifras como tarjetas y se rechaza (#495)', () => {
  const salida = reglaDeCifras(readFileSync(PARTE_DEL_PRESUPUESTO, 'utf8'));
  assert.equal(salida.ok, false, 'las cifras del presupuesto pasaron como si fueran un dibujo');
  assert.equal(salida.items.length, 4, 'los cuatro pasos del presupuesto dibujan cifras en cajas');
  assert.match(salida.items[0].linea, /lk-guided 1 · paso 1/);
  assert.match(salida.items[0].linea, /900k/);
  // El aviso pide lo que hay que dibujar, no que se acorte el texto.
  assert.match(salida.items[0].linea, /bars/);
});

test('el presupuesto real falla la regla en la puerta y nombra el paso (#495)', () => {
  const r = run(PARTE_DEL_PRESUPUESTO);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA\s+cifras-en-cajas/);
  assert.match(r.stdout, /paso 1/);
});

test('la misma cantidad dibujada con barras pasa (#495)', () => {
  const salida = reglaDeCifras(PRESUPUESTO_EN_BARRAS);
  assert.equal(salida.ok, true, salida.detail);
});

test('una cifra sola en el paso es un valor con nombre, no una cantidad que crece (#495)', () => {
  const unico = guiadoPorPasos('example',
    '{"kind":"cards","focus":0,"cards":[{"label":"Base","value":"900k"},{"label":"Dueño","value":"Director"}]}',
    '{"kind":"numbers","focusList":[0],"values":[{"label":"Gestión","value":"50k"},{"label":"Autoriza","value":"Patrón"}]}');
  const salida = reglaDeCifras(unico);
  assert.equal(salida.ok, true, salida.detail);
});

test('dos cifras de unidades distintas no son una cantidad que crece (#495)', () => {
  const distintas = guiadoPorPasos('example',
    '{"kind":"cards","focus":0,"cards":[{"label":"Plazo","value":"12 meses"},{"label":"Alcance","value":"20 salas"}]}');
  const salida = reglaDeCifras(distintas);
  assert.equal(salida.ok, true, salida.detail);
});

test('una cifra sin unidad escrita no se juzga (#495)', () => {
  // La regla lee la unidad en el texto del valor: sin unidad no adivina, y no rechaza.
  const salida = reglaDeCifras(guiadoDeEjemplo('example', TARJETAS_SOLAS));
  assert.equal(salida.ok, true, salida.detail);
});

test('el ejemplo aprobado del kit pasa la regla de las cifras (#495)', () => {
  const salida = reglaDeCifras(ejemploDe('lk-guided.html', 'lk-guided'));
  assert.equal(salida.ok, true, salida.detail);
});

// ── Story quality (#243) ─────────────────────────────────────────────────────
// La Parte 1 de PL/SQL pasó el estándar y el alumno la rechazó: su historia no
// lleva la línea de SQL en la cabecera (aunque la parte la enseña) y sus pasos
// dibujan solo cajas con texto. Las dos son estructurales: se leen del JSON.
const PARTE_PLSQL = join(TOOLS, '..', 'internal', 'engine', 'testdata', 'plsql-parte-1.md');

// Una historia con la línea de código en su cabecera: un `equation` por paso con
// el token del paso resaltado.
const HISTORIA_CON_CABECERA = `<lk-story>
<script type="application/json">
{"kind":"derivation","title":"El débito","viewBox":"0 0 360 210","steps":[
 {"title":"Débito","facts":[["u","el UPDATE del débito"],["set","el saldo que resta"]],"equation":{"size":18,"atoms":[{"t":"UPDATE ","id":"u"},{"t":"cuentas","id":"t"},{"t":" SET saldo = saldo - 200","id":"set"}]},"focus":["set"],
  "narrator":"El débito resta 200 en la cuenta 10.","stage":{"scene":{"actors":[{"id":"c10","kind":"row","x":90,"y":110,"size":64,"tone":"blue","tag":"Cuenta 10"}],"marks":[{"kind":"ok","actors":["c10"]}]}}}
]}
</script>
</lk-story>`;

test('la parte real de PL/SQL no lleva la línea de SQL en la cabecera de su historia', () => {
  const r = run(PARTE_PLSQL);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA historia-cabecera/);
  assert.match(r.stdout, /equation\.atoms|formula\.atoms/);
  assert.match(r.stdout, /focus/);
});

test('una historia con la línea de código en su cabecera pasa', () => {
  const file = join(dir, 'cabecera-con-linea.md');
  writeFileSync(file, CUMPLE.replace(HISTORIA, HISTORIA_CON_CABECERA));
  const r = run(file);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+historia-cabecera/);
});

test('la parte real de PL/SQL dibuja su historia con cajas y texto', () => {
  const r = run(PARTE_PLSQL);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA escenario-de-cajas/);
  // El rechazo nombra el vocabulario que hay que usar.
  for (const word of ['actors', 'props', 'moves', '<lk-cards>', '<lk-memory>', '<lk-tables>', '<lk-venn>']) {
    assert.ok(r.stdout.includes(word), `el rechazo no nombra ${word}: ${r.stdout}`);
  }
});

test('una historia con actores en su escenario pasa el escenario', () => {
  const file = join(dir, 'escenario-con-actores.md');
  writeFileSync(file, CUMPLE);
  const r = run(file);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+escenario-de-cajas/);
});

test('una historia que dibuja una pieza en su escenario pasa el escenario', () => {
  const file = join(dir, 'escenario-con-pieza.md');
  writeFileSync(file, CUMPLE.replace(HISTORIA, `<lk-story>
<script type="application/json">
{"kind":"derivation","title":"El robot sube","viewBox":"0 0 360 300","steps":[
 {"title":"Las tarjetas","facts":[["compila","el veredicto del caso"]],"narrator":"Cada paso cuesta menos.","stage":{"cards":{"cards":[{"verdict":"ok","title":"compila"}]}}}
]}
</script>
</lk-story>`));
  const r = run(file);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+escenario-de-cajas/);
});

// Un icono sobre una caja es su adorno (#273): la parte real de Git dibuja dos cajas, una
// flecha y el documento sobre «Commit», y eso no es un dibujo. Un icono suelto sí lo es.
const PARTE_GIT = join(TOOLS, '..', 'internal', 'engine', 'testdata', 'git-branching-parte-1.md');
test('la escena quieta de la parte real de Git es cajas y flechas con un adorno', () => {
  const r = run(PARTE_GIT);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA escenario-de-cajas/);
});

test('un icono suelto en una escena de cajas sí es un dibujo', () => {
  const file = join(dir, 'escena-con-icono-suelto.md');
  writeFileSync(file, CUMPLE.replace(ESCENA, `<lk-scene>
<script type="application/json">
{"viewBox":"0 0 760 200","caption":"El estado entra y la acción sale.","scene":{"boxes":[{"x":88,"y":48,"w":212,"h":100,"label":"el estado","tone":"blue","size":22}],"icons":[{"kind":"robot","x":380,"y":170,"size":56,"tone":"slate"}],"arrows":[{"x1":306,"y1":98,"x2":412,"y2":98,"tone":"slate","width":3}]}}
</script>
</lk-scene>`));
  const r = run(file);
  assert.match(r.stdout, /ok\s+escenario-de-cajas/);
});

test('una historia cuyos pasos solo dibujan cajas y un icono sobre una caja falla el escenario', () => {
  const file = join(dir, 'escenario-con-adorno.md');
  writeFileSync(file, CUMPLE.replace(HISTORIA, `<lk-story>
<script type="application/json">
{"kind":"derivation","title":"Dos cajas","viewBox":"0 0 360 210","steps":[
 {"title":"Uno","equation":{"atoms":[{"t":"a","id":"a"}]},"narrator":"Uno.","stage":{"scene":{"boxes":[{"x":40,"y":60,"w":120,"h":80,"label":"HEAD","tone":"blue"}],"icons":[{"kind":"doc","x":150,"y":72,"size":20,"tone":"slate"}]}}}
]}
</script>
</lk-story>`));
  const r = run(file);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA escenario-de-cajas/);
});

// ── #419: la figura no repite la prosa ──────────────────────────────────────
// Una frase por caja, unidas por flechas, nada dibujado: el alumno lee el mismo
// párrafo dos veces. La regla mide dos señales —la caja que lleva una frase y la
// figura que no dibuja nada fuera del texto— y deja pasar el título corto con su
// sub-línea, como en un diagrama de causa o de estado. Los umbrales salen del
// corpus aprobado: sus 127 cajas miden 34 caracteres y 6 palabras como mucho, y
// ninguna termina en punto.
const ESCENA_DE_PROSA = `<lk-scene>
<script type="application/json">
{"viewBox":"0 0 760 200","scene":{"boxes":[
 {"x":20,"y":40,"w":200,"h":100,"label":"El cliente envía el paquete SYN al servidor.","tone":"blue"},
 {"x":280,"y":40,"w":200,"h":100,"label":"El servidor recibe el paquete y reserva recursos.","tone":"slate"},
 {"x":540,"y":40,"w":200,"h":100,"label":"El cliente espera la respuesta del servidor.","tone":"green"}],
 "arrows":[{"x1":220,"y1":90,"x2":280,"y2":90},{"x1":480,"y1":90,"x2":540,"y2":90}]}}
</script>
</lk-scene>`;

// Las mismas cajas sin punto final: cada una es una cláusula de cuatro palabras o
// más, así que la segunda señal las lee como prosa aunque no acaben en punto.
const ESCENA_DE_CLAUSULAS = `<lk-scene>
<script type="application/json">
{"viewBox":"0 0 760 200","scene":{"boxes":[
 {"x":20,"y":40,"w":200,"h":100,"label":"el cliente envia el paquete","tone":"blue"},
 {"x":280,"y":40,"w":200,"h":100,"label":"el servidor recibe la peticion","tone":"slate"},
 {"x":540,"y":40,"w":200,"h":100,"label":"el cliente espera respuesta","tone":"green"}],
 "arrows":[{"x1":220,"y1":90,"x2":280,"y2":90},{"x1":480,"y1":90,"x2":540,"y2":90}]}}
</script>
</lk-scene>`;

const reglaDeProsa = (src) => prosaEnCajas.check(leerNota(src, false), { file: 'prosa.md', tools: TOOLS });

test('una figura con una frase por caja y nada dibujado es prosa en cajas (#419)', () => {
  const file = join(dir, 'prosa-en-cajas.md');
  writeFileSync(file, CUMPLE.replace(ESCENA, ESCENA_DE_PROSA));
  const r = run(file);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA prosa-en-cajas/);
  assert.match(r.stdout, /El cliente envía el paquete SYN al servidor/);
});

test('sin punto final, las cláusulas de cuatro palabras en cajas y sin dibujo son prosa', () => {
  const salida = reglaDeProsa(ESCENA_DE_CLAUSULAS);
  assert.equal(salida.ok, false, 'la segunda señal no midió nada');
  assert.match(salida.detail, /frases en las cajas/);
});

test('un diagrama de causa con título corto y sub-línea por caja pasa', () => {
  const salida = reglaDeProsa(`<lk-scene>
<script type="application/json">
{"viewBox":"0 0 760 200","scene":{"boxes":[
 {"x":20,"y":40,"w":200,"h":100,"label":"la página","sub":"la pide el cliente","tone":"blue"},
 {"x":280,"y":40,"w":200,"h":100,"label":"el servidor","sub":"responde con el HTML","tone":"slate"}],
 "arrows":[{"x1":220,"y1":90,"x2":280,"y2":90}]}}
</script>
</lk-scene>`);
  assert.equal(salida.ok, true, salida.detail);
});

test('el dibujo salva las cláusulas: con un icono suelto la figura no es prosa en cajas', () => {
  const conDibujo = ESCENA_DE_CLAUSULAS.replace('"boxes":[', '"icons":[{"kind":"gear","x":700,"y":150,"size":40}],"boxes":[');
  const salida = reglaDeProsa(conDibujo);
  assert.equal(salida.ok, true, salida.detail);
});

// ── #429: la puerta de #419 se mide sobre lo que el lector ve ────────────────
// Una escena con su dibujo fuera de las cajas, para que solo la primera señal
// (la caja que lleva una frase) pueda dispararse: así el probe no es ciego.
const escenaConRotulo = (rotulo, sub) => `<lk-scene>
<script type="application/json">
${JSON.stringify({
  viewBox: '0 0 760 200',
  scene: {
    boxes: [{ x: 20, y: 40, w: 200, h: 100, label: rotulo, ...(sub ? { sub } : {}), tone: 'blue' }],
    icons: [{ kind: 'gear', x: 700, y: 170, size: 20 }]
  }
})}
</script>
</lk-scene>`;

// El umbral son «40 caracteres» del título que el lector ve. La misma cadena
// escrita en NFC mide 38 y pasa; escrita en NFD mide 42 y se declara frase. Un
// texto que se lee igual no puede recibir dos veredictos distintos: el corrector
// no ve la forma de normalización.
test('el mismo título compuesto y descompuesto mide lo mismo: 38 caracteres son 38', () => {
  const titulo = 'Configuración rápida del módulo básico';
  assert.equal(titulo.length, 38, 'el título compuesto cabe por debajo del límite');
  assert.equal(titulo.normalize('NFD').normalize('NFC'), titulo, 'es el mismo texto, escrito de dos maneras');
  const compuesta = reglaDeProsa(escenaConRotulo(titulo));
  const descompuesta = reglaDeProsa(escenaConRotulo(titulo.normalize('NFD')));
  assert.equal(compuesta.ok, true, compuesta.detail);
  assert.equal(descompuesta.ok, true, `la forma descompuesta del mismo título: ${descompuesta.detail}`);
});

// El comentario de la regla delega la spec ilegible: «una spec ilegible no se mide
// aquí (la reporta la regla del JSON)». Ninguna regla la reporta —todas hacen
// `catch { … }` y siguen—, así que una figura cuyo JSON no se lee pasa la puerta
// entera: la nota queda idéntica salvo la llave que falta y sigue «cumpliendo el
// estándar». Lo que la regla no puede medir no puede darlo por bueno.
test('una figura cuyo JSON no se lee no pasa la puerta en silencio (#429)', () => {
  const ESCENA_ILEGIBLE = ESCENA.replace('"tone":"slate"}]}}', '"tone":"slate"}]}');
  const payload = ESCENA_ILEGIBLE.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];
  assert.throws(() => JSON.parse(payload), 'la escena del test tiene que estar ilegible de verdad');
  const file = join(dir, 'spec-ilegible.md');
  writeFileSync(file, CUMPLE.replace(ESCENA, ESCENA_ILEGIBLE));
  const r = run(file);
  assert.equal(r.status, 1, `una spec que nadie puede leer pasó la puerta: ${r.stdout}${r.stderr}`);
});

// #273, la regla hermana: «un icono sobre una caja es su adorno: el kit lo lleva a
// una esquina de esa caja y no dibuja nada que la caja no dibuje». Aquí cualquier
// `icons` cuenta como dibujo, también el que está encima de una caja, así que un
// icono decorativo compra la figura entera y sus cajas de cláusulas pasan. Las dos
// puertas miden lo mismo y no pueden dar veredictos opuestos.
test('un icono encima de una caja es adorno y no salva las cláusulas (#273)', () => {
  const iconoEnLaCaja = ESCENA_DE_CLAUSULAS.replace('"boxes":[', '"icons":[{"kind":"gear","x":120,"y":90,"size":24}],"boxes":[');
  assert.notEqual(iconoEnLaCaja, ESCENA_DE_CLAUSULAS, 'el icono tiene que estar dentro del JSON de la figura');
  const salida = reglaDeProsa(iconoEnLaCaja);
  assert.equal(salida.ok, false, 'un icono dentro de una caja no es un dibujo: las cláusulas siguen siendo prosa');
});

// Un punto seguido de un carácter invisible sigue siendo un punto: el lector ve
// «…paquete.», pero `/[.…]$/` no lo ve porque la cadena acaba en U+200B. Un texto
// que se lee como una frase no puede pasar por no serlo según qué byte venga
// detrás del punto; el espacio normal y el salto de línea ya cuentan como punto
// final, y el ancho cero tiene que contar igual.
test('una frase acabada en punto y en un carácter invisible sigue siendo una frase', () => {
  const salida = reglaDeProsa(escenaConRotulo('El cliente envía el paquete.\u200B'));
  assert.equal(salida.ok, false, 'el punto final no desaparece por un carácter que no se ve');
});

// La caja dibuja su `label` y su `sub` (`integrations/pi/kit/kit.js:1512`:
// `sub: b.sub || ''`), así que la sub-línea es texto de la misma caja que el umbral
// mide. La regla solo mira `label`: nueve palabras sin punto final dentro de la caja
// se leen como prosa y pasan la puerta. El título corto con su sub-línea corta sigue
// pasando; lo que no puede pasar es una frase en el sitio donde ya se mide.
test('una sub-línea de nueve palabras dentro de la caja es prosa, no un título', () => {
  const salida = reglaDeProsa(escenaConRotulo('la página', 'el cliente pide la página y espera la respuesta'));
  assert.equal(salida.ok, false, 'la sub-línea de la caja es lo que el lector lee en la caja');
});

test('el corpus aprobado no lleva prosa en cajas', () => {
  const fixtures = join(TOOLS, '..', 'integrations', 'pi', 'kit', 'test', 'fixtures');
  const corpus = [
    ...readdirSync(fixtures).filter((f) => f.endsWith('.md')).map((f) => join(fixtures, f)),
    ...readdirSync(join(fixtures, 'bench286')).filter((f) => f.endsWith('.md')).map((f) => join(fixtures, 'bench286', f)),
    join(TOOLS, '..', 'skills', 'explicacion-interactiva', 'references', 'ejemplo-aprobado.md'),
  ];
  for (const archivo of corpus) {
    const salida = prosaEnCajas.check(leerNota(readFileSync(archivo, 'utf8'), false), { file: archivo, tools: TOOLS });
    assert.equal(salida.ok, true, `${relative(TOOLS, archivo)}: ${salida.detail}`);
  }
});

// ── Personajes, escenas y la pieza que le toca (#245) ────────────────────────
// La Parte 1 de PL/SQL pasó todas las puertas y el alumno la rechazó igual: sus
// actores son rectángulos con una etiqueta («Cuenta 10»), su escena quieta es dos
// cajas y una flecha, y la idea «memoria de sesión contra disco» se dibuja con
// cajas aunque el kit tiene `lk-memory` para eso. Las tres reglas se leen del
// JSON, sin navegador, y el motor aplica las dos primeras con claves aditivas.
const PARTE_ACTORES = join(TOOLS, '..', 'internal', 'engine', 'testdata', 'plsql-parte-1-actores.md');

// Una historia de cajas cuando un personaje encaja: «Cuenta 10» es una fila de la
// tabla `cuentas`, y una fila se dibuja como fila.
const HISTORIA_DE_CAJAS = `<lk-story>
<script type="application/json">
{"kind":"derivation","title":"Las dos cuentas","viewBox":"0 0 360 210","steps":[
 {"title":"Los saldos","facts":[["c10","Cuenta 10"],["c20","Cuenta 20"]],"equation":{"atoms":[{"t":"SELECT saldo FROM cuentas;","id":"q"}]},"focus":["q"],"narrator":"Las dos cuentas están en reposo.","stage":{"scene":{"actors":[{"id":"c10","x":30,"y":40,"w":135,"h":85,"label":"Cuenta 10","tone":"slate"},{"id":"c20","x":195,"y":40,"w":135,"h":85,"label":"Cuenta 20","tone":"slate"}]}}}
]}
</script>
</lk-story>`;

test('la parte real de PL/SQL dibuja sus actores como cajas con su nombre', () => {
  const r = run(PARTE_ACTORES);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA actor-sin-personaje/);
  // El rechazo nombra el personaje que encaja para el actor que lo tiene.
  assert.match(r.stdout, /Cuenta 10/);
  assert.match(r.stdout, /row/);
  // Y nombra los personajes que hay para dibujar.
  for (const kind of ['database', 'session', 'lock', 'server', 'process', 'file', 'packet', 'robot']) {
    assert.ok(r.stdout.includes(kind), `el rechazo no nombra ${kind}: ${r.stdout}`);
  }
});

test('una historia de cajas cuando un personaje encaja falla el personaje', () => {
  const file = join(dir, 'historia-de-cajas.md');
  writeFileSync(file, CUMPLE.replace(HISTORIA, HISTORIA_DE_CAJAS));
  const r = run(file);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA actor-sin-personaje/);
});

test('una historia con el personaje dibujado pasa el personaje', () => {
  const file = join(dir, 'historia-con-personaje.md');
  writeFileSync(file, CUMPLE);
  const r = run(file);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+actor-sin-personaje/);
});

// La escena quieta se mide con el mismo rasero que el escenario de la historia:
// dos cajas y una flecha no son un dibujo.
test('la escena quieta de la parte real es dos cajas y una flecha', () => {
  const r = run(PARTE_ACTORES);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA escenario-de-cajas/);
  assert.match(r.stdout, /<lk-scene>/);
});

test('una escena quieta de cajas y flechas falla el escenario', () => {
  const file = join(dir, 'escena-de-cajas.md');
  writeFileSync(file, CUMPLE.replace(ESCENA, `<lk-scene>
<script type="application/json">
{"viewBox":"0 0 760 200","caption":"El estado entra y la acción sale.","scene":{"boxes":[{"x":88,"y":48,"w":212,"h":100,"label":"el estado","tone":"blue","size":22},{"x":420,"y":48,"w":212,"h":100,"label":"la acción","tone":"green","size":22}],"arrows":[{"x1":306,"y1":98,"x2":412,"y2":98,"tone":"slate","width":3,"label":"sale"}]}}
</script>
</lk-scene>`));
  const r = run(file);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA escenario-de-cajas/);
});

// La pieza que le toca a la idea: el código que cambia filas guardadas se cuenta
// con `lk-tables` o `lk-memory`, nunca con una escena de cajas.
test('la parte real cambia filas y no trae la pieza que lo cuenta', () => {
  const r = run(PARTE_ACTORES);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA pieza-adecuada/);
  assert.match(r.stdout, /lk-tables/);
  assert.match(r.stdout, /lk-memory/);
});

test('una parte con UPDATE y sin tablas ni memoria falla la pieza', () => {
  const file = join(dir, 'update-sin-pieza.md');
  writeFileSync(file, `${CUMPLE}\n\`\`\`sql\nUPDATE cuentas SET saldo = saldo - 200 WHERE id = 10;\n\`\`\`\n`);
  const r = run(file);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA pieza-adecuada/);
});

test('una parte con UPDATE y lk-memory pasa la pieza', () => {
  const file = join(dir, 'update-con-memoria.md');
  writeFileSync(file, CUMPLE.replace(ESCENA, `<lk-memory>
<script type="application/json">
{"title":"La sesión y el disco","columns":[{"id":"s","label":"SESIÓN"},{"id":"d","label":"DISCO"}],"steps":[
 {"code":"UPDATE cuentas SET saldo = saldo - 200 WHERE id = 10;","rows":[
  {"s":{"id":"v","name":"v_saldo","cells":["800"],"tone":"blue"},"d":{"id":"h","name":"cuentas","cells":["saldo 1000"],"tone":"slate"}}]}
]}
</script>
</lk-memory>`));
  const r = run(file);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+pieza-adecuada/);
});

// Una parte que contrasta el código que compila con el que falla se cuenta con
// tarjetas de veredicto, no con dos bloques de código seguidos.
const CONTRASTE = `\`\`\`sql
SELECT saldo FROM cuentas WHERE id = 10;
\`\`\`

Así se lee una fila.

\`\`\`sql
SELECT saldo FROM cuentas WHERE id = 'diez';
\`\`\`

Así no compila: el id es un número.

`;

test('una parte que contrasta código que compila y que falla sin tarjetas falla la pieza', () => {
  const file = join(dir, 'contraste-sin-tarjetas.md');
  writeFileSync(file, `${CUMPLE}\n${CONTRASTE}`);
  const r = run(file);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA pieza-adecuada/);
  assert.match(r.stdout, /lk-cards/);
});

test('una parte que contrasta código y dibuja sus tarjetas pasa la pieza', () => {
  const file = join(dir, 'contraste-con-tarjetas.md');
  writeFileSync(file, CUMPLE
    .replace(ESCENA, `<lk-cards>
<script type="application/json">
{"title":"Con id número y con id texto","cards":[
 {"verdict":"ok","pill":"COMPILA","title":"id = 10","reason":"el id es un número"},
 {"verdict":"no","pill":"NO COMPILA","title":"id = 'diez'","reason":"el id es texto"}]}
</script>
</lk-cards>`)
    .replace(HISTORIA, HISTORIA_CON_CABECERA)
    .concat(`\n${CONTRASTE}`));
  const r = run(file);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+pieza-adecuada/);
});

// ── Lo que midió el banco (#246) ─────────────────────────────────────────────
// Las cinco partes del banco pasaron las cuatro puertas y ninguna enseña nada:
// sus recorridos son dos robots quietos en tres pasos (ni un movimiento, ni un
// cambio de estado), su «ecuación» de cabecera es un esquema en texto
// («Cliente ---[ SYN ]---> Servidor») y cada paso lleva un `scene` que el esquema
// no lee. La parte real del banco es la prueba.
const PARTE_BANCO = join(TOOLS, '..', 'internal', 'engine', 'testdata', 'tcp-parte-1-banco.md');

test('la parte del banco dibuja un recorrido que no mueve nada', () => {
  const r = run(PARTE_BANCO);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA historia-quieta/);
  assert.match(r.stdout, /moves/);
  assert.match(r.stdout, /estado/);
});

test('la cabecera del banco es un esquema en texto, no la línea de código', () => {
  const r = run(PARTE_BANCO);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA cabecera-con-flechas/);
  assert.match(r.stdout, /--->|---\[/);
});

test('los pasos del banco llevan una clave que el esquema no lee', () => {
  const r = run(PARTE_BANCO);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA clave-muerta/);
  assert.match(r.stdout, /`scene`/);
  assert.match(r.stdout, /stage/);
});

// Una historia que cambia algo —un estado, una pieza, un movimiento— no es quieta.
test('una historia que cambia un estado pasa la quietud', () => {
  const file = join(dir, 'historia-viva.md');
  writeFileSync(file, CUMPLE);
  const r = run(file);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+historia-quieta/);
});

// Una historia con la línea de código en su cabecera no lleva flechas de texto.
test('una cabecera con la línea de código pasa', () => {
  const file = join(dir, 'cabecera-de-codigo.md');
  writeFileSync(file, CUMPLE.replace(HISTORIA, HISTORIA_CON_CABECERA));
  const r = run(file);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+cabecera-con-flechas/);
});

// Una etiqueta de escena con un flujo de texto tampoco se dibuja: se escribe.
test('una etiqueta de escena con flechas de texto es un hallazgo', () => {
  const file = join(dir, 'etiqueta-con-flechas.md');
  writeFileSync(file, CUMPLE.replace(ESCENA, `<lk-scene>
<script type="application/json">
{"viewBox":"0 0 760 200","caption":"El flujo.","scene":{"labels":[{"x":380,"y":120,"text":"[Inicio] ---> [Cursos] ---> [Perfil]","size":18}],"icons":[{"kind":"gear","x":200,"y":60,"size":48,"tone":"slate"}]}}
</script>
</lk-scene>`));
  const r = run(file);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA cabecera-con-flechas/);
});

// La prosa también: la regla de ASCII cubre ahora las flechas de texto.
test('una flecha de texto en la prosa falla el ascii', () => {
  const file = join(dir, 'prosa-con-flechas.md');
  writeFileSync(file, CUMPLE.replace('**Estado**: es todo lo que hace falta saber para decidir.',
    '**Estado**: es todo lo que hace falta saber para decidir.\n\nEl flujo es Cliente ---> Servidor y vuelve.'));
  const r = run(file);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA ascii/);
});

test('una historia sin claves muertas pasa', () => {
  const file = join(dir, 'sin-claves-muertas.md');
  writeFileSync(file, CUMPLE);
  const r = run(file);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+clave-muerta/);
});

// ── Lo que midió el banco 2 (#261) ───────────────────────────────────────────
// Las cuatro partes del segundo banco pasaron todas las puertas y eran genéricas:
// una marca que repite el movimiento (la flecha «SYN» y luego «✓ SYN»), una tarjeta
// teñida de rojo para un estado válido (DETACHED) y un ojo o un lápiz que el texto
// no nombra. Son las partes reales del banco: se miden tal cual salieron.
const BANCO_2 = join(TOOLS, 'register', 'fixtures', 'bench261');
const bancoDos = (nombre) => join(BANCO_2, nombre);

test('el banco de TCP repite el movimiento en su marca: «SYN» bajo la flecha «SYN»', () => {
  const r = run(bancoDos('tcp-handshake.md'));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA marca-eco/);
  assert.match(r.stdout, /«SYN»/);
});

test('el banco de Rust repite el verbo del movimiento en su marca: «presta»', () => {
  const r = run(bancoDos('rust-borrowing.md'));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA marca-eco/);
  assert.match(r.stdout, /«presta»/);
});

test('el banco de Git tiñe de rojo un estado válido: DETACHED no es un error', () => {
  const r = run(bancoDos('git-branching.md'));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA veredicto-sin-error/);
  assert.match(r.stdout, /DETACHED/);
});

test('el banco de Git lleva el ojo y el lápiz en HEAD sin que el texto hable de leer o escribir', () => {
  const r = run(bancoDos('git-branching.md'));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA accesorio-sin-sentido/);
  assert.match(r.stdout, /HEAD en rama activa/);
});

test('el banco de TCP lleva un icono de lectura en el acuse sin que su texto lo diga', () => {
  const r = run(bancoDos('tcp-handshake.md'));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA accesorio-sin-sentido/);
});

// El banco de Bayes no repite marcas, no tiñe tarjetas y no lleva iconos: pasa las
// reglas nuevas, que no son un castigo a todo lo que tiene una tarjeta.
test('el banco de Bayes pasa las reglas de marca, veredicto e icono', () => {
  const r = run(bancoDos('bayes-theorem.md'));
  assert.match(r.stdout, /ok\s+marca-eco/);
  assert.match(r.stdout, /ok\s+veredicto-sin-error/);
  assert.match(r.stdout, /ok\s+accesorio-sin-sentido/);
});

// Una marca que nombra el resultado, no el movimiento, pasa: el ✓ dice «conexión
// pedida» y no repite la flecha. Se cambia solo la marca del paso 1; el paso 2 sigue.
test('una marca que nombra el resultado, no el movimiento, deja de ser eco en su paso', () => {
  const file = join(dir, 'tcp-marca-resultado.md');
  const origen = readFileSync(bancoDos('tcp-handshake.md'), 'utf8');
  const editado = origen.replace('{ "kind": "ok", "actor": "c1", "label": "SYN" }', '{ "kind": "ok", "actor": "c1", "label": "conexión pedida" }');
  assert.notEqual(editado, origen, 'el texto a cambiar no está en el banco');
  writeFileSync(file, editado);
  const r = run(file);
  assert.match(r.stdout, /FALLA marca-eco/);
  assert.match(r.stdout, /el paso 2 marca «SYN-ACK»/);
  assert.doesNotMatch(r.stdout, /el paso 1 marca/);
});

// Una tarjeta neutra con los dos estados válidos no se tiñe: el banco de Git con
// DETACHED como contraste neutro pasa la regla del veredicto.
test('una tarjeta neutra con un estado válido no se tiñe de error', () => {
  const file = join(dir, 'git-neutro.md');
  const origen = readFileSync(bancoDos('git-branching.md'), 'utf8');
  const editado = origen.replace('"verdict": "no",\n      "pill": "DETACHED"', '"verdict": "neutral",\n      "pill": "DETACHED"');
  assert.notEqual(editado, origen, 'el veredicto a cambiar no está en el banco');
  writeFileSync(file, editado);
  const r = run(file);
  assert.match(r.stdout, /ok\s+veredicto-sin-error/);
});

// Una tarjeta de error con su veredicto de error pasa, y su icono también si la
// razón dice qué se lee.
const CASOS_CON_ICONO = (verdict, pill, razon) => `<lk-cards>
<script type="application/json">
{"title":"Dos casos","cards":[
 {"id":"a","verdict":"${verdict}","pill":"${pill}","title":"Caso compartido","draw":{"refs":[{"text":"&s1","icon":"read","tone":"green"}],"target":{"text":"s1"}},"reason":"${razon}"},
 {"id":"b","verdict":"ok","pill":"COMPILA","title":"Otro caso","draw":{"refs":[{"text":"s2","tone":"slate"}],"target":{"text":"s1"}},"reason":"Sin icono."}
]}
</script>
</lk-cards>`;

test('una tarjeta de error con veredicto de error pasa la regla del veredicto', () => {
  const file = join(dir, 'tarjeta-error.md');
  writeFileSync(file, CUMPLE_SIN_HISTORIA + CASOS_CON_ICONO('no', 'NO COMPILA', 'Se lee y se mueve a la vez.'));
  const r = run(file);
  assert.match(r.stdout, /ok\s+veredicto-sin-error/);
});

test('un icono de lectura cuya razón dice que se lee pasa la regla del icono', () => {
  const file = join(dir, 'icono-con-sentido.md');
  writeFileSync(file, CUMPLE_SIN_HISTORIA + CASOS_CON_ICONO('ok', 'COMPILA', 'El ojo lee el dato sin moverlo.'));
  const r = run(file);
  assert.match(r.stdout, /ok\s+accesorio-sin-sentido/);
});

test('un icono de lectura cuya razón no dice nada de leer es un hallazgo', () => {
  const file = join(dir, 'icono-sin-sentido.md');
  writeFileSync(file, CUMPLE_SIN_HISTORIA + CASOS_CON_ICONO('ok', 'COMPILA', 'Lo compara con el otro caso.'));
  const r = run(file);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA accesorio-sin-sentido/);
  assert.match(r.stdout, /Caso compartido/);
});

// ── Probabilidad: los conteos antes que la fórmula (#261) ─────────────────────────────────────────
// Una parte de probabilidad cuenta los casos antes de la fórmula. El ejemplo de Bayes con
// mil personas es el modelo gated: la skill lo nombra y el banco de la gate lo mide.
const KIT_EXAMPLES = join(TOOLS, '..', 'integrations', 'pi', 'kit', 'examples');

test('el ejemplo de Bayes con mil personas cuenta los casos antes de la fórmula y cumple el estándar', () => {
  const r = run(join(KIT_EXAMPLES, 'bayes-mil-personas.md'));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /cumple el estándar/);
});

test('la skill y sus visuales piden contar antes de la fórmula, con el ejemplo de mil personas', () => {
  const repo = join(TOOLS, '..');
  const skill = readFileSync(join(repo, 'skills', 'explicacion-interactiva', 'SKILL.md'), 'utf8');
  const visuales = readFileSync(join(repo, 'skills', 'explicacion-interactiva', 'references', 'visuales.md'), 'utf8');
  for (const [name, text] of [['SKILL.md', skill], ['visuales.md', visuales]]) {
    assert.match(text, /probabilidad/i, `${name} no nombra la probabilidad`);
    assert.match(text, /conteos[^\n]*antes de la fórmula|antes de la fórmula[^\n]*conteos/i, `${name} no pide los conteos antes de la fórmula`);
    assert.match(text, /mil personas/i, `${name} no nombra el ejemplo de mil personas`);
  }
});

// La nota es lo que la persona lee (#265): la página rica de #261 queda revertida. La skill y AGENTS.md
// dicen que no se escribe un .html aparte para una parte, y que la página no es obligatoria.
test('la skill y AGENTS.md dicen que la nota es lo que se lee, sin .html aparte: la página rica ya no es obligatoria', () => {
  const skill = readFileSync(join(TOOLS, '..', 'skills', 'explicacion-interactiva', 'SKILL.md'), 'utf8');
  const agents = readFileSync(join(TOOLS, '..', 'deploy', 'vps', 'learnings', 'AGENTS.md'), 'utf8');
  for (const [name, text] of [['SKILL.md', skill], ['AGENTS.md', agents]]) {
    assert.match(text, /nota[^\n]*lo que (se lee|lee la persona)|lo que lee la persona[^\n]*nota/i, `${name} no dice que la nota es lo que se lee`);
    assert.match(text, /\.html aparte|aparte[^\n]*\.html/i, `${name} no dice que no se escribe un .html aparte para una parte`);
    assert.doesNotMatch(text, /página rica[^\n]*obligatoria|obligatoria[^\n]*página rica/i, `${name} todavía pide la página rica`);
    assert.doesNotMatch(text, /avisa[^\n]*\.html|\.html[^\n]*avisa/i, `${name} todavía dice que el estudio avisa si falta el .html`);
  }
});

// Los hallazgos del banco #264 se miden con la misma puerta, en la nota y en la página (#265). Los cinco
// términos de la parte TCP seguidos son un glosario en bloque, y su mini-quiz numerado no es el lk-quiz.
const BENCH265 = join(TOOLS, 'register', 'fixtures', 'bench265');
const reportOf = (file) => {
  const r = spawnSync(process.execPath, [join(TOOLS, 'explain-check.mjs'), file, '--json'], { encoding: 'utf8' });
  return JSON.parse(r.stdout);
};
const rowsOf = (file) => Object.fromEntries(reportOf(file).rows.map((row) => [row.rule, row]));

test('el glosario en bloque: cinco «Término: Es …» seguidos se refusan, y se cita el primero', () => {
  const rows = rowsOf(join(BENCH265, 'notas', 'tcp-handshake.md'));
  assert.equal(rows['glosario-en-bloque']?.ok, false, 'five definitions in a row pass the glossary rule');
  assert.match(rows['glosario-en-bloque'].detail, /5 definiciones seguidas/);
  assert.match(rows['glosario-en-bloque'].items[0].linea, /Cliente/, 'the first definition of the run is cited');
});

test('el mini-quiz numerado no es el lk-quiz: la lista bajo «Mini-quiz» falla, el encabezado solo pasa', () => {
  const bench = rowsOf(join(BENCH265, 'notas', 'tcp-handshake.md'));
  assert.equal(bench['mini-quiz']?.ok, false, `the numbered list passes: ${bench['mini-quiz']?.detail}`);
  assert.match(bench['mini-quiz'].detail, /lk-quiz/);
  assert.equal(rowsOf(join(BENCH265, 'clean', 'tcp-handshake.md'))['mini-quiz']?.ok, true);
});

test('la página que escribió el turno se mide como nota: la del banco no pasa y la limpia sí', () => {
  const page = rowsOf(join(BENCH265, 'paginas', 'tcp-handshake.html'));
  assert.equal(page['glosario-en-bloque']?.ok, false, 'the bench page passes the glossary rule');
  assert.equal(page['mini-quiz']?.ok, false, 'the bench page keeps its numbered list as its quiz');
  const clean = rowsOf(join(BENCH265, 'clean', 'tcp-handshake.html'));
  const fallan = Object.values(clean).filter((row) => row.ok === false).map((row) => row.rule);
  assert.deepEqual(fallan, [], 'the clean page fails a rule');
});

test('la parte limpia pasa todas las reglas, con las definiciones repartidas y el mini-quiz interactivo', () => {
  const rows = rowsOf(join(BENCH265, 'clean', 'tcp-handshake.md'));
  assert.equal(rows['glosario-en-bloque']?.ok, true, `the clean note: ${rows['glosario-en-bloque']?.detail}`);
  assert.equal(rows['mini-quiz']?.ok, true);
});

test('una página HTML con un fence falla con la línea exacta y no se sirve', () => {
  const file = join(dir, 'pagina-con-fence.html');
  writeFileSync(file, '<html>\n<body>\n<p>Una explicación.</p>\n```sql\nSELECT saldo FROM cuentas;\n```\n</body>\n</html>\n');
  const report = reportOf(file);
  const row = report.rows.find((r) => r.rule === 'codigo-pagina');
  assert.deepEqual(row, {
    rule: 'codigo-pagina',
    ok: false,
    detail: 'línea 4, línea 6: usa <pre><code class="language-…"> en lugar de un fence Markdown',
    authoringOnly: false,
  });
  assert.equal(report.serves, false);
});

test('los bloques HTML pre/code se excluyen de prosa y registro, pero el code inline sigue en su frase', () => {
  const file = join(BENCH265, 'clean', 'tcp-handshake.html');
  const html = readFileSync(file, 'utf8').replace(
    '<h2>Mini-quiz</h2>',
    `<pre><code class="language-sql">SELECT id, saldo, estado, fecha_actualizacion FROM cuentas WHERE id = 20 AND estado = 'activa' AND tipo_cuenta = 'corriente' AND moneda = 'EUR' AND saldo > 0;</code></pre>\n<pre><code class="language-sql">SELECT cuenta, saldo, estado, titular, moneda FROM cuentas WHERE id = 20 AND estado = 'activa' AND tipo_cuenta = 'corriente' AND saldo >= 0;</code></pre>\n<h2>Mini-quiz</h2>`,
  );
  const page = join(dir, 'pagina-con-pre-code.html');
  writeFileSync(page, html);
  const rows = rowsOf(page);
  for (const rule of ['codigo-pagina', 'frases', 'parrafos', 'tamaño', 'frases-largas', 'termino-sin-explicar', 'sin-negritas', 'sin-escena-antes', 'sin-contraste', 'cuentas-sin-pasos', 'glosario-en-bloque']) {
    assert.equal(rows[rule]?.ok, true, `${rule}: ${rows[rule]?.detail}`);
  }

  const inlineHtml = '<p>El término <code>saldo</code> sigue en esta frase.</p>';
  const inline = leerNota(notaDeHtml(inlineHtml), true, inlineHtml);
  assert.deepEqual(inline.frases, ['El término `saldo` sigue en esta frase.']);
});

test('leerNota conserva intactos los fences Markdown de una nota', () => {
  const source = 'Una frase.\n\n```sql\nSELECT saldo FROM cuentas;\n```\n';
  const note = leerNota(source, false);
  assert.equal(note.src, source);
  assert.doesNotMatch(note.sinCodigo, /SELECT saldo/);
});

// El árbol de frecuencias (#261) es una figura, como la escena y las demás piezas: una parte
// con una escena y un árbol tiene dos figuras, y el tope de una parte es una.
const ARBOL = `<lk-tree>
<script type="application/json">
{"title":"Mil personas","nodes":[{"id":"a","lines":["personas"]},{"id":"b","lines":["sanos"]}],"links":[{"from":"a","to":"b","count":990,"rate":"99 %"}]}
</script>
</lk-tree>
`;

test('a frequency tree is the part\'s figure: with a scene beside it the part has two', () => {
  const file = join(dir, 'arbol-y-escena.md');
  writeFileSync(file, CUMPLE.replace('<lk-quiz>', `${ARBOL}\n<lk-quiz>`));
  const r = run(file);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA escena\s+2 escena\(s\)/);
});

// El personaje contradice su etiqueta (#261): un servidor, un documento o una base que es una persona o
// un resultado de la prueba, o una persona que es un servidor. Un léxico corto, medido en la etiqueta.
const HISTORIA_CON_PERSONAJE = (kind, tag) => `<lk-story>\n<script type="application/json">\n{"kind":"derivation","title":"Un grupo","viewBox":"0 0 360 300","steps":[\n {"title":"Uno","facts":[["g","el grupo"]],"narrator":"El grupo aparece.","stage":{"scene":{"actors":[{"id":"g","kind":"${kind}","x":110,"y":150,"size":56,"tone":"blue","tag":"${tag}"}]}}},\n {"title":"Dos","narrator":"El grupo cambia.","stage":{"scene":{"actors":[{"id":"g","kind":"${kind}","x":110,"y":150,"size":56,"tone":"blue","tag":"${tag}","state":"faded"}]}}}\n]}\n</script>\n</lk-story>`;

test('a server drawn for a group of people is a finding: the character contradicts its tag', () => {
  const file = join(dir, 'personaje-servidor.md');
  writeFileSync(file, CUMPLE_SIN_HISTORIA + HISTORIA_CON_PERSONAJE('server', '9 enfermos'));
  const r = run(file);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FALLA personaje-sin-sentido/);
  assert.match(r.stdout, /«server»/);
});

test('a document drawn for a test result is a finding', () => {
  const file = join(dir, 'personaje-documento.md');
  writeFileSync(file, CUMPLE_SIN_HISTORIA + HISTORIA_CON_PERSONAJE('file', '108 positivos'));
  const r = run(file);
  assert.match(r.stdout, /FALLA personaje-sin-sentido/);
});

// `doc` es el nombre del documento en el kit: el mismo dibujo que `file`, y la misma falta.
test('a doc drawn for a test result is a finding: the kit draws doc as file', () => {
  const file = join(dir, 'personaje-doc.md');
  writeFileSync(file, CUMPLE_SIN_HISTORIA + HISTORIA_CON_PERSONAJE('doc', '108 positivos'));
  const r = run(file);
  assert.match(r.stdout, /FALLA personaje-sin-sentido/);
});

test('a person drawn for a server is a finding', () => {
  const file = join(dir, 'personaje-persona-servidor.md');
  writeFileSync(file, CUMPLE_SIN_HISTORIA + HISTORIA_CON_PERSONAJE('user', 'Servidor'));
  const r = run(file);
  assert.match(r.stdout, /FALLA personaje-sin-sentido/);
});

test('a person for a group of people, and a server for a server, are not findings', () => {
  const persona = join(dir, 'personaje-persona.md');
  writeFileSync(persona, CUMPLE_SIN_HISTORIA + HISTORIA_CON_PERSONAJE('user', '9 enfermos'));
  assert.match(run(persona).stdout, /ok\s+personaje-sin-sentido/);
  const servidor = join(dir, 'personaje-servidor-ok.md');
  writeFileSync(servidor, CUMPLE_SIN_HISTORIA + HISTORIA_CON_PERSONAJE('server', 'Servidor'));
  assert.match(run(servidor).stdout, /ok\s+personaje-sin-sentido/);
});

// El árbol de frecuencias también tiene personajes: un grupo de personas dibujado como servidor es el
// mismo hallazgo.
test('a frequency tree with a server for its group of people is a finding', () => {
  const file = join(dir, 'arbol-servidor.md');
  const arbol = `<lk-tree>\n<script type="application/json">\n{"nodes":[{"id":"a","lines":["personas"],"kind":"user"},{"id":"b","lines":["enfermos"],"kind":"server"},{"id":"c","lines":["sanos"],"kind":"user"}],"links":[{"from":"a","to":"b","count":10,"rate":"1 %"},{"from":"a","to":"c","count":990,"rate":"99 %"}]}\n</script>\n</lk-tree>`;
  writeFileSync(file, CUMPLE_SIN_HISTORIA + arbol);
  const r = run(file);
  assert.match(r.stdout, /FALLA personaje-sin-sentido/);
});

// La skill y los visuales nombran el árbol de frecuencias para los conteos: el modelo que lee
// la skill tiene que saber qué pieza es la de los conteos, y qué regla mide los personajes.
test('la skill y los visuales nombran el árbol de frecuencias y la regla del personaje', () => {
  const repo = join(TOOLS, '..');
  const skill = readFileSync(join(repo, 'skills', 'explicacion-interactiva', 'SKILL.md'), 'utf8');
  const visuales = readFileSync(join(repo, 'skills', 'explicacion-interactiva', 'references', 'visuales.md'), 'utf8');
  assert.match(skill, /<lk-tree>/, 'SKILL.md no nombra <lk-tree>');
  assert.match(visuales, /<lk-tree>/, 'visuales.md no nombra <lk-tree>');
  assert.match(visuales, /personaje-sin-sentido/, 'visuales.md no nombra la regla del personaje');
});

// Las reglas de autoría del estándar (#305). Un recorrido o una historia de tres pasos o más cierra con su
// `summary` (`falta-resumen`); una fórmula o una derivación trae sus `facts` en algún paso, como leyenda
// (`falta-leyenda`); un recorrido o una historia de tres pasos gráficos tiene un `ring` de texto en algún paso
// (`falta-foco`). Son de autoría: se miden al escribir una parte, y una parte que ya se sirvió sigue servida
// (`serves` en el JSON solo cuenta las demás reglas). Las historias de piezas (tarjetas, memoria, tablas,
// conjuntos) no tienen pasos gráficos, así que no piden anillo.
describe('las reglas de autoría del estándar (#305)', () => {
  const CUES = ['falta-resumen', 'falta-leyenda', 'falta-foco'];
  const SKILL = join(TOOLS, '..', 'skills', 'explicacion-interactiva');
  const cueDir = mkdtempSync(join(tmpdir(), 'explain-cues-'));
  let seq = 0;
  const SCENE = { boxes: [{ id: 'a', x: 60, y: 120, w: 200, h: 110, label: 'Cuenta 10' }] };
  const RESUMEN = { title: 'Lo que queda', metrics: [['Pasos', '3']] };
  const note = (block) => {
    const file = join(cueDir, `parte-${++seq}.md`);
    writeFileSync(file, `# Una parte\n\nLa cuenta se explica paso a paso.\n\n${block}\n`);
    return file;
  };
  const report = (file) => JSON.parse(spawnSync(process.execPath, [join(TOOLS, 'explain-check.mjs'), file, '--json'], { encoding: 'utf8' }).stdout);
  const fila = (rep, rule) => {
    const row = rep.rows.find((r) => r.rule === rule);
    assert.ok(row, `no hay fila ${rule}`);
    return row;
  };
  const walkthrough = (spec) => `<lk-walkthrough>\n<script type="application/json">\n${JSON.stringify(spec)}\n</script>\n</lk-walkthrough>`;
  const story = (spec) => `<lk-story>\n<script type="application/json">\n${JSON.stringify(spec)}\n</script>\n</lk-story>`;
  const walkSteps = (n, extra = () => ({})) => Array.from({ length: n }, (_, i) => ({ title: `Paso ${i + 1}`, narrator: `Paso ${i + 1}.`, scene: SCENE, ...extra(i) }));
  const storySteps = (n, extra = () => ({})) => Array.from({ length: n }, (_, i) => ({ title: `Paso ${i + 1}`, narrator: `Paso ${i + 1}.`, stage: { scene: SCENE }, ...extra(i) }));
  const formula = (over = {}) => ({ kind: 'formula', title: 'La cuenta', viewBox: '0 0 360 250', summary: RESUMEN, steps: storySteps(3), ...over });
  const pieces = (n) => Array.from({ length: n }, (_, i) => ({ title: `Paso ${i + 1}`, narrator: `Paso ${i + 1}.`, stage: { cards: { cards: [{ verdict: 'ok', label: 'ok' }, { verdict: 'no', label: 'no' }] } } }));
  const cueFiles = (dir) => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? cueFiles(path) : /\.(md|html?)$/.test(name) ? [path] : [];
  });

  test('un recorrido de tres pasos sin resumen es falta-resumen, en el paso a paso y en la historia', () => {
    const walk = report(note(walkthrough({ viewBox: '0 0 900 320', steps: walkSteps(3) })));
    assert.equal(fila(walk, 'falta-resumen').ok, false, 'el paso a paso de tres pasos sin resumen pasa');
    assert.match(fila(walk, 'falta-resumen').detail, /resumen/);
    const hist = report(note(story({ kind: 'derivation', title: 'Una cuenta', viewBox: '0 0 360 250', steps: storySteps(3) })));
    assert.equal(fila(hist, 'falta-resumen').ok, false, 'la historia de tres pasos sin resumen pasa');
  });

  test('con su resumen el recorrido de tres pasos pasa falta-resumen', () => {
    const walk = report(note(walkthrough({ viewBox: '0 0 900 320', summary: RESUMEN, steps: walkSteps(3) })));
    assert.equal(fila(walk, 'falta-resumen').ok, true, fila(walk, 'falta-resumen').detail);
    const hist = report(note(story({ kind: 'derivation', title: 'Una cuenta', summary: RESUMEN, viewBox: '0 0 360 250', steps: storySteps(3) })));
    assert.equal(fila(hist, 'falta-resumen').ok, true, fila(hist, 'falta-resumen').detail);
  });

  test('un recorrido de dos pasos no necesita resumen', () => {
    const walk = report(note(walkthrough({ viewBox: '0 0 900 320', steps: walkSteps(2) })));
    assert.equal(fila(walk, 'falta-resumen').ok, true, fila(walk, 'falta-resumen').detail);
  });

  test('un resumen que no es un objeto no cuenta como resumen', () => {
    const walk = report(note(walkthrough({ viewBox: '0 0 900 320', summary: ['Lo que queda'], steps: walkSteps(3) })));
    assert.equal(fila(walk, 'falta-resumen').ok, false);
  });

  test('una fórmula sin ningún paso con facts es falta-leyenda, y con facts en un paso pasa', () => {
    const sin = report(note(story(formula())));
    assert.equal(fila(sin, 'falta-leyenda').ok, false, 'la fórmula sin leyenda pasa');
    assert.match(fila(sin, 'falta-leyenda').detail, /facts/);
    const con = report(note(story(formula({ steps: storySteps(3, (i) => (i === 1 ? { facts: [['x', 'el punto'], ['f', 'la densidad']] } : {})) }))));
    assert.equal(fila(con, 'falta-leyenda').ok, true, fila(con, 'falta-leyenda').detail);
  });

  test('una derivación sin facts también es falta-leyenda, y un facts vacío no cuenta', () => {
    const deriv = report(note(story(formula({ kind: 'derivation' }))));
    assert.equal(fila(deriv, 'falta-leyenda').ok, false, 'la derivación sin leyenda pasa');
    const vacio = report(note(story(formula({ steps: storySteps(3, () => ({ facts: [] })) }))));
    assert.equal(fila(vacio, 'falta-leyenda').ok, false, 'un facts vacío cuenta como leyenda');
  });

  test('una historia sin kind de fórmula ni derivación no pide leyenda', () => {
    const plain = report(note(story(formula({ kind: undefined }))));
    assert.equal(fila(plain, 'falta-leyenda').ok, true, fila(plain, 'falta-leyenda').detail);
  });

  test('un recorrido de tres pasos gráficos sin ring es falta-foco, en el recorrido y en la historia', () => {
    const walk = report(note(walkthrough({ viewBox: '0 0 900 320', summary: RESUMEN, steps: walkSteps(3) })));
    assert.equal(fila(walk, 'falta-foco').ok, false, 'el recorrido gráfico sin ring pasa');
    const hist = report(note(story(formula({ steps: storySteps(3) }))));
    assert.equal(fila(hist, 'falta-foco').ok, false, 'la historia gráfica sin ring pasa');
  });

  test('un ring de texto en un paso cumple falta-foco', () => {
    const hist = report(note(story(formula({ steps: storySteps(3, (i) => (i === 1 ? { ring: 'a' } : {})) }))));
    assert.equal(fila(hist, 'falta-foco').ok, true, fila(hist, 'falta-foco').detail);
    const walk = report(note(walkthrough({ viewBox: '0 0 900 320', summary: RESUMEN, steps: walkSteps(3, (i) => (i === 2 ? { ring: 'a' } : {})) })));
    assert.equal(fila(walk, 'falta-foco').ok, true, fila(walk, 'falta-foco').detail);
  });

  test('un focus no es un anillo: ni un texto ni una lista de símbolos cumplen falta-foco', () => {
    const texto = report(note(walkthrough({ viewBox: '0 0 900 320', summary: RESUMEN, steps: walkSteps(3, (i) => (i === 1 ? { focus: 'a' } : {})) })));
    assert.equal(fila(texto, 'falta-foco').ok, false, 'un focus de texto cumple falta-foco');
    const lista = report(note(story(formula({ steps: storySteps(3, (i) => (i === 1 ? { focus: ['a'] } : {})) }))));
    assert.equal(fila(lista, 'falta-foco').ok, false, 'una lista de símbolos cumple falta-foco');
  });

  test('una historia de piezas (tarjetas, memoria, tablas, conjuntos) no pide anillo', () => {
    const cartas = report(note(story({ kind: 'derivation', title: 'Veredictos', summary: RESUMEN, viewBox: '0 0 360 250', steps: pieces(3) })));
    assert.equal(fila(cartas, 'falta-foco').ok, true, fila(cartas, 'falta-foco').detail);
  });

  test('un recorrido de dos pasos gráficos no pide anillo', () => {
    const hist = report(note(story(formula({ steps: storySteps(2) }))));
    assert.equal(fila(hist, 'falta-foco').ok, true, fila(hist, 'falta-foco').detail);
  });

  test('las filas de autoría se marcan como tales, y las demás no', () => {
    const rep = report(note(story(formula({ steps: storySteps(3) }))));
    assert.equal(fila(rep, 'falta-leyenda').authoringOnly, true, 'falta-leyenda no se marca como de autoría');
    assert.notEqual(fila(rep, 'ascii').authoringOnly, true, 'ascii es de servir, no de autoría');
  });

  test('una página que solo carece de reglas de autoría sirve: serves es true, aunque ok sea false', () => {
    // La página tal como la escribió #304, antes de las señales: la limpia de bench265 ya las trae.
    const rep = report(join(TOOLS, 'register', 'fixtures', 'bench305', 'tcp-handshake-sin-senales.html'));
    assert.equal(rep.ok, false, 'la página sin señales ya pasa las reglas de autoría: la prueba no demuestra nada');
    assert.equal(rep.serves, true, 'una regla de autoría impide servir la página');
  });

  test('una falla que no es de autoría no se sirve: serves es false aunque pasen las reglas de autoría', () => {
    const rep = report(note(walkthrough({ viewBox: '0 0 900 320', summary: RESUMEN, steps: walkSteps(3, (i) => (i === 1 ? { ring: 'a' } : {})) }) + '\n\nLa flecha ---> va a la derecha.'));
    assert.deepEqual(CUES.filter((rule) => !fila(rep, rule).ok), [], 'las reglas de autoría no pasan: la prueba no mide lo que dice');
    assert.equal(fila(rep, 'ascii').ok, false, 'la flecha de texto no es una falla');
    assert.equal(rep.serves, false, 'una falla de servir no se perdona');
  });

  test('un paso con facts y ring no es clave muerta, y una clave que el esquema no lee sí lo es', () => {
    const bien = report(note(story(formula({ steps: storySteps(3, (i) => (i === 1 ? { facts: [['x', 'el punto']], ring: 'a' } : {})) }))));
    assert.equal(fila(bien, 'clave-muerta').ok, true, fila(bien, 'clave-muerta').detail);
    const muerta = report(note(story(formula({ steps: storySteps(3, (i) => (i === 1 ? { leyenda: 'x' } : {})) }))));
    assert.equal(fila(muerta, 'clave-muerta').ok, false, 'una clave que el esquema no lee pasa');
  });

  test('los ejemplos del kit y del skill cumplen las tres reglas', () => {
    const fallan = [];
    for (const file of [...cueFiles(KIT_EXAMPLES), ...cueFiles(SKILL)]) {
      const rep = report(file);
      for (const rule of CUES) if (!fila(rep, rule).ok) fallan.push(`${relative(join(TOOLS, '..'), file)}: ${rule}`);
    }
    assert.deepEqual(fallan, []);
  });
});

// La puerta no sirve si la skill no manda correrla (#450): el tutor escribió una figura que era la
// prosa en cajas, la mostró y nadie la midió, porque la skill no nombraba ni el comando ni el
// hallazgo. La guarda falla si la skill deja de nombrar `explain-check`, cuándo se corre y
// `prosa-en-cajas`, y si los visuales dejan de decir qué pide el aviso: dibujar el ejemplo.
test('la skill manda correr explain-check antes de entregar y nombra prosa-en-cajas', () => {
  const repo = join(TOOLS, '..');
  const skill = readFileSync(join(repo, 'skills', 'explicacion-interactiva', 'SKILL.md'), 'utf8');
  const visuales = readFileSync(join(repo, 'skills', 'explicacion-interactiva', 'references', 'visuales.md'), 'utf8');
  assert.match(skill, /node <repo>\/tools\/explain-check\.mjs/, 'SKILL.md no nombra el comando de la puerta');
  assert.match(skill, /prosa-en-cajas/, 'SKILL.md no nombra el hallazgo que bloquea la entrega');
  assert.match(skill, /después de escribir[^\n]*antes de entregar|antes de entregar[^\n]*después de escribir/i,
    'SKILL.md no dice cuándo se corre la puerta');
  assert.match(visuales, /prosa-en-cajas/, 'visuales.md no nombra la regla `prosa-en-cajas`');
  assert.match(visuales, /rejilla/, 'visuales.md no dice qué dibujo pide el aviso (rejilla, hoja, actor, icono, curva, nodo)');
});
