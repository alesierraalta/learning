// Sonda del presupuesto de prosa (#502). El oráculo es `estandar-explicacion.md` §0: la prosa de
// una parte son **450 palabras como máximo**, «medido, no estimado», y el tope se cuenta «sin
// código, tablas ni bloques visuales»; `explain-check` da la medida exacta y `part-lint` la
// cuenta rápida del mismo número. SKILL.md «Tamaño de parte (duro, se mide)» manda dividir la
// parte si pasa el tope. La sonda mide los dos extremos (450 y 451) y las dos clases de figura.
//
// Las notas de la sonda viven en el directorio temporal del sistema: nunca en el repo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const TOOLS = dirname(fileURLToPath(import.meta.url));
const PART_LINT = join(TOOLS, 'part-lint.mjs');
const PART_CHECK = join(TOOLS, 'part-check.mjs');
const EXPLAIN = join(TOOLS, 'explain-check.mjs');
const TMP = mkdtempSync(join(tmpdir(), 'tsp-budget-'));

const note = (name, lines) => {
  const file = join(TMP, name);
  writeFileSync(file, `${lines.join('\n')}\n`);
  return file;
};

const run = (script, args) => spawnSync(process.execPath, [script, ...args], {
  encoding: 'utf8', timeout: 20_000,
});

/** La cuenta de prosa que imprime part-lint, con su veredicto y su código de salida. */
const lint = (file) => {
  const result = run(PART_LINT, [file]);
  const count = Number(/(\d+) palabras/.exec(result.stdout)?.[1] ?? -1);
  return { result, count, status: result.status, line: result.stdout.trim() };
};

/** La medida exacta del motor, la que manda según §0. */
const engineCount = (file) => {
  const result = run(EXPLAIN, [file, '--json']);
  const row = JSON.parse(result.stdout).rows.find((entry) => entry.rule === 'tamaño');
  return { result, count: Number(/(\d+) palabra/.exec(row?.detail ?? '')?.[1] ?? -1), row };
};

const words = (n) => Array.from({ length: n }, (_, i) => `p${i + 1}`).join(' ');
const part = (n) => note(`parte-${n}.md`, ['# Parte 1', '', words(n), '']);

// La misma prosa, sola y con las tres clases de figura que §0 deja fuera de la cuenta.
const PROSA = words(30);
const BARE = note('sola.md', ['# Parte 1', '', PROSA, '']);
const STAGE_SPEC = JSON.stringify({
  title: 'El robot sube la cuesta',
  viewBox: '0 0 360 300',
  steps: Array.from({ length: 4 }, (_, i) => ({
    title: `Paso ${i + 1} de la subida`,
    narrator: `El robot sube el escalon numero ${i + 1} y deja libre el de abajo.`,
    scene: { actors: [{ id: 'r', x: 110, y: 210 - i * 30, w: 140, h: 56, label: 'robot', tone: 'slate' }] },
  })),
});
const WITH_FIGURES = note('con-figuras.md', [
  '# Parte 1', '', PROSA, '',
  '```mermaid', 'flowchart LR', '  A[Salida] --> B[Llegada]', '```', '',
  '| paso | qué cambia |', '| --- | --- |', '| 1 | el robot sube |', '',
  '<lk-stage>', '<script type="application/json">', STAGE_SPEC, '</script>', '</lk-stage>', '',
]);

// Una sola corrida por nota: la sonda mide y las pruebas leen lo medido.
const at449 = lint(part(449));
const at450 = lint(part(450));
const at451 = lint(part(451));
const bare = lint(BARE);
const conFiguras = lint(WITH_FIGURES);
const engine = engineCount(WITH_FIGURES);
const check450 = run(PART_CHECK, [join(TMP, 'parte-450.md'), '--json']);
const check451 = run(PART_CHECK, [join(TMP, 'parte-451.md'), '--json']);
const lintGroup = (result) => JSON.parse(result.stdout).groups.find((group) => group.gate === 'part-lint')?.findings ?? [];

test('el tope de 450 palabras se cobra en 451 y no en 450', () => {
  assert.deepEqual(
    [at449.count, at450.count, at451.count],
    [449, 450, 451],
    `part-lint tiene que contar las tres notas distintas: ${at449.line} / ${at450.line} / ${at451.line}`,
  );
  assert.equal(at449.status, 0, '449 palabras caben');
  assert.equal(at450.status, 0, '450 palabras caben: el tope es «450 como máximo»');
  assert.match(at450.line, /^ok\b/, `a 450 el veredicto es «ok»: ${at450.line}`);
  assert.equal(at451.status, 1, '451 palabras no caben');
  assert.match(at451.line, /^PASA\b/, `a 451 el veredicto nombra el exceso: ${at451.line}`);
});

test('la puerta única reporta el mismo tope, y su contador se mueve', () => {
  const at450Findings = lintGroup(check450);
  const at451Findings = lintGroup(check451);
  assert.deepEqual(at450Findings, [], `a 450 palabras la puerta no puede inventar un hallazgo de tamaño: ${JSON.stringify(at450Findings)}`);
  assert.equal(at451Findings.length, 1, `a 451 palabras la puerta tiene que dar un hallazgo de tamaño: ${at451Findings.length}`);
  assert.equal(at451Findings[0].rule, 'tamaño', 'el hallazgo del presupuesto lleva su id de regla');
  assert.match(at451Findings[0].message, /451 palabras de prosa \(tope 450\)/, `el hallazgo nombra el número medido y el tope: ${at451Findings[0].message}`);
});

test('una figura no gasta el presupuesto de prosa', () => {
  // §0: la prosa se cuenta «sin código, tablas ni bloques visuales», y la corrección del propio
  // part-lint lo repite: «la prosa cabe en 450 palabras, sin contar código, tablas ni figuras».
  assert.equal(bare.count, 30, `la nota sin figuras tiene 30 palabras de prosa: ${bare.line}`);
  assert.equal(
    conFiguras.count,
    bare.count,
    `la misma prosa cuenta ${conFiguras.count} con figuras y ${bare.count} sin ellas: el JSON de la figura se está leyendo como prosa`,
  );
});

test('la cuenta rápida y la medida del motor son el mismo número', () => {
  // §0: «La medida exacta es la del motor»; part-lint es su estimación rápida, no otro número.
  assert.equal(engine.count, 30, `el motor tiene que medir 30 palabras de prosa: ${engine.row?.detail}`);
  assert.equal(
    conFiguras.count,
    engine.count,
    `part-lint cuenta ${conFiguras.count} y el motor ${engine.count} sobre la misma nota: un doble presupuesto`,
  );
});
