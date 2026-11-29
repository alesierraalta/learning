// Study-view bridge tests: a real HTTP server on 127.0.0.1 against a temporary
// Learnings root, driven through the public learning_view tool and HTTP routes.
import { after, afterEach, test } from "node:test";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, existsSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request, createServer as httpServer } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { backupPartForRegeneration, countVisuals, obsidianToMarkdown, regenerationTrash, registerBridge, listTopics, quizFingerprint } from "./bridge.ts";
import { restoreRegeneration } from "../../studio/server.ts";
import { stored } from "../../studio/testdata/stored.mjs";
import { exerciseFile, listExercises, readSubmissions, saveSubmission } from "./codevault.ts";
import { loadRunners } from "./coderun.ts";
import { measurePiece } from "./kit/piece-measure.mjs";
import { createTopicLocks } from "../../studio/tasks.ts";

const TOPIC = "sql-demo";
// A page that passes the reader's gates and carries the note's figures: the bench's clean TCP page (#265).
const QUALIFYING_PAGE = readFileSync(join(import.meta.dirname, "..", "..", "tools", "register", "fixtures", "bench265", "clean", "tcp-handshake.html"), "utf8");

let playwright;
for (const id of [process.env.PLAYWRIGHT_MODULE, 'playwright', '/home/alesierraalta/.npm-global/lib/node_modules/playwright/index.mjs'].filter(Boolean)) {
  try { playwright = await import(id); break; } catch {}
}

test('mobile reader control does not cover walkthrough content', { skip: !playwright && 'playwright not installed' }, async t => {
  const { root, view } = await setup();
  mkdirSync(join(root, 'rapidos'), { recursive: true });
  const scene = JSON.stringify({ title: 'LSTM', viewBox: '0 0 320 200', steps: [{ title: 'Preparar el primer paso', text: 'Antes de leer la palabra, la memoria y la salida anterior son cero.', scene: { boxes: [{ x: 20, y: 20, w: 280, h: 70, label: 'Memoria' }] } }] });
  writeFileSync(join(root, 'rapidos', 'lstm.md'), `# LSTM\n\n${'Texto de la explicación.\n\n'.repeat(30)}<lk-walkthrough class="lk-wt-compact"><script type="application/json">${scene}</script></lk-walkthrough>\n\n${'Más texto.\n\n'.repeat(30)}`);
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const url = base(await view({})) + 'rapidos/lstm';
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
  await page.goto(url);
  // Wide mode only applies from 1080 px: on a phone the toggle would do nothing.
  assert.equal(await page.locator('.reading-toggle').isVisible(), false, 'wide mode is offered on a phone');
  await page.setViewportSize({ width: 1000, height: 900 });
  assert.equal(await page.locator('.reading-toggle').isVisible(), false, 'wide mode is offered below 1080 px');
  await page.setViewportSize({ width: 390, height: 844 });
  const caption = page.locator('lk-walkthrough .lk-wt-caption').first();
  await caption.waitFor();
  await caption.evaluate(node => window.scrollBy(0, node.getBoundingClientRect().bottom - (window.innerHeight - 20)));
  const overlaps = await caption.evaluate(node => {
    const a = node.getBoundingClientRect(), b = document.querySelector('.reading-toggle').getBoundingClientRect();
    return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  });
  assert.equal(overlaps, false, 'reading toggle overlaps the walkthrough caption');
  await page.setViewportSize({ width: 1200, height: 900 });
  const toggle = page.locator('.reading-toggle');
  assert.equal(await toggle.evaluate(node => getComputedStyle(node).position), 'fixed');
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  await page.reload();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => document.body.classList.contains('wide')), true);
});

// #344 follow-up: the floating «En esta parte» index lives in the reader's right gutter.
// It must never sit on an editor, a figure or a control, at desktop widths or in fullscreen.
test('the floating index clears editors, figures and buttons at 1200 and 1500 (#344 follow-up)', { skip: !playwright && 'playwright not installed' }, async t => {
  const { topic, view } = await setup();
  codeExercise(topic, 'plsql');
  const spec = JSON.stringify({ viewBox: '0 0 320 200', title: 'Bucle', steps: [{ title: 'Paso', text: 'Una transición', scene: { boxes: [{ x: 20, y: 20, w: 280, h: 70, label: 'Memoria' }] } }] });
  writeFileSync(join(topic, 'explicaciones', 'Parte 1 - Claves.md'), [
    '# Parte 1 — Claves', '', '## Memoria', '',
    `<lk-scene><script type="application/json">${JSON.stringify({ viewBox: '0 0 320 200', title: 'Memoria', scene: { boxes: [{ x: 20, y: 20, w: 280, h: 70, label: 'Memoria' }] } })}</script></lk-scene>`,
    `<lk-walkthrough><script type="application/json">${spec}</script></lk-walkthrough>`, '',
    '## Práctica', '', 'Escribe el bloque.', '',
  ].join('\n'));
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1200, height: 900 } });
  const clear = async (where) => {
    await page.locator('.lk-toc').waitFor();
    const hits = await page.evaluate(() => {
      const panel = document.querySelector('.lk-toc');
      const a = panel.getBoundingClientRect();
      return [...document.querySelectorAll('textarea, figure, lk-scene, lk-story, button, .code-notice')].flatMap((node) => {
        const b = node.getBoundingClientRect();
        return b.width && b.height && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
          ? [{ tag: node.tagName, cls: String(node.className).slice(0, 40), text: (node.textContent || '').trim().slice(0, 30) }]
          : [];
      });
    });
    assert.deepEqual(hits, [], `${where}: ${JSON.stringify(hits)}`);
  };
  for (const width of [1200, 1500]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [where, part] of [['parte', 'p1'], ['código', 'codigo/bloque']]) {
      await page.goto((await view({ topic: TOPIC, part })).structuredContent.url);
      await page.locator('textarea').first().waitFor();
      await clear(`${where} @ ${width}`);
    }
  }
  await page.goto((await view({ topic: TOPIC, part: 'p1' })).structuredContent.url);
  await page.locator('.lk-wt-full').first().click();
  await page.waitForFunction(() => Boolean(document.fullscreenElement));
  assert.equal(await page.locator('.lk-toc').isVisible(), false, 'the index does not float over a fullscreen figure');
  await page.evaluate(() => document.exitFullscreen());
  await page.waitForFunction(() => !document.fullscreenElement);
  assert.equal(await page.locator('.lk-toc').isVisible(), true, 'the index comes back with the page');
});

test('a scene written in a note reaches the reader drawn', { skip: !playwright && 'playwright not installed' }, async t => {
  const { root, view } = await setup();
  mkdirSync(join(root, 'rapidos'), { recursive: true });
  const spec = JSON.stringify({ viewBox: '0 0 760 230', title: 'Un paso del bucle', caption: 'La acción viaja hacia el entorno.', scene: { boxes: [{ x: 8, y: 64, w: 196, h: 110, label: 'AGENTE', tone: 'blue' }, { x: 556, y: 64, w: 196, h: 110, label: 'ENTORNO', tone: 'green' }], arrows: [{ x1: 208, y1: 100, x2: 552, y2: 100, label: 'acción', tone: 'blue' }] } });
  writeFileSync(join(root, 'rapidos', 'escena.md'), `# Escena\n\n<lk-scene>\n<script type="application/json">${spec}</script>\n</lk-scene>\n`);
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1200, height: 900 } });
  await page.goto(base(await view({})) + 'rapidos/escena');
  await page.locator('lk-scene svg').waitFor({ timeout: 5000 });
  const labels = await page.locator('lk-scene svg text').allTextContents();
  assert.ok(labels.includes('AGENTE') && labels.includes('ENTORNO'), JSON.stringify(labels));
  assert.equal(await page.locator('lk-scene figcaption').textContent(), 'La acción viaja hacia el entorno.');
});

test('compact LSTM walkthrough fits mobile without changing default decks', { skip: !playwright && 'playwright not installed' }, async t => {
  const { root, view } = await setup();
  mkdirSync(join(root, 'rapidos'), { recursive: true });
  const scene = JSON.stringify({ title: 'Prueba', viewBox: '0 0 320 200', steps: [{ title: 'Paso', text: 'Una transición', scene: { boxes: [{ x: 20, y: 20, w: 280, h: 70, label: 'Memoria' }] } }] });
  const deck = attr => `<lk-walkthrough ${attr}><script type="application/json">${scene}</script></lk-walkthrough>`;
  writeFileSync(join(root, 'rapidos', 'compact.md'), `# Prueba\n\n${deck('class="lk-wt-compact"')}\n\n${deck('')}`);
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
  await page.goto(base(await view({})) + 'rapidos/compact');
  const decks = page.locator('lk-walkthrough');
  await decks.first().locator('svg').waitFor();
  const widths = await decks.evaluateAll(nodes => nodes.map(node => ({ stage: node.querySelector('.lk-wt-stage').clientWidth, svg: node.querySelector('svg').getBoundingClientRect().width, hint: getComputedStyle(node.querySelector('.lk-wt-hint')).display })));
  assert.ok(widths[0].svg <= widths[0].stage + 1, JSON.stringify(widths));
  assert.equal(widths[0].hint, 'none');
  assert.ok(widths[1].svg >= 680);
  assert.notEqual(widths[1].hint, 'none');
  // Full screen is where the letters are meant to grow: the compact cap stays on the page only.
  await decks.first().getByRole('button', { name: 'Pantalla completa' }).click();
  await page.waitForFunction(() => document.fullscreenElement?.classList.contains('lk-wt-compact'));
  assert.equal(await decks.first().locator('.lk-wt-stage').evaluate(node => getComputedStyle(node).maxWidth), 'none');
});

test('an arrow carries its words beside it, never on the line', { skip: !playwright && 'playwright not installed' }, async t => {
  const { root, view } = await setup();
  mkdirSync(join(root, 'rapidos'), { recursive: true });
  const scene = JSON.stringify({ title: 'Flecha', viewBox: '0 0 320 260', steps: [{ title: 'Sube', text: 'Una transición', scene: { boxes: [{ x: 20, y: 20, w: 280, h: 62, label: 'Antes' }, { x: 20, y: 158, w: 280, h: 62, label: 'Después' }], arrows: [{ x1: 160, y1: 82, x2: 160, y2: 158, label: 'se guarda', labelSize: 21 }] } }] });
  writeFileSync(join(root, 'rapidos', 'flecha.md'), `# Flecha\n\n<lk-walkthrough class="lk-wt-compact"><script type="application/json">${scene}</script></lk-walkthrough>\n`);
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
  await page.goto(base(await view({})) + 'rapidos/flecha');
  const deck = page.locator('lk-walkthrough').first();
  await deck.locator('svg').waitFor();
  // The caption must not sit on the ink: the reader has to see which way the arrow points.
  const clear = await deck.evaluate(node => {
    const stage = node.querySelector('.lk-wt-stage');
    const caption = [...stage.querySelectorAll('text')].find(t => t.textContent.trim() === 'se guarda');
    const arrows = [...stage.querySelectorAll('path[marker-end]')];
    const c = caption.getBoundingClientRect();
    let inside = 0;
    for (const arrow of stage.querySelectorAll('path')) {
      const m = arrow.getScreenCTM();
      const total = arrow.getTotalLength();
      for (let i = 1; i < 20; i++) {
        const p = arrow.getPointAtLength(total * i / 20);
        const x = m.a * p.x + m.c * p.y + m.e, y = m.b * p.x + m.d * p.y + m.f;
        if (x > c.x + 3 && x < c.x + c.width - 3 && y > c.y + 3 && y < c.y + c.height - 3) inside++;
      }
    }
    return { inside, head: arrows.length, drawn: stage.querySelectorAll('path').length, caption: { x: Math.round(c.x), y: Math.round(c.y), w: Math.round(c.width) } };
  });
  // The arrow is cut where its words sit, so no ink ever crosses the caption.
  assert.equal(clear.inside, 0, `the caption sits on the arrow: ${JSON.stringify(clear)}`);
  assert.equal(clear.head, 1, `the arrow must keep one head: ${JSON.stringify(clear)}`);
  assert.ok(clear.drawn >= 2, `the shaft must be cut around the caption: ${JSON.stringify(clear)}`);
});

test('short arrow captions clear the marker and stay inside the stage', { skip: !playwright && 'playwright not installed' }, async t => {
  const { root, view } = await setup();
  mkdirSync(join(root, 'rapidos'), { recursive: true });
  const scene = JSON.stringify({ title: 'Memoria', viewBox: '0 0 320 320', steps: [{ title: 'Paso', text: 'Transición', scene: { boxes: [{ x: 20, y: 10, w: 280, h: 62, label: 'Antes' }, { x: 20, y: 180, w: 280, h: 62, label: 'Después' }], arrows: [{ x1: 160, y1: 72, x2: 160, y2: 180, label: 'una leyenda larga sobre la flecha', labelSize: 28 }] } }] });
  writeFileSync(join(root, 'rapidos', 'head-regression.md'), `# Prueba\n\n<lk-walkthrough class="lk-wt-compact"><script type="application/json">${scene}</script></lk-walkthrough>`);
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
  await page.goto(base(await view({})) + 'rapidos/head-regression');
  const deck = page.locator('lk-walkthrough').first();
  await deck.locator('svg').waitFor();
  const result = await deck.evaluate(node => {
    const stage = node.querySelector('.lk-wt-stage'), svg = stage.querySelector('svg');
    const arrow = stage.querySelector('path[marker-end]'), m = arrow.getScreenCTM();
    const length = arrow.getTotalLength(), end = arrow.getPointAtLength(length), prev = arrow.getPointAtLength(length - 0.01);
    const dx = end.x - prev.x, dy = end.y - prev.y, mag = Math.hypot(dx, dy), ux = dx / mag, uy = dy / mag;
    const marker = stage.querySelector(`marker[id="${arrow.getAttribute('marker-end').match(/#([^)]*)/)[1]}"]`);
    const vb = marker.viewBox.baseVal, stroke = parseFloat(getComputedStyle(arrow).strokeWidth);
    const vertices = [[0, 0], [12, 6], [0, 12]].map(([x, y]) => {
      const a = (x - marker.refX.baseVal.value) * marker.markerWidth.baseVal.value / vb.width * stroke;
      const b = (y - marker.refY.baseVal.value) * marker.markerHeight.baseVal.value / vb.height * stroke;
      const px = end.x + ux * a - uy * b, py = end.y + uy * a + ux * b;
      return { x: m.a * px + m.c * py + m.e, y: m.b * px + m.d * py + m.f };
    });
    const xs = vertices.map(p => p.x), ys = vertices.map(p => p.y);
    const head = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
    const overlaps = [...stage.querySelectorAll('text')].map(t => {
      const b = t.getBoundingClientRect();
      return { text: t.textContent, x: Math.min(b.right, head.right) - Math.max(b.left, head.left), y: Math.min(b.bottom, head.bottom) - Math.max(b.top, head.top) };
    }).filter(hit => hit.x > 2 && hit.y > 2);
    const caption = [...stage.querySelectorAll('text')].find(t => t.textContent === 'una leyenda larga sobre la flecha').getBoundingClientRect();
    const bounds = svg.getBoundingClientRect();
    return { overlaps, inside: caption.left >= bounds.left - 1 && caption.right <= bounds.right + 1 };
  });
  assert.deepEqual(result.overlaps, [], JSON.stringify(result));
  assert.ok(result.inside, JSON.stringify(result));
});

test('deck titles leave room for the full-screen button', { skip: !playwright && 'playwright not installed' }, async t => {
  const { root, view } = await setup();
  mkdirSync(join(root, 'rapidos'), { recursive: true });
  const scene = JSON.stringify({ title: 'Prueba', viewBox: '0 0 320 200', steps: [{ title: 'Paso', text: 'Una transición', scene: { boxes: [{ x: 20, y: 20, w: 280, h: 70, label: 'Memoria' }] } }] });
  const deck = title => `<lk-walkthrough class="lk-wt-compact"><script type="application/json">${scene.replace('Prueba', title)}</script></lk-walkthrough>`;
  writeFileSync(join(root, 'rapidos', 'longtitle.md'), `# Prueba\n\n${deck('El plural que hay que recordar')}\n\n${deck('LSTM')}\n`);
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
  await page.goto(base(await view({})) + 'rapidos/longtitle');
  const deckEl = page.locator('lk-walkthrough');
  await deckEl.first().locator('svg').waitFor();
  const measurements = await deckEl.evaluateAll(nodes => nodes.map(node => {
    const title = node.querySelector(':scope > .lk-title').getBoundingClientRect();
    const button = node.querySelector(':scope > .lk-wt-full').getBoundingClientRect();
    const style = getComputedStyle(node);
    const contentWidth = node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    return {
      overlaps: title.left < button.right && button.left < title.right && title.top < button.bottom && button.top < title.bottom,
      widthRatio: title.width / contentWidth,
    };
  }));
  for (const measured of measurements) {
    assert.equal(measured.overlaps, false, JSON.stringify(measured));
    assert.ok(measured.widthRatio >= 0.9, JSON.stringify(measured));
  }
});

test('a long word never leaves its walkthrough box', { skip: !playwright && 'playwright not installed' }, async t => {
  const { root, view } = await setup();
  mkdirSync(join(root, 'rapidos'), { recursive: true });
  const scene = JSON.stringify({
    title: 'Ajuste', viewBox: '0 0 320 200',
    steps: [{
      title: 'Paso', text: 'El texto se ajusta a la caja',
      scene: { boxes: [{ x: 20, y: 20, w: 280, h: 90, label: 'sin corrección, la primera palabra no aparece', sub: 'plural, ocho palabras antes del verbo' }] },
    }],
  });
  writeFileSync(join(root, 'rapidos', 'fit.md'), `# Ajuste\n\n<lk-walkthrough class="lk-wt-compact" title="Ajuste"><script type="application/json">${scene}</script></lk-walkthrough>\n`);
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
  await page.goto(base(await view({})) + 'rapidos/fit');
  const deck = page.locator('lk-walkthrough');
  await deck.locator('svg').waitFor();
  const measured = await deck.evaluate(node => {
    const stage = node.querySelector('.lk-wt-stage');
    const box = stage.querySelector('rect').getBBox();
    return [...stage.querySelectorAll('text')].map(text => {
      const b = text.getBBox();
      return { text: text.textContent.slice(0, 20), inside: b.x >= box.x - 1 && b.x + b.width <= box.x + box.width + 1, size: Number(text.getAttribute('font-size')), authored: 22 };
    });
  });
  assert.equal(measured.length, 2);
  for (const item of measured) assert.ok(item.inside, JSON.stringify(item));
  assert.ok(measured[0].size < measured[0].authored, JSON.stringify(measured));
});

test('the reader draws SVG fences while preserving inline figures and code samples', { skip: !playwright && 'playwright not installed' }, async t => {
  const { view, topic } = await setup();
  const diagram = '<svg viewBox="0 0 380 260" role="img" aria-label="Estado de celda"><defs><marker id="fl" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor"/></marker></defs><rect x="140" y="24" width="100" height="34" fill="none" stroke="currentColor"/><text x="190" y="46">c t-1 = 2,00</text><line x1="190" y1="58" x2="190" y2="82" stroke="currentColor" marker-end="url(#fl)"/></svg>';
  const inline = '<svg viewBox="0 0 100 50" role="img" aria-label="Figura inline"><text x="10" y="20">Inline</text></svg>';
  const unsafe = '<svg viewBox="0 0 100 50" onload="window.svgExecuted=true"><text onclick="window.svgExecuted=true">Seguro</text><foreignObject><div>outside</div></foreignObject><image href="https://evil.example/pixel"/></svg>';
  writeFileSync(join(topic, 'explicaciones', 'Parte 1 - Claves.md'), [
    '# Estado de celda', '', '```svg', diagram, '```', '', inline, '',
    '```text', diagram, '```', '', '```html', inline, '```', '',
    '```svg', unsafe, '```',
  ].join('\n'));
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const result = await view({ topic: TOPIC, part: 'p1' });
  const response = await page.goto(result.structuredContent.url);
  assert.equal(response.status(), 200);
  const figure = page.locator('svg[aria-label="Estado de celda"]');
  await figure.waitFor({ timeout: 10000 });
  assert.ok(await figure.evaluate(node => node.getBoundingClientRect().height > 0));
  assert.equal(await figure.locator('text').textContent(), 'c t-1 = 2,00');
  assert.equal(await figure.locator('marker').getAttribute('id'), 'fl');
  assert.equal(await figure.locator('line').getAttribute('marker-end'), 'url(#fl)');
  assert.equal(await page.locator('svg[aria-label="Figura inline"]').count(), 1);
  assert.equal(await page.locator('code.language-text').textContent(), diagram + '\n');
  assert.equal(await page.locator('code.language-html').textContent(), inline + '\n');
  assert.equal(await page.locator('code.language-svg').count(), 0);
  assert.equal(await page.locator('#app [onload], #app [onclick], #app foreignObject, #app image').count(), 0);
  assert.equal(await page.evaluate(() => window.svgExecuted), undefined);
  assert.deepEqual(errors, []);
});

// A phone reader of a part. KaTeX comes from the pinned CDN with SRI, like
// marked, so it cannot be stubbed.
async function phonePart(t, markdown) {
  const { view, topic } = await setup();
  writeFileSync(join(topic, 'explicaciones', 'Parte 1 - Claves.md'), markdown);
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 360, height: 760 } });
  await page.goto((await view({ topic: TOPIC, part: 'p1' })).structuredContent.url);
  return page;
}

test('display math scrolls inside its block and never scrolls a phone reader sideways', { skip: !playwright && 'playwright not installed' }, async t => {
  const page = await phonePart(t, '# Valor\n\nAntes\n\n$$V^{\\pi}(s) = \\sum_a \\pi(a|s) \\sum_{s\',r} p(s\',r|s,a)[r + \\gamma V^{\\pi}(s\')]$$\n\ndespués\n');
  const math = page.locator('.math-display');
  await math.locator('.katex').waitFor({ timeout: 15000 });
  const measured = await math.evaluate(node => ({
    page: document.documentElement.scrollWidth - window.innerWidth,
    scrolls: node.scrollWidth > node.clientWidth,
    right: Math.round(node.getBoundingClientRect().right),
    viewport: window.innerWidth,
  }));
  assert.equal(measured.page, 0, JSON.stringify(measured));
  assert.ok(measured.scrolls, `the formula is not wider than its block: ${JSON.stringify(measured)}`);
  assert.ok(measured.right <= measured.viewport, JSON.stringify(measured));
});

test('a wide table keeps whole words on a phone and scrolls inside itself', { skip: !playwright && 'playwright not installed' }, async t => {
  const page = await phonePart(t, [
    '# Capas', '',
    '| Capa | Protocolo | Puerto | Encabezado | Responsabilidad | Dispositivo |',
    '|---|---|---|---|---|---|',
    '| Aplicación | HTTPS | 443 | Cabecera | Semántica | Navegador |',
    '| Transporte | TCP | efímero | Segmento | Fiabilidad | Kernel |', '',
  ].join('\n'));
  const table = page.locator('#app table');
  await table.waitFor({ timeout: 10000 });
  const measured = await table.evaluate(node => ({
    page: document.documentElement.scrollWidth - window.innerWidth,
    scrolls: node.scrollWidth > node.clientWidth,
    broken: [...node.querySelectorAll('th, td')].filter(cell => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      return range.getClientRects().length > 1;
    }).map(cell => cell.textContent),
  }));
  assert.deepEqual(measured.broken, [], 'single-word cells must stay on one line');
  assert.ok(measured.scrolls, JSON.stringify(measured));
  assert.equal(measured.page, 0, JSON.stringify(measured));
});

test('a wide diagram keeps legible text on a phone and scrolls inside its box', { skip: !playwright && 'playwright not installed' }, async t => {
  const wide = label => `<svg viewBox="0 0 1200 400" role="img" aria-label="${label}"><rect width="1200" height="400" fill="none" stroke="currentColor"/><text x="20" y="60" font-size="28">Diagrama ancho</text></svg>`;
  const page = await phonePart(t, ['# Capas', '', '```svg', wide('Bloque'), '```', '', `Antes ${wide('En línea')} después`, ''].join('\n'));
  await page.locator('svg[aria-label="Bloque"]').waitFor({ timeout: 10000 });
  const measured = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth - window.innerWidth,
    diagrams: [...document.querySelectorAll('#app svg[aria-label]')].map(svg => {
      const box = svg.parentElement;
      return {
        label: svg.getAttribute('aria-label'),
        text: Math.round(svg.querySelector('text').getBoundingClientRect().height),
        scrolls: box.scrollWidth > box.clientWidth && getComputedStyle(box).overflowX === 'auto',
      };
    }),
  }));
  assert.equal(measured.diagrams.length, 2, JSON.stringify(measured));
  for (const diagram of measured.diagrams) {
    assert.ok(diagram.text >= 12, `diagram text is ${diagram.text}px: ${JSON.stringify(diagram)}`);
    assert.ok(diagram.scrolls, JSON.stringify(diagram));
  }
  assert.equal(measured.page, 0, JSON.stringify(measured));
});

// TSP pins for the diagram box: a small icon inside a sentence stays in the
// sentence, and an author-sized diagram is never blown past the size it was given.
test('an inline icon inside a sentence stays on the line of its words', { skip: !playwright && 'playwright not installed' }, async t => {
  const icon = '<svg viewBox="0 0 24 24" width="16" height="16" role="img" aria-label="guardar"><circle cx="12" cy="12" r="10"/></svg>';
  const page = await phonePart(t, `# Capas\n\nPulsa ${icon} para guardar.\n`);
  await page.setViewportSize({ width: 1280, height: 900 });
  const svg = page.locator('svg[aria-label="guardar"]');
  await svg.waitFor({ timeout: 10000 });
  const seen = await svg.evaluate(node => {
    const paragraph = node.closest('p');
    const texts = [...paragraph.childNodes].filter(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
    const box = n => { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect(); };
    const before = box(texts[0]), after = box(texts.at(-1)), icon = node.getBoundingClientRect();
    return {
      sameLine: Math.abs(before.top - after.top) < 2,
      iconOnLine: icon.top < before.bottom && icon.bottom > before.top && icon.left > before.right - 1 && icon.right < after.left + 1,
    };
  });
  assert.ok(seen.sameLine && seen.iconOnLine, `the icon breaks its sentence: ${JSON.stringify(seen)}`);
});

test('a diagram the author sized is not enlarged on a phone', { skip: !playwright && 'playwright not installed' }, async t => {
  const page = await phonePart(t, '# Capas\n\n```svg\n<svg viewBox="0 0 1200 400" width="300" height="100" role="img" aria-label="tamaño fijo"><text x="10" y="200" font-size="120">S</text></svg>\n```\n');
  const svg = page.locator('svg[aria-label="tamaño fijo"]');
  await svg.waitFor({ timeout: 10000 });
  const width = await svg.evaluate(node => Math.round(node.getBoundingClientRect().width));
  assert.ok(width <= 300, `the 300 px diagram renders ${width} px wide`);
});

test('prose next to a long inline code keeps normal word gaps on a phone', { skip: !playwright && 'playwright not installed' }, async t => {
  const page = await phonePart(t, '# Capas\n\nTexto con `una_columna_de_nombre_muy_largo_department_id_employee_identifier` en línea.\n');
  const paragraph = page.locator('#app p', { hasText: 'Texto con' });
  await paragraph.waitFor({ timeout: 10000 });
  const gap = await paragraph.evaluate(node => {
    const text = node.firstChild;
    const word = (start, end) => { const r = document.createRange(); r.setStart(text, start); r.setEnd(text, end); return r.getBoundingClientRect(); };
    const first = word(0, 5), second = word(6, 9);
    return { sameLine: Math.abs(first.top - second.top) < 2, gap: Math.round(second.left - first.right) };
  });
  assert.ok(gap.sameLine, JSON.stringify(gap));
  assert.ok(gap.gap <= 12, `the words are stretched ${gap.gap}px apart`);
});

test('plain part and diagnosis share optional dictable reasoning', { skip: !playwright && 'playwright not installed' }, async t => {
  const { view, topic } = await setup({ transcriber: { url: 'http://127.0.0.1:1', token: 'never-in-page' } });
  const browser = await playwright.chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  await page.route('**/api/transcribe', route => route.fulfill({ json: { text: 'Mi razonamiento dictado' } }));
  for (const part of ['p1', 'quiz']) {
    const result = await view({ topic: TOPIC, part });
    await page.goto(result.structuredContent.url);
    assert.equal(await page.getByText('¿Qué entendiste que te pide la pregunta?').count(), 0);
    assert.equal(await page.getByText('¿Por qué llegaste a esa opción?').count(), 0);
    const fields = page.locator('fieldset.quiz-question').filter({ has: page.locator('input[type=radio]:not(:disabled)') });
    assert.ok(await fields.count() > 0);
    assert.equal(await fields.locator('textarea').count(), await fields.count());
    const mic = fields.first().getByRole('button', { name: /Dictar/ });
    await mic.click();
    await page.waitForFunction(() => document.querySelector('.lk-mic')?.textContent === 'Detener');
    await page.waitForTimeout(300);
    await mic.click();
    await page.waitForFunction(() => document.querySelector('fieldset textarea')?.value === 'Mi razonamiento dictado', null, { timeout: 90_000 });
    assert.equal(await fields.first().getByLabel('Cómo lo pensé (opcional)').inputValue(), 'Mi razonamiento dictado');
    if (part === 'p1') {
      for (const field of await fields.all()) {
        await field.locator('input[type=radio]').first().check();
      }
      await page.getByRole('button', { name: 'Enviar al tutor' }).click();
      await page.getByText('Indica en cada pregunta qué tan seguro estás: seguro, dudo o adiviné.').waitFor();
      for (const field of await fields.all()) await field.locator('.confidence input').first().check();
      const sent = page.waitForRequest(request => request.url().endsWith('/submit'), { timeout: 90_000 });
      const received = page.waitForResponse(response => response.url().endsWith('/submit'), { timeout: 90_000 });
      await page.getByRole('button', { name: 'Enviar al tutor' }).click();
      const payload = (await sent).postDataJSON();
      assert.equal((await received).status(), 200);
      const reasoning = Object.values(payload.reasoning);
      assert.deepEqual(reasoning[0], { razonamiento: 'Mi razonamiento dictado', confianza: 'seguro' });
      assert.ok(reasoning.slice(1).every(value => value.razonamiento === '' && value.confianza === 'seguro'));
      const stored = JSON.parse(readFileSync(join(topic, 'mini-quiz', 'p1.answers.json'), 'utf8'));
      assert.deepEqual(stored.razonamientos, Object.fromEntries(Object.entries(payload.reasoning).filter(([, value]) => value.razonamiento)));
      assert.equal(Object.keys(stored.answers).length, reasoning.length);
    }
  }
  const asset = await http(base(await view({ topic: TOPIC, part: 'p1' })) + 'kit/dictate.js');
  assert.equal(asset.status, 200);
  assert.match(asset.headers['content-type'], /javascript/);
});

// #334: the code field is a kit script beside question.js: served, and loaded before kit.js on the reader and on a rich page.
test('the code field is served beside the kit and loads before kit.js on the reader and on a rich page', async () => {
  const { topic, view, shutdown } = await setup();
  // A rich page that does not load the kit itself gets the kit from the bridge, code field included.
  writeFileSync(join(topic, 'explicaciones', 'Parte 1 - Claves.html'), QUALIFYING_PAGE.replace('<script src="../kit/kit.js" defer></script>', ''));
  const result = await view({ topic: TOPIC, part: 'p1' });
  for (const body of [(await http(result.structuredContent.url)).body, (await http(`${base(result)}${TOPIC}/p1`)).body]) {
    const field = body.indexOf('kit/code-field.js');
    assert.ok(field > -1, 'the page loads the code field');
    assert.ok(field < body.indexOf('kit/kit.js'), 'the code field loads before kit.js');
  }
  const asset = await http(`${base(result)}kit/code-field.js`);
  assert.equal(asset.status, 200);
  assert.match(asset.headers['content-type'], /javascript/);
  assert.match(asset.body, /lkCodeField/);
  await shutdown();
});

// #334: the quiz names the language of a code exercise, so the answer box can be a code field; a practical exercise names none.
test('the quiz names the language of a code exercise and gives a practical exercise none', async () => {
  const { topic, view, shutdown } = await setup();
  linkedExercise(topic, 'eco', { titulo: 'Eco', enunciado: 'Repite la entrada', parte: 'p1' });
  practicalFixture(topic);
  const url = base(await view({ topic: TOPIC, part: 'p1' }));
  const quiz = await quizJson(`${url}api/quiz?topic=${TOPIC}&part=p1`);
  assert.equal(quiz.exercises.find(({ id }) => id === 'eco')?.lenguaje, 'python');
  assert.equal('lenguaje' in quiz.exercises.find(({ id }) => id === 'practica/modelo'), false);
  await shutdown();
});

// #334: in the reader, a code exercise's answer and a code question's reasoning are code fields; the plain ones stay plain,
// and Tab in the answer indents it. The code page's editor is a code field too.
test('the reader writes code answers in code fields and Tab indents them', { skip: !playwright && 'playwright not installed' }, async (t) => {
  const { topic, view, shutdown } = await setup();
  const plsql = 'SELECT nombre\nFROM clientes;';
  const options = { A: 'Lista los clientes.', B: 'Falla al compilar.', C: 'No imprime nada.', D: 'Entra en bucle.', E: 'No sé' };
  writeFileSync(join(topic, 'mini-quiz', 'p1.json'), JSON.stringify({ questions: [
    { id: 'q1', enunciado: '¿Qué devuelve la consulta?', pieza: { tipo: 'codigo', lenguaje: 'plsql', contenido: plsql }, options, answer: 'A' },
    { id: 'q2', enunciado: 'Pregunta dos', options, answer: 'B' },
  ] }));
  linkedExercise(topic, 'eco', { titulo: 'Eco', enunciado: 'Repite la entrada', parte: 'p1' });
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto((await view({ topic: TOPIC, part: 'p1' })).structuredContent.url);
  const answer = page.locator('fieldset.exercise-box textarea').first();
  await answer.waitFor();
  assert.match(await answer.getAttribute('class') ?? '', /\blk-code\b/, 'the code exercise answers in a code field');
  assert.match(await page.locator('textarea[name="question-0-razonamiento"]').getAttribute('class') ?? '', /\blk-code\b/, 'the code question reasons in a code field');
  assert.doesNotMatch(await page.locator('textarea[name="question-1-razonamiento"]').getAttribute('class') ?? '', /\blk-code\b/, 'a plain question stays plain');
  await answer.fill('for x in y:');
  await answer.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  await page.keyboard.press('Tab');
  assert.equal(await answer.inputValue(), 'for x in y:  ', 'Tab indents the answer');
  assert.equal(await answer.evaluate((el) => el === document.activeElement), true, 'Tab stays in the answer');
  await page.goto((await view({ topic: TOPIC, part: 'codigo/eco' })).structuredContent.url);
  assert.match(await page.locator('textarea.code-editor').getAttribute('class') ?? '', /\blk-code\b/, 'the code page editor is a code field');
  await shutdown();
});

// #334: the reader's code answer grows with what the learner writes (no scrollbar until 18 rows) and Escape leaves it.
test('the reader code answer grows with its content and Escape lets the keyboard leave it', { skip: !playwright && 'playwright not installed' }, async (t) => {
  const { topic, view, shutdown } = await setup();
  linkedExercise(topic, 'eco', { titulo: 'Eco', enunciado: 'Repite la entrada', parte: 'p1' });
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  await page.goto((await view({ topic: TOPIC, part: 'p1' })).structuredContent.url);
  const answer = page.locator('fieldset.exercise-box textarea').first();
  await answer.waitFor();
  const size = () => answer.evaluate((el) => {
    const s = getComputedStyle(el);
    const line = parseFloat(s.lineHeight);
    const pad = parseFloat(s.paddingTop) + parseFloat(s.paddingBottom);
    return { rows: Math.round(((el.clientHeight - pad) / line) * 10) / 10, scrolls: el.scrollHeight > el.clientHeight + 1 };
  });
  // The reader's textarea has a 96px min-height, so an empty 3-row field measures a little taller than 3.
  assert.ok((await size()).rows >= 3, 'it starts at no fewer than the authored rows');
  await answer.fill('uno\ndos\ntres\ncuatro\ncinco');
  assert.equal((await size()).rows, 5, 'five lines show five rows');
  assert.equal((await size()).scrolls, false, 'no inner scrollbar while it fits');
  await answer.fill(Array.from({ length: 25 }, (_, i) => `linea ${i + 1}`).join('\n'));
  assert.equal((await size()).rows, 18, '25 lines stop at 18 rows');
  assert.equal((await size()).scrolls, true, 'and scroll inside past the cap');
  await answer.focus();
  await page.keyboard.press('Escape');
  assert.equal(await answer.evaluate((el) => el === document.activeElement), false, 'Escape leaves the field');
  await shutdown();
});

test('diagnosis iframe presents the editorial layout and retains every question control', { skip: !playwright && 'playwright not installed' }, async t => {
  const { view } = await setup();
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1000, height: 900 } });
  const result = await view({ topic: TOPIC, part: 'quiz' });
  await page.goto(base(result));
  await page.evaluate(url => {
    const frame = document.createElement('iframe');
    frame.src = url;
    frame.style.cssText = 'width:100%;height:1800px;border:0';
    document.body.append(frame);
  }, result.structuredContent.url);
  const frame = page.frameLocator('iframe');
  const fields = frame.locator('fieldset.quiz-question');
  await fields.first().waitFor();
  assert.equal(await fields.count(), 3);
  assert.equal(await frame.getByText('Ronda 1', { exact: true }).count(), 1);
  assert.equal(await frame.getByText('Ronda 2', { exact: true }).count(), 1);
  // The fixture records d1 under the tutor's B: the learner sees it under the letter that B is drawn as (#272).
  const d1 = pageData((await http(result.structuredContent.url)).body).quiz.questions.find((q) => q.id === 'd1');
  const recorded = `input[value=${shownLetter(d1, 'B')}]`;
  assert.equal(await fields.nth(0).locator(recorded).isChecked(), true);
  assert.equal(await fields.nth(0).locator(recorded).isDisabled(), true);
  for (const field of [fields.nth(1), fields.nth(2)]) {
    assert.equal(await field.locator('input[type=radio][name^=question-]').count(), 5);
    assert.equal(await field.locator('textarea').count(), 1);
    assert.equal(await field.locator('.confidence input').count(), 3);
  }
  const heading = frame.getByRole('heading', { name: '¿Qué sabes hasta ahora?', exact: true });
  assert.equal(await heading.count(), 1, 'diagnosis shows the approved editorial heading');
  assert.equal(await heading.evaluate(node => getComputedStyle(node).fontSize), '34px');
  const fieldStyle = await fields.nth(1).evaluate(node => ({
    border: getComputedStyle(node).borderTopWidth,
    width: node.getBoundingClientRect().width,
  }));
  assert.equal(fieldStyle.border, '1px');
  assert.ok(fieldStyle.width <= 700, `diagnosis measure is ${fieldStyle.width}px`);
});

test('«No sé» needs no confidence and a framed submit notifies the studio', { skip: !playwright && 'playwright not installed' }, async t => {
  const { view } = await setup();
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  const result = await view({ topic: TOPIC, part: 'p1' });
  // The page allows 'self' as embedder: frame it from the bridge's own index, as the studio frames it.
  await page.goto(base(result));
  await page.evaluate(url => {
    window.received = [];
    addEventListener('message', event => window.received.push(event.data));
    const frame = document.createElement('iframe');
    frame.src = url;
    frame.style.cssText = 'width:1000px;height:2000px';
    document.body.append(frame);
  }, result.structuredContent.url);
  const frame = page.frameLocator('iframe');
  const fields = frame.locator('fieldset.quiz-question');
  await fields.first().waitFor();
  const [s1, s2] = await servedPart(base(result));
  const [b1, b2] = [shownLetter(s1, 'B'), shownLetter(s2, 'B')];
  const [first, second] = [fields.nth(0), fields.nth(1)];
  await first.locator('input[value=A]').check();
  assert.equal(await first.locator('.confidence').isVisible(), true);
  await first.locator('.confidence input').first().check();
  await first.locator('input[value=E]').check();
  assert.equal(await first.locator('.confidence').isVisible(), false);
  await second.locator(`input[value=${b2}]`).check();
  await frame.getByRole('button', { name: 'Enviar al tutor' }).click();
  await frame.getByText('Indica en cada pregunta qué tan seguro estás: seguro, dudo o adiviné.').waitFor();
  await second.locator('.confidence input').first().check();
  const sent = page.waitForRequest(request => request.url().endsWith('/submit'), { timeout: 90_000 });
  await frame.getByRole('button', { name: 'Enviar al tutor' }).click();
  const payload = (await sent).postDataJSON();
  assert.deepEqual(payload.reasoning.q1, { razonamiento: '' });
  assert.deepEqual(payload.reasoning.q2, { razonamiento: '', confianza: 'seguro' });
  // The frame also reports scroll direction, so wait for the submission itself.
  await page.waitForFunction(() => window.received.some((message) => message.type === 'learning:submitted'), null, { timeout: 90_000 });
  assert.deepEqual((await page.evaluate(() => window.received)).filter((message) => message.type === 'learning:submitted'), [{
    type: 'learning:submitted', kind: 'mini-quiz', topic: TOPIC, part: 'p1', score: '1/2',
    results: [
      { id: 'q1', enunciado: 'Pregunta q1', chosen: 'E', chosenText: 'No sé', correct: b1, correctText: 'b', ok: false },
      { id: 'q2', enunciado: 'Pregunta q2', chosen: b2, chosenText: 'b', correct: b2, correctText: 'b', ok: true },
    ],
  }]);
});

test('rich-page quiz: «No sé» hides confidence and a framed submit notifies the studio', { skip: !playwright && 'playwright not installed' }, async t => {
  const { view, topic } = await setup();
  writeFileSync(
    join(topic, 'explicaciones', 'Parte 1 - Claves.html'),
    QUALIFYING_PAGE,
  );
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  const result = await view({ topic: TOPIC, part: 'p1' });
  // A hand-built page keeps its own design, so it gets the reading-mode assets
  // and nothing else. Without them the book mode cannot paginate a rich part.
  const served = await fetch(result.structuredContent.url).then((r) => r.text());
  assert.match(served, /book\.css/);
  assert.match(served, /book\.js/);
  await page.goto(base(result));
  await page.evaluate(url => {
    window.received = [];
    addEventListener('message', event => window.received.push(event.data));
    const frame = document.createElement('iframe');
    frame.src = url;
    frame.style.cssText = 'width:1000px;height:2000px';
    document.body.append(frame);
  }, result.structuredContent.url);
  const frame = page.frameLocator('iframe');
  const boxes = frame.locator('fieldset.lk-question');
  await boxes.first().waitFor();
  const [s1, s2] = await servedPart(base(result));
  const [b1, b2] = [shownLetter(s1, 'B'), shownLetter(s2, 'B')];
  const [first, second] = [boxes.nth(0), boxes.nth(1)];
  await first.locator('input[value=A]').check();
  await first.locator('.lk-controls input').first().check();
  assert.equal(await first.locator('.lk-controls').isVisible(), true);
  await first.locator('input[value=E]').check();
  assert.equal(await first.locator('.lk-controls').isVisible(), false);
  await first.locator('textarea').fill('ni idea');
  await second.locator(`input[value=${b2}]`).check();
  const sent = page.waitForRequest(request => request.url().endsWith('/submit'), { timeout: 90_000 });
  await frame.getByRole('button', { name: 'Enviar al tutor' }).click();
  const payload = (await sent).postDataJSON();
  assert.deepEqual(payload.reasoning.q1, { razonamiento: 'ni idea' });
  // The frame also reports scroll direction, so wait for the submission itself.
  await page.waitForFunction(() => window.received.some((message) => message.type === 'learning:submitted'), null, { timeout: 90_000 });
  assert.deepEqual((await page.evaluate(() => window.received)).filter((message) => message.type === 'learning:submitted'), [{
    type: 'learning:submitted', kind: 'mini-quiz', topic: TOPIC, part: 'p1', score: '1/2',
    results: [
      { id: 'q1', enunciado: 'Pregunta q1', chosen: 'E', chosenText: 'No sé', correct: b1, correctText: 'b', ok: false },
      { id: 'q2', enunciado: 'Pregunta q2', chosen: b2, chosenText: 'b', correct: b2, correctText: 'b', ok: true },
    ],
  }]);
});

test("dictation uploads audio privately, rejects invalid input and deletes failed jobs", async (t) => {
  const seen = []; let failed = false; let polls = 0;
  const fake = httpServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: Buffer.concat(chunks) });
    if (req.method === "DELETE") { res.writeHead(204); return res.end(); }
    res.setHeader("content-type", "application/json");
    res.end(req.method === "PUT" ? JSON.stringify({ id: "job1" }) : req.url.endsWith("/txt") ? "hola mundo" : JSON.stringify({ status: failed ? "failed" : ["queued", "running", "done"][Math.min(polls++, 2)] }));
  });
  await new Promise(resolve => fake.listen(0, "127.0.0.1", resolve));
  t.after(() => { fake.closeAllConnections(); fake.close(); });
  const { view } = await setup({ transcriber: { url: `http://127.0.0.1:${fake.address().port}`, token: "private-transcriber-token" } });
  const result = await view({ topic: TOPIC, part: "p1" });
  const endpoint = base(result) + "api/transcribe";
  const headers = { origin: new URL(endpoint).origin, "content-type": "audio/webm" };
  const audio = Buffer.from([0, 1, 2, 255]);
  const response = await http(endpoint, { method: "POST", headers, body: audio });
  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(response.body), { text: "hola mundo" });
  assert.equal(seen[0].auth, "Bearer private-transcriber-token");
  assert.equal(seen[0].url, "/api/jobs?filename=dictado.webm&diarize=false", "dictation is one voice: no speaker labels");
  assert.deepEqual(seen[0].body, audio);
  assert.equal(seen.at(-1).method, "DELETE");
  const count = seen.length;
  for (const [extra, body, status] of [[{ origin: "https://evil.example" }, audio, 403], [{ "content-type": "text/plain" }, audio, 415], [{}, "", 400], [{}, Buffer.alloc(15 * 1024 * 1024 + 1), 413]]) {
    assert.equal((await http(endpoint, { method: "POST", headers: { ...headers, ...extra }, body })).status, status);
    assert.equal(seen.length, count);
  }
  failed = true;
  assert.equal((await http(endpoint, { method: "POST", headers, body: audio })).status, 502);
  assert.equal(seen.at(-1).method, "DELETE");
  const page = await http(result.structuredContent.url);
  assert.doesNotMatch(page.body, /private-transcriber-token/);
  assert.match(page.body, /transcribeUrl/);
  const diagnosis = await view({ topic: TOPIC, part: 'quiz' });
  assert.equal(diagnosis.isError, false);
  const html = (await http(diagnosis.structuredContent.url)).body;
  assert.match(html, /transcribeUrl/);
  assert.doesNotMatch(html, /private-transcriber-token/);
  const plain = await setup();
  const other = await plain.view({ topic: TOPIC, part: "p1" });
  assert.equal((await http(base(other) + "api/transcribe", { method: "POST", headers, body: audio })).status, 404);
  assert.doesNotMatch((await http(other.structuredContent.url)).body, /transcribeUrl/);
});

test("public bridge origins preserve loopback access and constrain proxy requests", async () => {
  const reservation = createServer();
  await new Promise((resolve) => reservation.listen(0, "127.0.0.1", resolve));
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  const publicOrigin = "https://box.tail0.ts.net:8446";
  const publicEmbedder = "https://box.tail0.ts.net:8445";
  const { view } = await setup({ port, publicOrigin, publicEmbedder });
  const result = await view({ topic: TOPIC, part: "p1" });
  const url = result.structuredContent.url;
  assert.match(url, /^https:\/\/box\.tail0\.ts\.net:8446\/[a-f0-9]{64}\//);
  const local = url.replace(publicOrigin, `http://127.0.0.1:${port}`);
  for (const host of [`127.0.0.1:${port}`, "box.tail0.ts.net:8446"]) {
    const page = await http(local, { headers: { host } });
    assert.equal(page.status, 200);
    assert.ok(page.headers["content-security-policy"].includes(publicEmbedder));
  }
  assert.equal((await http(local, { headers: { host: "evil.example:80" } })).status, 403);
  const endpoint = `http://127.0.0.1:${port}${new URL(result.structuredContent.base).pathname}submit`;
  for (const [origin, rejected] of [[publicOrigin, false], ["https://evil.example", true]]) {
    const response = await http(endpoint, { method: "POST", headers: { origin, "content-type": "application/json" }, body: "{}" });
    assert.equal(response.status === 403, rejected);
  }
});

test("a second public bridge origin is authorized while the first stays canonical", async () => {
  const reservation = createServer();
  await new Promise((resolve) => reservation.listen(0, "127.0.0.1", resolve));
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  const canonical = "https://learnings.infra.local:8446";
  const fallback = "https://10.154.59.151:8446";
  const { view } = await setup({ port, publicOrigin: `${canonical},${fallback}`, publicEmbedder: "https://learnings.infra.local,https://10.154.59.151:8445" });
  const result = await view({ topic: TOPIC, part: "p1" });
  const url = result.structuredContent.url;
  assert.match(url, /^https:\/\/learnings\.infra\.local:8446\/[a-f0-9]{64}\//);
  const local = url.replace(canonical, `http://127.0.0.1:${port}`);
  for (const host of ["learnings.infra.local:8446", "10.154.59.151:8446"]) {
    const page = await http(local, { headers: { host } });
    assert.equal(page.status, 200, host);
    assert.ok(page.headers["content-security-policy"].includes("https://learnings.infra.local"), host);
    assert.ok(page.headers["content-security-policy"].includes("https://10.154.59.151:8445"), host);
  }
  const endpoint = `http://127.0.0.1:${port}${new URL(result.structuredContent.base).pathname}submit`;
  for (const [origin, rejected] of [[canonical, false], [fallback, false], ["https://evil.example", true]]) {
    const response = await http(endpoint, { method: "POST", headers: { origin, "content-type": "application/json" }, body: "{}" });
    assert.equal(response.status === 403, rejected, origin);
  }
});

test("public bridge options reject non-bare HTTPS origins at registration", () => {
  for (const option of ["publicOrigin", "publicEmbedder"]) {
    for (const value of ["http://box.ts.net", "https://a.ts.net; script-src *", "*", "https://a.ts.net/path"]) {
      assert.throws(() => registerBridge(makeHost().api, { root: makeRoot().root, [option]: value }), new RegExp(option));
    }
  }
});

test("code vault lists malformed exercises and exclusively appends submission history", () => {
  const { root, topic } = makeRoot();
  const dir = codeFixture(topic);
  mkdirSync(join(topic, "codigo", "broken"));
  writeFileSync(join(topic, "codigo", "broken", "ejercicio.json"), "{}");
  const record = { lenguaje: "python", codigo: "print(1)", compilacion: { ok: true, salida: "" }, resultados: [], aprobados: 1, total: 2 };
  const first = saveSubmission(dir, record);
  const original = readFileSync(first, "utf8");
  saveSubmission(dir, { ...record, codigo: "print(2)", aprobados: 2 });
  assert.equal(readFileSync(first, "utf8"), original);
  const history = readSubmissions(dir);
  assert.equal(history.lastCode, "print(2)");
  assert.deepEqual(history.submissions.map(({ numero, aprobados, total }) => ({ numero, aprobados, total })), [{ numero: 1, aprobados: 1, total: 2 }, { numero: 2, aprobados: 2, total: 2 }]);
  assert.ok(history.submissions.every((s) => !Number.isNaN(Date.parse(s.fecha))));
  const exercises = listExercises(topic, loadRunners());
  assert.deepEqual(exercises.map((e) => e.id), ["broken", "eco"]);
  assert.match(exercises[0].error, /titulo/);
  assert.equal(exercises[1].mejor, "2/2");
  assert.equal(exercises[1].entregas, 2);
  assert.equal(listTopics(root)[0].exercises[1].mejor, "2/2");
  assert.equal(exerciseFile(topic, "eco"), join(dir, "ejercicio.json"));
  assert.throws(() => exerciseFile(topic, "../eco"));
});

test("listTopics exposes exam metadata from engine state and leaves legacy topics unchanged", () => {
  const { root, topic } = makeRoot();
  const [legacy] = listTopics(root);
  assert.equal(legacy.exam, undefined);

  const state = readFileSync(new URL("../../studio/testdata/exam-state.json", import.meta.url), "utf8");
  const stateDir = join(topic, ".learning");
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(join(stateDir, "state.json"), state);

  const [summary] = listTopics(root);
  assert.deepEqual(summary.exam, { format: "practical", practice: "build an app" });
  assert.deepEqual(summary.parts.map(({ id, title }) => ({ id, title })), [
    { id: "p1", title: "Claves" },
    { id: "p2", title: "Joins" },
  ]);
});

function codeFixture(topic) {
  const dir = join(topic, "codigo", "eco");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "ejercicio.json"), JSON.stringify({ titulo: "Eco", enunciado: "Repite la entrada", lenguaje: "python", plantilla: "print(input())", parte: "p1", tests: [
    { nombre: "visible", entrada: "hola", salida: "hola" },
    { nombre: "secreto", entrada: "HIDDEN_INPUT_97", salida: "HIDDEN_EXPECTED_98", oculto: true },
  ] }));
  return dir;
}

test("code pages, code-only topics and learning_view never expose hidden data", async () => {
  const { topic, root, view, host } = await setup();
  codeFixture(topic);
  const codeOnly = join(root, "solo-codigo");
  codeFixture(codeOnly);
  const result = await view({ topic: TOPIC, part: "codigo/eco" });
  assert.equal(result.isError, false);
  const response = await http(result.structuredContent.url);
  assert.equal(response.status, 200);
  assert.match(response.body, /"kind":"code"/);
  assert.doesNotMatch(response.body, /HIDDEN_INPUT_97|HIDDEN_EXPECTED_98/);
  const leak = await http(result.structuredContent.base + TOPIC + "/file/codigo/eco/ejercicio.json");
  assert.equal(leak.status, 404);
  assert.doesNotMatch(leak.body, /HIDDEN_INPUT_97|HIDDEN_EXPECTED_98/);
  for (const name of [TOPIC, "solo-codigo"]) {
    const page = await http((await view({ topic: name })).structuredContent.url);
    assert.equal(page.status, 200);
    assert.match(page.body, /"exercises":\[/);
    assert.match(page.body, /Eco/);
  }
  assert.equal((await view({ topic: TOPIC, part: "codigo/.." })).isError, true);
  assert.equal(existsSync(join(topic, "codigo", "eco", "entregas")), false);
  assert.deepEqual(host.sent, []);
});

test("code HTTP runs, free input, submissions and rejected requests", async (t) => {
  if (spawnSync("docker", ["image", "inspect", "python:3.12-alpine"]).status !== 0) return t.skip("python:3.12-alpine is not installed");
  const { topic, view, host } = await setup();
  const dir = codeFixture(topic);
  const { base } = (await view({ topic: TOPIC })).structuredContent;
  const post = (path, body, origin = new URL(base).origin) => http(base + path, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });
  const payload = { topic: TOPIC, exercise: "eco", code: "print(input())" };
  for (const [path, body, origin, status] of [
    ["submit", { ...payload, kind: "code" }, "http://foreign.invalid", 403],
    ["submit", { ...payload, kind: "code", extra: true }, undefined, 400],
    ["api/code/run", { ...payload, extra: true }, undefined, 400],
    ["submit", { ...payload, kind: "code", exercise: "../eco" }, undefined, 422],
  ]) {
    const response = await post(path, body, origin);
    assert.equal(response.status, status);
    assert.equal(typeof JSON.parse(response.body).error, "string");
    assert.equal(existsSync(join(dir, "entregas")), false);
    assert.deepEqual(host.sent, []);
  }
  const visible = await post("api/code/run", payload);
  assert.equal(visible.status, 200);
  assert.equal(JSON.parse(visible.body).resultados.length, 1);
  assert.equal(JSON.parse(visible.body).aprobados, 1);
  const free = await post("api/code/run", { ...payload, input: "libre" });
  assert.equal(free.status, 200);
  assert.equal(JSON.parse(free.body).resultados[0].estado, "ejecutado");
  assert.equal(JSON.parse(free.body).resultados[0].obtenido.trim(), "libre");
  assert.equal(existsSync(join(dir, "entregas")), false);
  assert.deepEqual(host.sent, []);
  for (const n of [1, 2]) {
    const response = await post("submit", { ...payload, kind: "code", note: "Mi enfoque" });
    assert.equal(response.status, 200);
    const data = JSON.parse(response.body);
    assert.equal(data.score, "1/2");
    assert.equal(data.saved, `codigo/eco/entregas/00${n}.json`);
    assert.doesNotMatch(response.body, /HIDDEN_INPUT_97|HIDDEN_EXPECTED_98/);
    const record = JSON.parse(readFileSync(join(dir, "entregas", `00${n}.json`), "utf8"));
    assert.equal(record.numero, n);
    assert.equal(record.codigo, payload.code);
    assert.equal(record.nota, "Mi enfoque");
    assert.equal(record.resultados[1].esperado, "HIDDEN_EXPECTED_98");
    assert.equal(host.sent.length, n);
    assert.match(host.sent[n - 1].content, /\[Vista HTML · sql-demo · código eco\]/);
    assert.match(host.sent[n - 1].content, /1\/2/);
    assert.ok(host.sent[n - 1].content.includes("```python\nprint(input())\n```"));
    assert.ok(host.sent[n - 1].content.includes(data.saved));
    assert.ok(host.sent[n - 1].content.includes("HIDDEN_EXPECTED_98"));
    assert.ok(host.sent[n - 1].content.includes('"""\nMi enfoque\n"""'));
    assert.equal(host.sent[n - 1].options.deliverAs, "followUp");
  }
  const page = await http((await view({ topic: TOPIC, part: "codigo/eco" })).structuredContent.url);
  assert.equal(page.status, 200);
  assert.match(page.body, /"lastCode":"print\(input\(\)\)"/);
  assert.doesNotMatch(page.body, /HIDDEN_INPUT_97|HIDDEN_EXPECTED_98/);
});
// #344: the exercise stays an exercise when this machine cannot run its language.
function codeRunnerFile(language, image) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "runner-")));
  const file = join(dir, "runners.json");
  writeFileSync(file, JSON.stringify({ [language]: { image, file: "main.sql", run: "cat main.sql" } }));
  return file;
}

function codeExercise(topic, language) {
  const dir = join(topic, "codigo", "bloque");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "ejercicio.json"), JSON.stringify({
    titulo: "Bloque anónimo",
    enunciado: "Escribe un bloque anónimo que imprima «listo».",
    lenguaje: language,
    plantilla: "BEGIN\n  NULL;\nEND;\n/",
    parte: "p1",
    tests: [
      { nombre: "visible", entrada: "algo", salida: "listo" },
      { nombre: "oculta", entrada: "otro", salida: "listo", oculto: true },
    ],
  }));
  return dir;
}

/** A code exercise whose preset has exactly the lines the editor should open at. */
function codeExerciseWithTemplate(topic, id, plantilla) {
  const dir = join(topic, 'codigo', id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'ejercicio.json'), JSON.stringify({
    titulo: id === 'largo' ? 'Bloque largo' : 'Bloque anónimo',
    enunciado: 'Escribe un bloque anónimo.',
    lenguaje: 'plsql',
    plantilla,
    parte: 'p1',
    tests: [{ nombre: 'visible', entrada: 'algo', salida: 'listo' }],
  }));
  return dir;
}

/** A docker CLI on PATH: the judge still goes through the real code path, only the CLI is fake. */
function dockerStub(script) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "docker-stub-")));
  writeFileSync(join(dir, "docker"), script, { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = `${dir}${process.platform === "win32" ? ";" : ":"}${before}`;
  return () => { process.env.PATH = before; };
}

const codePost = (base, path, body) => http(base + path, {
  method: "POST",
  headers: { origin: new URL(base).origin, "content-type": "application/json" },
  body: JSON.stringify(body),
});
const codeViewData = (html) => JSON.parse(html.match(/<script type="application\/json" id="view-data">([\s\S]*?)<\/script>/)?.[1] ?? "null");

test("the shipped runners declare PL/SQL with a configurable image (#344)", () => {
  const runners = loadRunners();
  assert.ok(runners.plsql, "plsql must be declared");
  assert.match(runners.plsql.image, /oracle/i);
  assert.equal(runners.plsql.file, "main.sql");
  assert.ok(runners.plsql.run.trim(), "a command must be configured");
});

test("a PL/SQL exercise keeps its statement, explains it cannot run here and still submits the answer (#344)", async () => {
  const runnersFile = codeRunnerFile("plsql", "learning-no-such-oracle:missing");
  const { topic, host, view } = await setup({ runnersFile });
  const dir = codeExercise(topic, "plsql");
  const code = "BEGIN\n  DBMS_OUTPUT.PUT_LINE('listo');\nEND;\n/";
  const result = await view({ topic: TOPIC, part: "codigo/bloque" });
  assert.equal(result.isError, false);
  const url = base(result);
  const page = codeViewData((await http(result.structuredContent.url)).body);
  assert.equal(page.kind, "code");
  assert.equal(page.exercise.lenguaje, "plsql");
  assert.equal(page.exercise.ejecutable, true, "the runner is declared, so trying it is honest");
  assert.doesNotMatch(JSON.stringify(page), /Ejercicio no disponible/);

  const run = await codePost(url, "api/code/run", { topic: TOPIC, exercise: "bloque", code });
  assert.equal(run.status, 200, "a missing image is not an HTTP error");
  const ran = JSON.parse(run.body);
  assert.match(ran.aviso, /No se puede ejecutar aquí/);
  assert.deepEqual(ran.resultados, [], "no test was run");

  const submitted = await codePost(url, "submit", { topic: TOPIC, exercise: "bloque", code, kind: "code", note: "Mi bloque" });
  assert.equal(submitted.status, 200, "the answer is still accepted");
  const answer = JSON.parse(submitted.body);
  assert.equal(answer.score, "sin ejecución");
  assert.match(answer.aviso, /No se puede ejecutar aquí/);
  const saved = JSON.parse(readFileSync(join(dir, "entregas", "001.json"), "utf8"));
  assert.equal(saved.codigo, code, "exactly the learner's answer is saved");
  assert.equal(saved.nota, "Mi bloque");
  assert.match(saved.aviso, /No se puede ejecutar aquí/);
  assert.equal(host.sent.length, 1, "the answer still reaches the tutor");
  assert.match(host.sent[0].content, /```plsql\n/);
  assert.ok(host.sent[0].content.includes(code));
  assert.match(host.sent[0].content, /No se puede ejecutar aquí/);

  const index = await http((await view({ topic: TOPIC })).structuredContent.url);
  assert.match(index.body, /Bloque anónimo/);
  assert.doesNotMatch(index.body, /Ejercicio no disponible/);
});

test("an unknown language is an honest exercise, never «Ejercicio no disponible» (#344)", async () => {
  const { topic, host, view } = await setup();
  const dir = codeExercise(topic, "cobol");
  const code = "DISPLAY 'listo'.";
  const result = await view({ topic: TOPIC, part: "codigo/bloque" });
  assert.equal(result.isError, false);
  const url = base(result);
  const page = codeViewData((await http(result.structuredContent.url)).body);
  assert.equal(page.exercise.lenguaje, "cobol");
  assert.equal(page.exercise.ejecutable, false);
  assert.equal(page.runnable.includes("cobol"), false, "an undeclared language is never advertised as runnable");
  assert.match(page.exercise.aviso, /no tiene un ejecutor/);
  const run = await codePost(url, "api/code/run", { topic: TOPIC, exercise: "bloque", code });
  assert.equal(run.status, 200);
  assert.match(JSON.parse(run.body).aviso, /no tiene un ejecutor/);
  const submitted = await codePost(url, "submit", { topic: TOPIC, exercise: "bloque", code, kind: "code" });
  assert.equal(submitted.status, 200);
  assert.equal(JSON.parse(readFileSync(join(dir, "entregas", "001.json"), "utf8")).codigo, code);
  assert.equal(host.sent.length, 1);
  assert.match(host.sent[0].content, /```cobol\n/);
  const index = await http((await view({ topic: TOPIC })).structuredContent.url);
  assert.match(index.body, /Bloque anónimo/);
  assert.doesNotMatch(index.body, /Ejercicio no disponible/);
  assert.match(index.body, /no se puede ejecutar aquí/i);
  const part = await http((await view({ topic: TOPIC, part: "p1" })).structuredContent.url);
  assert.doesNotMatch(part.body, /Ejercicio no disponible/);
  assert.match(part.body, /no se puede ejecutar aquí/i);
});

test("a stopped docker daemon falls back to the same notice without throwing (#344)", async (t) => {
  t.after(dockerStub('#!/bin/sh\necho "Cannot connect to the Docker daemon at unix:///var/run/docker.sock" >&2\nexit 1\n'));
  const runnersFile = codeRunnerFile("plsql", "fake-oracle:test");
  const { topic, view } = await setup({ runnersFile });
  codeExercise(topic, "plsql");
  const url = base(await view({ topic: TOPIC, part: "codigo/bloque" }));
  const run = await codePost(url, "api/code/run", { topic: TOPIC, exercise: "bloque", code: "BEGIN NULL; END;\n/" });
  assert.equal(run.status, 200);
  assert.match(JSON.parse(run.body).aviso, /No se puede ejecutar aquí/);
  assert.match(JSON.parse(run.body).aviso, /Docker/i);
});

test("a configured image that exists still executes and shows the result panel (#344)", { skip: !playwright && "playwright not installed" }, async (t) => {
  t.after(dockerStub([
    "#!/bin/sh",
    'if [ "$1" = "image" ]; then exit 0; fi',
    'if [ "$1" = "run" ]; then',
    '  work=""',
    '  while [ "$#" -gt 0 ]; do',
    '    if [ "$1" = "-v" ]; then work="${2%%:*}"; fi',
    "    shift",
    "  done",
    '  for f in "$work"/.judge/in/*; do',
    '    i=$(basename "$f")',
    '    printf "listo\n" > "$work/.judge/out/$i.out"',
    '    printf "" > "$work/.judge/out/$i.err"',
    '    printf "0 1\n" > "$work/.judge/meta/$i"',
    "  done",
    "  exit 0",
    "fi",
    "exit 1",
    "",
  ].join("\n")));
  const runnersFile = codeRunnerFile("plsql", "fake-oracle:test");
  const { topic, view } = await setup({ runnersFile });
  codeExercise(topic, "plsql");
  const pageResult = await view({ topic: TOPIC, part: "codigo/bloque" });
  const url = base(pageResult);
  const run = await codePost(url, "api/code/run", { topic: TOPIC, exercise: "bloque", code: "BEGIN NULL; END;\n/" });
  assert.equal(run.status, 200);
  const ran = JSON.parse(run.body);
  assert.equal(ran.aviso, undefined, "with an image the answer really runs");
  assert.deepEqual(ran.resultados.map((r) => r.estado), ["correcto"]);
  assert.equal(ran.aprobados, 1);

  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(pageResult.structuredContent.url);
  await page.getByRole("button", { name: "Probar con las pruebas visibles" }).click();
  const panel = page.locator(".code-results");
  await panel.getByText("Resultado: 1/1 pruebas").waitFor({ timeout: 90_000 });
  assert.equal((await panel.locator("h3").first().textContent())?.trim(), "visible · ✔ correcto");
});

test("a missing docker binary is the same honest notice, not a crash (#344)", async (t) => {
  t.after(dockerStub("#!/bin/sh\nexit 127\n"));
  const runnersFile = codeRunnerFile("plsql", "fake-oracle:test");
  const { topic, view } = await setup({ runnersFile });
  codeExercise(topic, "plsql");
  const url = base(await view({ topic: TOPIC, part: "codigo/bloque" }));
  const run = await codePost(url, "api/code/run", { topic: TOPIC, exercise: "bloque", code: "BEGIN NULL; END;\n/" });
  assert.equal(run.status, 200);
  assert.match(JSON.parse(run.body).aviso, /No se puede ejecutar aquí/);
});

test("the learner sees the notice, keeps writing and still gets the answer saved (#344)", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { topic, host, view } = await setup();
  const dir = codeExercise(topic, "cobol");
  const result = await view({ topic: TOPIC, part: "codigo/bloque" });
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(`${result.structuredContent.url}?theme=black`);
  const notice = page.locator(".code-notice").first();
  await notice.waitFor();
  assert.match(await notice.textContent(), /No se puede ejecutar aquí/);
  assert.equal(await page.locator("h1").first().textContent(), "Bloque anónimo", "the exercise is shown, not a dead end");
  const editor = page.locator("textarea.code-editor");
  await editor.fill("DISPLAY 'listo'.\n");
  assert.equal(await editor.inputValue(), "DISPLAY 'listo'.\n", "the answer is still editable");
  await page.getByRole("button", { name: "Entregar al tutor" }).click();
  const panel = page.locator(".code-results");
  await panel.getByText("Entrega guardada y enviada al tutor.").waitFor({ timeout: 90_000 });
  assert.match(await panel.textContent(), /No se puede ejecutar aquí/);
  assert.equal(await panel.getByText(/Resultado:/).count(), 0, "no score is claimed for tests that never ran");
  assert.equal(JSON.parse(readFileSync(join(dir, "entregas", "001.json"), "utf8")).codigo.trim(), "DISPLAY 'listo'.");
  assert.equal(host.sent.length, 1);
});

test('a code editor opens at the preset height, grows and caps (#344 follow-up)', { skip: !playwright && 'playwright not installed' }, async t => {
  const { topic, view } = await setup();
  const template = Array.from({ length: 10 }, (_, i) => `  linea ${i + 1};`).join('\n');
  codeExerciseWithTemplate(topic, 'bloque', template);
  codeExerciseWithTemplate(topic, 'largo', Array.from({ length: 25 }, (_, i) => `  linea ${i + 1};`).join('\n'));
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1500, height: 900 } });
  const sizeOf = () => page.locator('textarea.code-editor').evaluate((el) => {
    const s = getComputedStyle(el);
    const pad = parseFloat(s.paddingTop) + parseFloat(s.paddingBottom);
    return {
      rows: Math.round(((el.clientHeight - pad) / parseFloat(s.lineHeight)) * 10) / 10,
      scrolls: el.scrollHeight > el.clientHeight + 1,
      authored: el.rows,
    };
  });
  const open = async (id) => page.goto((await view({ topic: TOPIC, part: `codigo/${id}` })).structuredContent.url);
  await open('bloque');
  const editor = page.locator('textarea.code-editor');
  await editor.waitFor();
  let size = await sizeOf();
  assert.equal(size.rows, 10, `a 10-line preset opens at ten rows: ${JSON.stringify(size)}`);
  assert.equal(size.scrolls, false, 'the preset fits without an inner scrollbar');
  assert.equal(size.authored, 3, 'the authored rows attribute is untouched');
  await editor.fill(Array.from({ length: 25 }, (_, i) => `linea ${i + 1}`).join('\n'));
  size = await sizeOf();
  assert.equal(size.rows, 18, 'typing past the cap stops at 18 rows');
  assert.equal(size.scrolls, true, 'and the box scrolls past the cap');
  await editor.fill('');
  size = await sizeOf();
  assert.equal(size.rows, 3, 'an emptied editor keeps the authored rows');
  await open('largo');
  await editor.waitFor();
  size = await sizeOf();
  assert.equal(size.rows, 18, 'a 25-line preset also stops at the cap');
  assert.equal(size.scrolls, true, 'a 25-line preset scrolls');
});

const openServers = [];
// A bridge is this file's handle: `after` alone does not close it on a filtered run,
// where the harness posts its root hooks before the matched test opens a server.
// `afterEach` belongs to the test that opened it, so it always runs (#231).
afterEach(async () => {
  for (const shutdown of openServers.splice(0)) await shutdown();
});
after(async () => {
  // Kept as the safety net for anything a test body leaves outside its own teardown.
  for (const shutdown of openServers.splice(0)) await shutdown();
});

function makeRoot() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "learnings-")));
  const topic = join(root, TOPIC);
  mkdirSync(join(topic, "explicaciones", "adjuntos"), { recursive: true });
  mkdirSync(join(topic, "explicaciones", "demos"), { recursive: true });
  mkdirSync(join(topic, "mini-quiz"), { recursive: true });
  writeFileSync(
    join(topic, "plan.json"),
    JSON.stringify({
      topic: "SQL demo",
      parts: [
        { id: "p1", title: "Claves", slug: "Claves" },
        { id: "p2", title: "Joins", slug: "Joins" },
      ],
    }),
  );
  writeFileSync(
    join(topic, "explicaciones", "Parte 1 - Claves.md"),
    "---\ntipo: explicacion\n---\n# Parte 1 — Claves\n\n> [!video] Video\n> ![[Parte 1 - Claves.mp4]]\n\nUna **clave** identifica.\n",
  );
  writeFileSync(join(topic, "explicaciones", "adjuntos", "Parte 1 - Claves.mp4"), Buffer.from("0123456789"));
  writeFileSync(join(topic, "explicaciones", "demos", "p1-claves.html"), "<p>demo</p>");
  mkdirSync(join(topic, "explicaciones", "apps"), { recursive: true });
  writeFileSync(join(topic, "explicaciones", "apps", "p1.html"), "<!doctype html><html><head><title>app</title></head><body>app</body></html>");
  const question = (id, extra = {}) => ({
    id,
    enunciado: `Pregunta ${id}`,
    options: { A: "a", B: "b", C: "c", D: "d", E: "No sé" },
    answer: "B",
    ...extra,
  });
  writeFileSync(join(topic, "mini-quiz", "p1.json"), JSON.stringify({ questions: [question("q1"), question("q2")] }));
  writeFileSync(
    join(topic, "quiz.json"),
    JSON.stringify({ questions: [question("d1", { round: 1 }), question("d2", { round: 1 }), question("d3", { round: 2 })] }),
  );
  writeFileSync(join(topic, "quiz.answers.json"), JSON.stringify({ answers: { d1: "B" } }, null, 2) + "\n");
  writeFileSync(join(root, "secret.txt"), "outside topic");
  return { root, topic };
}

function makeHost() {
  const handlers = new Map();
  const tools = new Map();
  const sent = [];
  const api = {
    on(event, handler) {
      handlers.set(event, [...(handlers.get(event) ?? []), handler]);
      return () => {};
    },
    registerTool(tool) {
      tools.set(tool.name, tool);
    },
    sendUserMessage(content, options) {
      sent.push({ content, options });
    },
  };
  return { api, handlers, tools, sent };
}

// The bridge's teardown: the session_shutdown handlers it registered on the host.
function shutdownOf(host) {
  return async () => {
    for (const handler of host.handlers.get("session_shutdown") ?? []) await handler({}, {});
  };
}

function fakeGate(root, { delayMs = 0, serves = true, ok = serves, exitCode = 0 } = {}) {
  const tool = join(root, "fake-explain-check.mjs");
  const dependency = join(root, "fake-gate-result.mjs");
  const runs = join(root, "gate-runs.log");
  const started = join(root, "gate-started.log");
  writeFileSync(dependency, `export const serves = ${serves};\n`);
  writeFileSync(tool, [
    'import { appendFileSync } from "node:fs";',
    'import { serves } from "./fake-gate-result.mjs";',
    `appendFileSync(${JSON.stringify(started)}, "start\\n");`,
    ...(delayMs ? [`await new Promise(resolve => setTimeout(resolve, ${delayMs}));`] : []),
    `appendFileSync(${JSON.stringify(runs)}, "run\\n");`,
    `console.log(JSON.stringify({ ok: ${ok}, serves }));`,
    `process.exitCode = ${exitCode};`,
    "",
  ].join("\n"));
  return {
    tool,
    dependency,
    runs,
    started,
    count: () => existsSync(runs) ? readFileSync(runs, "utf8").trim().split("\n").length : 0,
  };
}

async function setup(options = {}) {
  const { root, topic } = makeRoot();
  const host = makeHost();
  const gate = fakeGate(root);
  // #348: no test may inherit the operator's real machine overlay.
  const env = { HOME: root, XDG_CONFIG_HOME: join(root, ".config"), ...options.env };
  registerBridge(host.api, { root, gateToolPath: gate.tool, gateVerdictsFile: join(root, ".learning-cache", "gate-verdicts.json"), ...options, env });
  const view = async (params, cwd = root) => {
    const result = await host.tools.get("learning_view").execute("call", params, undefined, undefined, { cwd });
    return result;
  };
  const shutdown = shutdownOf(host);
  openServers.push(shutdown);
  return { root, topic, host, view, shutdown };
}

function http(url, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

const base = (result) => result.structuredContent.base;
const why = (...ids) =>
  Object.fromEntries(ids.map((id) => [id, { razonamiento: `pienso ${id}`, confianza: "seguro" }]));

function submit(url, payload, headers = {}) {
  const origin = new URL(url).origin;
  return http(`${url}submit`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, ...headers },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
}

/** A host lock that reports, on the claim itself, whether this request had to join the queue. */
const lockWithQueueFlag = (locks) => (topic) => Object.assign(locks.acquire(topic), { queued: locks.queued(topic) > 0 });
const bounded = (promise, ms, message) => {
  void promise.catch(() => {});
  return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms))]);
};
const until = async (pred, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (pred()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("condition not met");
};
/** A reader that hangs up as soon as it has its acknowledgement, before the queued work runs. */
const submitThenDisconnect = (url, payload) => new Promise((resolve, reject) => {
  const req = request(`${url}submit`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: new URL(url).origin },
  }, (res) => {
    const chunks = [];
    res.on("data", (c) => chunks.push(c));
    res.on("end", () => {
      const result = { status: res.statusCode, body: Buffer.concat(chunks).toString("utf8") };
      res.destroy();
      req.destroy();
      resolve(result);
    });
  });
  req.on("error", reject);
  req.end(JSON.stringify(payload));
});

test("learning_view rejects a session outside the Learnings root and starts no server", async () => {
  const { view, shutdown } = await setup();
  const outside = realpathSync(mkdtempSync(join(tmpdir(), "elsewhere-")));
  const result = await view({}, outside);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /outside the Learnings root/);
  assert.equal(result.structuredContent.url, undefined);
  await shutdown();
});

test("learning_view returns a loopback URL with a token; index lists topics; wrong token or Host is refused", async () => {
  const { view, shutdown } = await setup();
  const result = await view({});
  assert.equal(result.isError, false);
  const url = new URL(result.structuredContent.url);
  assert.equal(url.hostname, "127.0.0.1");
  assert.match(url.pathname, /^\/[0-9a-f]{64}\/$/);
  const index = await http(url.href);
  assert.equal(index.status, 200);
  assert.match(index.body, /sql-demo/);
  assert.equal(index.headers["referrer-policy"], "no-referrer");
  assert.match(index.headers["content-security-policy"], /script-src 'self' https:\/\/cdn\.jsdelivr\.net/);
  const wrongToken = await http(`${url.origin}/${"0".repeat(64)}/`);
  assert.equal(wrongToken.status, 404);
  const rebinding = await http(url.href, { headers: { host: "evil.example:80" } });
  assert.equal(rebinding.status, 403);
  await shutdown();
});

test("a seeded bridge keeps its token across restarts; an unseeded one draws a new token each start", async () => {
  const token = async (options) => {
    const { view, shutdown } = await setup(options);
    const found = new URL(base(await view({}))).pathname.split("/")[1];
    await shutdown();
    return found;
  };
  const seed = "ab".repeat(32);
  const seeded = await token({ tokenSeed: seed });
  assert.match(seeded, /^[0-9a-f]{64}$/);
  assert.equal(await token({ tokenSeed: seed }), seeded, "same seed, same token after a restart");
  assert.notEqual(seeded, seed, "the seed itself is never the token");
  assert.notEqual(await token({ tokenSeed: "cd".repeat(32) }), seeded, "another seed, another token");
  assert.notEqual(await token({}), await token({}), "without a seed every start is new");
});

test("a second learning_view call reuses the same server and token", async () => {
  const { view, shutdown } = await setup();
  const first = await view({});
  const second = await view({ topic: TOPIC, part: "p1" });
  assert.equal(base(first), base(second));
  assert.equal(second.structuredContent.url, `${base(first)}${TOPIC}/p1`);
  await shutdown();
});

test("learning_view validates topic and part against plan.json", async () => {
  const { view, shutdown } = await setup();
  const badTopic = await view({ topic: "../etc" });
  assert.equal(badTopic.isError, true);
  assert.match(badTopic.content[0].text, /topic/);
  const missingPart = await view({ topic: TOPIC, part: "p9" });
  assert.equal(missingPart.isError, true);
  assert.match(missingPart.content[0].text, /p9/);
  await shutdown();
});

test("part page embeds the note with the video wired to the file route and the quiz without answer keys", async () => {
  const { view, shutdown } = await setup();
  const url = (await view({ topic: TOPIC, part: "p1" })).structuredContent.url;
  const page = await http(url);
  assert.equal(page.status, 200);
  const data = JSON.parse(page.body.match(/<script type="application\/json" id="view-data">([\s\S]*?)<\/script>/)[1]);
  assert.equal(data.kind, "part");
  assert.doesNotMatch(data.markdown, /^---/);
  assert.match(data.markdown, /<video controls preload="metadata" src="file\/explicaciones\/adjuntos\/Parte%201%20-%20Claves\.mp4">/);
  assert.deepEqual(data.quiz.questions.map((q) => q.id), ["q1", "q2"]);
  assert.equal(JSON.stringify(data.quiz).includes('"answer"'), false);
  assert.deepEqual(data.demos, ["file/explicaciones/demos/p1-claves.html"]);
  assert.deepEqual(data.video, { src: "explicaciones/adjuntos/Parte 1 - Claves.mp4", exists: true }, "every node carries its video control");
  assert.equal(data.app, undefined, "the interactive app is gone");
  const demo = await http(new URL(data.demos[0], url).href);
  assert.equal(demo.status, 200);
  assert.equal(demo.headers["content-security-policy"], "sandbox allow-scripts");
  assert.equal(data.answered, null);
  await shutdown();
});

test("an unwritten part is not served", async () => {
  const { view, shutdown } = await setup();
  const url = (await view({ topic: TOPIC })).structuredContent.url;
  const page = await http(`${url}/p2`);
  assert.equal(page.status, 404);
  await shutdown();
});

test("file route serves topic files with Range and refuses traversal and symlinks out of the topic", async () => {
  const { view, topic, root, shutdown } = await setup();
  const url = (await view({ topic: TOPIC })).structuredContent.url;
  const video = `${url}/file/explicaciones/adjuntos/Parte%201%20-%20Claves.mp4`;
  const full = await http(video);
  assert.equal(full.status, 200);
  assert.equal(full.headers["content-type"], "video/mp4");
  assert.equal(full.headers["accept-ranges"], "bytes");
  const ranged = await http(video, { headers: { range: "bytes=2-5" } });
  assert.equal(ranged.status, 206);
  assert.equal(ranged.body, "2345");
  assert.equal(ranged.headers["content-range"], "bytes 2-5/10");
  const traversal = await http(`${url}/file/..%2Fsecret.txt`);
  assert.equal(traversal.status, 404);
  symlinkSync(join(root, "secret.txt"), join(topic, "link.txt"));
  const link = await http(`${url}/file/link.txt`);
  assert.equal(link.status, 404);
  await shutdown();
});

test("plan.json part ids or slugs with path separators are never used as paths", async () => {
  const { view, topic, shutdown } = await setup();
  writeFileSync(
    join(topic, "plan.json"),
    JSON.stringify({ topic: "x", parts: [{ id: "../p1", title: "t", slug: "Claves" }, { id: "p3", title: "t", slug: "../../secret" }] }),
  );
  // Without the check, "Parte 2 - ../../secret.md" resolves to explicaciones/secret.md.
  mkdirSync(join(topic, "explicaciones", "Parte 2 - .."));
  writeFileSync(join(topic, "explicaciones", "secret.md"), "secret");
  assert.equal((await view({ topic: TOPIC, part: "../p1" })).isError, true);
  assert.equal((await view({ topic: TOPIC, part: "p3" })).isError, true);
  await shutdown();
});

test("the retired app route is gone and every part payload carries its video control", async () => {
  const { view, topic, shutdown } = await setup();
  writeFileSync(join(topic, "explicaciones", "Parte 2 - Joins.md"), "# Parte 2 — Joins\n");
  const result = await view({ topic: TOPIC, part: "p1" });
  assert.equal(result.structuredContent.appUrl, undefined);
  assert.doesNotMatch(result.content[0].text, /Aplicación interactiva/);
  assert.equal((await http(`${base(result)}${TOPIC}/p1/app`)).status, 404);
  assert.equal((await http(`${base(result)}${TOPIC}/p2/app`)).status, 404);
  assert.equal((await http(`${base(result)}${TOPIC}/..%2Fp1/app`)).status, 404);
  const page = await http(result.structuredContent.url);
  const data = JSON.parse(page.body.match(/id="view-data">([\s\S]*?)<\/script>/)[1]);
  assert.equal(data.app, undefined);
  assert.deepEqual(data.video, { src: "explicaciones/adjuntos/Parte 1 - Claves.mp4", exists: true });
  const second = await view({ topic: TOPIC, part: "p2" });
  const secondData = JSON.parse((await http(second.structuredContent.url)).body.match(/id="view-data">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(secondData.video, { src: "explicaciones/adjuntos/Parte 2 - Joins.mp4", exists: false }, "a node without an mp4 still offers the button");
  await shutdown();
});

test("a directory named like the video is not a video", async () => {
  const { view, topic, shutdown } = await setup();
  writeFileSync(join(topic, "explicaciones", "Parte 2 - Joins.md"), "# Parte 2 — Joins\n");
  mkdirSync(join(topic, "explicaciones", "adjuntos", "Parte 2 - Joins.mp4"), { recursive: true });
  const result = await view({ topic: TOPIC, part: "p2" });
  const data = JSON.parse((await http(result.structuredContent.url)).body.match(/id="view-data">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(data.video, { src: "explicaciones/adjuntos/Parte 2 - Joins.mp4", exists: false }, "a directory is not a file");
  await shutdown();
});

test("frameAncestors lets one loopback origin embed the pages; anything else is refused at registration", async () => {
  const { root } = makeRoot();
  const host = makeHost();
  registerBridge(host.api, { root, frameAncestors: ["http://127.0.0.1:5555"] });
  const result = await host.tools.get("learning_view").execute("x", { topic: TOPIC, part: "p1" }, undefined, undefined, { cwd: root });
  const page = await http(result.structuredContent.url);
  assert.match(page.headers["content-security-policy"], /frame-ancestors 'self' http:\/\/127\.0\.0\.1:5555(;|$)/);
  for (const handler of host.handlers.get("session_shutdown") ?? []) await handler({}, {});
  for (const bad of ["https://evil.example", "http://127.0.0.1:5555; script-src *", "*", "http://example.com:80"]) {
    assert.throws(() => registerBridge(makeHost().api, { root, frameAncestors: [bad] }), /frameAncestors/);
  }
});

test("a rich-page verdict survives a bridge restart and invalidates on page or gate changes", async () => {
  const { root, topic } = makeRoot();
  const pagePath = join(topic, "explicaciones", "Parte 1 - Claves.html");
  writeFileSync(pagePath, `${QUALIFYING_PAGE}\n<!-- RICH_SENTINEL -->`);
  const gate = fakeGate(root);
  const options = { gateToolPath: gate.tool, gateVerdictsFile: join(root, ".learning-cache", "gate-verdicts.json"), tokenSeed: "327-gate-cache" };
  const first = await openBridge(root, options);
  let result = await first.view({ topic: TOPIC, part: "p1" });
  assert.match((await http(result.structuredContent.url)).body, /RICH_SENTINEL/);
  assert.equal(gate.count(), 1);
  await first.shutdown();

  const restarted = await openBridge(root, options);
  result = await restarted.view({ topic: TOPIC, part: "p1" });
  assert.match((await http(result.structuredContent.url)).body, /RICH_SENTINEL/);
  assert.equal(gate.count(), 1, "a new bridge process reuses the disk verdict");

  writeFileSync(pagePath, `${QUALIFYING_PAGE}\n<!-- RICH_SENTINEL page edit -->`);
  result = await restarted.view({ topic: TOPIC, part: "p1" });
  assert.match((await http(result.structuredContent.url)).body, /RICH_SENTINEL/);
  assert.equal(gate.count(), 2, "changed page bytes are rechecked");

  writeFileSync(gate.dependency, "export const serves = true; // changed imported gate module\n");
  result = await restarted.view({ topic: TOPIC, part: "p1" });
  assert.match((await http(result.structuredContent.url)).body, /RICH_SENTINEL/);
  assert.equal(gate.count(), 3, "a changed imported gate module is rechecked");

  writeFileSync(gate.tool, `${readFileSync(gate.tool, "utf8")}\n// changed gate tool\n`);
  result = await restarted.view({ topic: TOPIC, part: "p1" });
  assert.match((await http(result.structuredContent.url)).body, /RICH_SENTINEL/);
  assert.equal(gate.count(), 4, "changed gate-tool bytes are rechecked");
  await restarted.shutdown();
});

test("a corrupt gate-verdict store is ignored and rewritten after a successful check", async () => {
  const { root, topic } = makeRoot();
  writeFileSync(join(topic, "explicaciones", "Parte 1 - Claves.html"), `${QUALIFYING_PAGE}\n<!-- RICH_SENTINEL -->`);
  const gate = fakeGate(root);
  const store = join(root, ".learning-cache", "gate-verdicts.json");
  mkdirSync(join(root, ".learning-cache"), { recursive: true });
  writeFileSync(store, "not json");
  const bridge = await openBridge(root, { gateToolPath: gate.tool, gateVerdictsFile: store });
  const result = await bridge.view({ topic: TOPIC, part: "p1" });
  assert.match((await http(result.structuredContent.url)).body, /RICH_SENTINEL/);
  assert.equal(gate.count(), 1, "the corrupt store is not trusted");
  assert.doesNotThrow(() => JSON.parse(readFileSync(store, "utf8")));
  await bridge.shutdown();
});

test("a slow rich-page gate neither blocks another route nor runs twice for concurrent requests", async () => {
  const { root, topic } = makeRoot();
  writeFileSync(join(topic, "explicaciones", "Parte 1 - Claves.html"), `${QUALIFYING_PAGE}\n<!-- RICH_SENTINEL -->`);
  const gate = fakeGate(root, { delayMs: 700 });
  const bridge = await openBridge(root, { gateToolPath: gate.tool, gateVerdictsFile: join(root, ".learning-cache", "gate-verdicts.json") });
  const result = await bridge.view({ topic: TOPIC, part: "p1" });
  const partRequests = [http(result.structuredContent.url), http(result.structuredContent.url)];
  const deadline = Date.now() + 1000;
  while (!existsSync(gate.started) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(existsSync(gate.started), "the injected slow gate began asynchronously");
  const started = Date.now();
  const topicPage = await http(`${result.structuredContent.base}${TOPIC}`);
  assert.equal(topicPage.status, 200);
  assert.ok(Date.now() - started < 300, "another bridge route answers while the gate is still running");
  const pages = await Promise.all(partRequests);
  assert.ok(pages.every(page => page.status === 200));
  assert.equal(gate.count(), 1, "concurrent requests share one gate process");
  await bridge.shutdown();
});

test("a rich page whose gate exits outside the documented contract is never served", async () => {
  const { root, topic } = makeRoot();
  writeFileSync(join(topic, "explicaciones", "Parte 1 - Claves.html"), `${QUALIFYING_PAGE}\n<!-- RICH_SENTINEL -->`);
  const gate = fakeGate(root, { serves: true, exitCode: 2 });
  const bridge = await openBridge(root, { gateToolPath: gate.tool, gateVerdictsFile: join(root, ".learning-cache", "gate-verdicts.json") });
  const result = await bridge.view({ topic: TOPIC, part: "p1" });
  const page = await http(result.structuredContent.url);
  assert.equal(page.status, 200);
  assert.doesNotMatch(page.body, /RICH_SENTINEL/, "an undocumented exit status cannot authorize a rich page");
  await bridge.shutdown();
});

test("a rich page with a failing cached verdict is never served", async () => {
  const { root, topic } = makeRoot();
  writeFileSync(join(topic, "explicaciones", "Parte 1 - Claves.html"), `${QUALIFYING_PAGE}\n<!-- RICH_SENTINEL -->`);
  const gate = fakeGate(root, { serves: false });
  const bridge = await openBridge(root, { gateToolPath: gate.tool, gateVerdictsFile: join(root, ".learning-cache", "gate-verdicts.json") });
  const result = await bridge.view({ topic: TOPIC, part: "p1" });
  const page = await http(result.structuredContent.url);
  assert.equal(page.status, 200);
  assert.doesNotMatch(page.body, /RICH_SENTINEL/, "the learner gets the note fallback, never the failing rich page");
  assert.equal(gate.count(), 1);
  await bridge.shutdown();
});

test("startup gates a captured page snapshot and the bridge refuses a later broken page", async () => {
  const { root, topic } = makeRoot();
  const pagePath = join(topic, "explicaciones", "Parte 1 - Claves.html");
  const original = `${QUALIFYING_PAGE}\n<!-- WARM_CHECKED_BYTES -->`;
  const gateToolPath = join(root, "warm-race-gate.mjs");
  const callCount = join(root, "warm-race-count.log");
  const started = join(root, "warm-race-started.log");
  const release = join(root, "warm-race-release.log");
  const checked = join(root, "warm-race-checked.log");
  writeFileSync(pagePath, original);
  writeFileSync(gateToolPath, [
    'import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";',
    `let count = 0; try { count = Number(readFileSync(${JSON.stringify(callCount)}, "utf8")); } catch {}`,
    "count += 1;",
    `writeFileSync(${JSON.stringify(callCount)}, String(count));`,
    `if (count === 1) { appendFileSync(${JSON.stringify(started)}, "start\\n"); while (!existsSync(${JSON.stringify(release)})) await new Promise(resolve => setTimeout(resolve, 10)); }`,
    "const page = readFileSync(process.argv[2], \"utf8\");",
    `appendFileSync(${JSON.stringify(checked)}, page.includes("BROKEN_WARM_BYTES") ? "broken\\n" : "original\\n");`,
    'console.log(JSON.stringify({ serves: count === 1 || !page.includes("BROKEN_WARM_BYTES") }));',
    "",
  ].join("\n"));
  const store = join(root, ".learning-cache", "gate-verdicts.json");
  const { warmGateVerdicts } = await import("./gate-verdicts.ts");
  const options = { root, gateToolPath, gateVerdictsFile: store };
  const warming = warmGateVerdicts(root, options);
  const deadline = Date.now() + 1000;
  while (!existsSync(started) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(existsSync(started), "the startup gate began after reading the page");
  writeFileSync(pagePath, `${QUALIFYING_PAGE}\n<!-- BROKEN_WARM_BYTES -->`);
  writeFileSync(release, "release");
  await warming;
  assert.equal(readFileSync(checked, "utf8"), "original\n", "the gate consumes the exact bytes whose hash warm-up stored");

  const bridge = await openBridge(root, { gateToolPath, gateVerdictsFile: store });
  const result = await bridge.view({ topic: TOPIC, part: "p1" });
  const page = await http(result.structuredContent.url);
  assert.equal(page.status, 200);
  assert.doesNotMatch(page.body, /BROKEN_WARM_BYTES/, "the bridge does not serve the swapped page under the warm-up PASS");
  assert.equal(readFileSync(checked, "utf8"), "original\nbroken\n", "the changed page is gated independently");
  await bridge.shutdown();
});

test("a page edited during its gate is served only from the bytes checked", async () => {
  const { root, topic } = makeRoot();
  const pagePath = join(topic, "explicaciones", "Parte 1 - Claves.html");
  const original = `${QUALIFYING_PAGE}\n<!-- CHECKED_BYTES -->`;
  const started = join(root, "gate-started.log");
  const release = join(root, "gate-release.log");
  const checked = join(root, "gate-checked.log");
  const gateToolPath = join(root, "blocking-explain-check.mjs");
  writeFileSync(pagePath, original);
  writeFileSync(gateToolPath, [
    'import { appendFileSync, existsSync, readFileSync } from "node:fs";',
    `appendFileSync(${JSON.stringify(started)}, "start\\n");`,
    `while (!existsSync(${JSON.stringify(release)})) await new Promise(resolve => setTimeout(resolve, 10));`,
    `appendFileSync(${JSON.stringify(checked)}, readFileSync(process.argv[2], "utf8").includes("CHECKED_BYTES") ? "checked\\n" : "broken\\n");`,
    'console.log(JSON.stringify({ serves: true }));',
    "",
  ].join("\n"));
  const bridge = await openBridge(root, { gateToolPath, gateVerdictsFile: join(root, ".learning-cache", "gate-verdicts.json") });
  const result = await bridge.view({ topic: TOPIC, part: "p1" });
  const response = http(result.structuredContent.url);
  const deadline = Date.now() + 1000;
  while (!existsSync(started) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(existsSync(started), "the gate reached the checked page snapshot");
  writeFileSync(pagePath, "<html><body>BROKEN_BYTES</body></html>");
  writeFileSync(release, "release");
  const page = await response;
  assert.equal(page.status, 200);
  assert.match(page.body, /CHECKED_BYTES/, "the response uses the bytes captured before the async gate");
  assert.doesNotMatch(page.body, /BROKEN_BYTES/);
  assert.equal(readFileSync(checked, "utf8"), "checked\n", "the gate inspected the same snapshot that the response serves");
  await bridge.shutdown();
});

test("a part's rich HTML page replaces the Markdown rendering, with the kit, the quiz API and the injected config", async () => {
  const { root, topic } = makeRoot();
  const kitDir = realpathSync(mkdtempSync(join(tmpdir(), "kit-")));
  writeFileSync(join(kitDir, "kit.js"), "console.log('kit');");
  writeFileSync(join(kitDir, "kit.css"), "body{}");
  mkdirSync(join(kitDir, "fonts"));
  writeFileSync(join(kitDir, "fonts", "atkinson-400.woff2"), "wOF2");
  writeFileSync(
    join(topic, "explicaciones", "Parte 1 - Claves.html"),
    QUALIFYING_PAGE,
  );
  const host = makeHost();
  const gate = fakeGate(root);
  registerBridge(host.api, { root, kitDir, frameAncestors: ["http://127.0.0.1:5555"], gateToolPath: gate.tool, gateVerdictsFile: join(root, ".learning-cache", "gate-verdicts.json") });
  const result = await host.tools.get("learning_view").execute("x", { topic: TOPIC, part: "p1" }, undefined, undefined, { cwd: root });
  const url = result.structuredContent.url;
  const prefix = new URL(result.structuredContent.base).pathname;
  const page = await http(url);
  assert.equal(page.status, 200);
  const csp = page.headers["content-security-policy"];
  assert.match(csp, /script-src 'self' https:\/\/cdn\.jsdelivr\.net 'unsafe-inline'/);
  assert.match(csp, /connect-src 'self'/);
  assert.match(csp, /frame-ancestors 'self' http:\/\/127\.0\.0\.1:5555/);
  // The theme boots before anything paints, ahead of the config the page reads.
  assert.match(page.body, /<head><script src="[^"]*\/kit\/theme\.js"><\/script><script>window\.LEARNING_BRIDGE = /);
  const config = JSON.parse(page.body.match(/<script>window\.LEARNING_BRIDGE = (.*?);<\/script>/)[1]);
  const styleEntry = (style) => {
    const name = `Parte 1 - Claves - ${style}.m4a`;
    return { style, name, exists: false, srt: name.replace(/\.m4a$/, ".srt"), srtExists: false };
  };
  assert.deepEqual(config, {
    submitUrl: `${prefix}submit`,
    quizUrl: `${prefix}api/quiz?topic=${TOPIC}&part=p1`,
    topic: TOPIC,
    part: "p1",
    video: "file/explicaciones/adjuntos/Parte%201%20-%20Claves.mp4",
    audio: {
      base: "file/explicaciones/adjuntos/audio/",
      styles: ["debate", "entrevista", "charla", "formal"].map(styleEntry),
    },
  });
  assert.match(page.body, /<h1>Parte 1 — El saludo inicial/);
  assert.match(page.body, /<lk-video><\/lk-video>/, "a rich page without the video control gets one");
  assert.match(page.body, /kit\/kit\.js/, "the injected control ships the kit assets");
  const video = await http(new URL(config.video, url).href, { method: "HEAD" });
  assert.equal(video.status, 200);
  const kit = await http(`${result.structuredContent.base}kit/kit.js`);
  assert.equal(kit.status, 200);
  assert.match(kit.headers["content-type"], /^text\/javascript/);
  assert.equal((await http(`${result.structuredContent.base}kit/nope.js`)).status, 404);
  assert.equal((await http(`${result.structuredContent.base}kit/..%2Fbridge.ts`)).status, 404);
  const font = await http(`${result.structuredContent.base}kit/fonts/atkinson-400.woff2`);
  assert.equal(font.status, 200);
  assert.match(font.headers["content-type"], /^font\/woff2/);
  // A demo page is served with `sandbox allow-scripts`, so it has the null origin and the
  // browser refuses the kit's fonts without this header: the page fell back to DejaVu.
  assert.equal(font.headers["access-control-allow-origin"], "*", "sandboxed demo pages need the font CORS header");
  assert.equal((await http(`${result.structuredContent.base}kit/fonts/..%2Fkit.css`)).status, 404);

  const quiz = JSON.parse((await http(`${result.structuredContent.base}api/quiz?topic=${TOPIC}&part=p1`)).body);
  assert.deepEqual(quiz.questions.map((q) => q.id), ["q1", "q2"]);
  assert.equal(JSON.stringify(quiz).includes('"answer"'), false);
  assert.equal(quiz.answered, null);
  assert.equal(quiz.verdicts, null);
  // #416: answers belong to the quiz they answer, so the answered state is produced the way a learner
  // produces it. A hand-written file without the fingerprint is stale by definition.
  const answeredOnce = await submit(result.structuredContent.base, {
    kind: "mini-quiz", topic: TOPIC, part: "p1",
    answers: { q1: shownLetter(quiz.questions[0], "B"), q2: shownLetter(quiz.questions[1], "A") },
    reasoning: why("q1", "q2"),
  });
  assert.equal(answeredOnce.status, 200, answeredOnce.body);
  const after = JSON.parse((await http(`${result.structuredContent.base}api/quiz?topic=${TOPIC}&part=p1`)).body);
  assert.deepEqual(after.answered[1], { id: "q2", chosen: shownLetter(quiz.questions[1], "A"), correct: shownLetter(quiz.questions[1], "B"), ok: false, ...why("q2").q2 });
  assert.equal((await http(`${result.structuredContent.base}api/quiz?topic=${TOPIC}&part=p9`)).status, 404);
  assert.equal((await http(`${result.structuredContent.base}api/quiz?topic=..&part=p1`)).status, 400);
  for (const handler of host.handlers.get("session_shutdown") ?? []) await handler({}, {});
});

test("a video control or kit asset named only inside a comment is still missing", async () => {
  const { root, topic } = makeRoot();
  const kitDir = realpathSync(mkdtempSync(join(tmpdir(), "kit-")));
  writeFileSync(join(kitDir, "kit.js"), "console.log('kit');");
  writeFileSync(join(kitDir, "kit.css"), "body{}");
  writeFileSync(
    join(topic, "explicaciones", "Parte 1 - Claves.html"),
    QUALIFYING_PAGE.replace('<script src="../kit/kit.js" defer></script>', '<!-- <script src="../kit/kit.js"></script> -->').replace('</main>', '<!-- <lk-video></lk-video> --></main>'),
  );
  const host = makeHost();
  const gate = fakeGate(root);
  registerBridge(host.api, { root, kitDir, gateToolPath: gate.tool, gateVerdictsFile: join(root, ".learning-cache", "gate-verdicts.json") });
  const result = await host.tools.get("learning_view").execute("x", { topic: TOPIC, part: "p1" }, undefined, undefined, { cwd: root });
  const page = await http(result.structuredContent.url);
  assert.equal(page.status, 200);
  const visible = page.body.replace(/<!--[\s\S]*?-->/g, "");
  assert.match(visible, /<lk-video><\/lk-video>/, "a control only inside a comment is still missing");
  assert.match(visible, /<script[^>]+kit\/kit\.js/, "assets only named inside a comment are still missing");
  for (const handler of host.handlers.get("session_shutdown") ?? []) await handler({}, {});
});

test("a kit asset named only inside a page script is still missing", async () => {
  const { root, topic } = makeRoot();
  const kitDir = realpathSync(mkdtempSync(join(tmpdir(), "kit-")));
  writeFileSync(join(kitDir, "kit.js"), "console.log('kit');");
  writeFileSync(join(kitDir, "kit.css"), "body{}");
  writeFileSync(
    join(topic, "explicaciones", "Parte 1 - Claves.html"),
    '<!doctype html><html lang="es"><head></head><body><h1>Rica</h1><script>const asset = "kit.js";</script></body></html>',
  );
  const host = makeHost();
  registerBridge(host.api, { root, kitDir });
  const result = await host.tools.get("learning_view").execute("x", { topic: TOPIC, part: "p1" }, undefined, undefined, { cwd: root });
  const page = await http(result.structuredContent.url);
  assert.equal(page.status, 200);
  assert.match(page.body, /<script[^>]+kit\/kit\.js/, "a script string is not a loaded asset");
  for (const handler of host.handlers.get("session_shutdown") ?? []) await handler({}, {});
});

// The docs promise that the part page polls the file after the request, the
// way the kit's lk-video does (a check now, then every 5 s while the page is open).
test("the part video control swaps the player in once the file exists", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { topic, view } = await setup();
  const video = join(topic, "explicaciones", "adjuntos", "Parte 1 - Claves.mp4");
  rmSync(video);
  const url = (await view({ topic: TOPIC, part: "p1" })).structuredContent.url;
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  await page.goto(url);
  await page.locator(".video-block button").click();
  writeFileSync(video, Buffer.from("0123456789"));
  const player = page.locator(".video-block video");
  // The written file is a placeholder, not decodable media: the promise is the
  // swap itself, so the player only has to be attached (an errored video can
  // have zero height even though it rendered).
  await player.waitFor({ state: "attached", timeout: 33000 });
  assert.match(await player.getAttribute("src"), /file\/explicaciones\/adjuntos\/Parte%201%20-%20Claves\.mp4$/);
});

// The same promise for audio: the row that does not exist yet becomes a player
// with its download once the tutor's file lands.
test("the part audio row swaps the player in once the file exists", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { topic, view } = await setup();
  const dir = join(topic, "explicaciones", "adjuntos", "audio");
  rmSync(dir, { recursive: true, force: true });
  const url = (await view({ topic: TOPIC, part: "p1" })).structuredContent.url;
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  await page.goto(url);
  const rows = page.locator(".audio-row");
  await rows.first().waitFor();
  assert.equal(await rows.count(), 4, "one row per style");
  await rows.first().locator("button").click();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "Parte 1 - Claves - debate.m4a"), Buffer.from("0123456789"));
  writeFileSync(join(dir, "Parte 1 - Claves - debate.srt"), "1\n00:00:00,000 --> 00:00:01,000\nhueco\n");
  const player = rows.first().locator("audio");
  await player.waitFor({ state: "attached", timeout: 33000 });
  const src = await player.getAttribute("src");
  assert.match(src, /file\/explicaciones\/adjuntos\/audio\/Parte%201%20-%20Claves%20-%20debate\.m4a$/);
  const download = rows.first().locator("a.audio-download");
  assert.equal(await download.getAttribute("href"), src);
  assert.equal(await download.getAttribute("download"), "Parte 1 - Claves - debate.m4a");
  assert.equal(await rows.first().locator("button").count(), 0, "the request becomes the player");
  const transcript = rows.first().locator("a.audio-srt");
  assert.equal(await transcript.getAttribute("download"), "Parte 1 - Claves - debate.srt");
  assert.match(await transcript.getAttribute("href"), /Parte%201%20-%20Claves%20-%20debate\.srt$/);
});

test("a video request reaches the chat as a fixed message", async () => {
  const { view, host, shutdown } = await setup();
  const url = base(await view({}));
  const res = await submit(url, { kind: "video", topic: TOPIC, part: "p1" });
  assert.equal(res.status, 200, res.body);
  assert.equal(
    host.sent[0].content,
    "[Vista HTML · sql-demo · p1 · video]\nLa persona pide el video de esta parte: prodúcelo con el pipeline de learnings-video (video-distill.md) y guárdalo en explicaciones/adjuntos/Parte 1 - Claves.mp4.",
  );
  assert.equal((await submit(url, { kind: "video", topic: TOPIC })).status, 400);
  assert.equal((await submit(url, { kind: "video", topic: TOPIC, part: "p1", text: "x" })).status, 400);
  assert.equal(host.sent.length, 1);
  await shutdown();
});

test("an audio request reaches the chat with the style and the path to deliver", async () => {
  const { view, host, shutdown } = await setup();
  const url = base(await view({}));
  const res = await submit(url, { kind: "audio", topic: TOPIC, part: "p1", style: "debate" });
  assert.equal(res.status, 200, res.body);
  assert.equal(
    host.sent[0].content,
    "[Vista HTML · sql-demo · p1 · audio · debate]\nLa persona pide el audio de esta parte en estilo debate: escríbelo y prodúcelo con el motor de audio (skill learnings-audio), con la spec en tools/audio/specs/sql-demo-p1-debate.json y la entrega en explicaciones/adjuntos/audio/Parte 1 - Claves - debate.m4a.",
  );
  assert.equal((await submit(url, { kind: "audio", topic: TOPIC, part: "p1", style: "podcast" })).status, 400);
  assert.equal((await submit(url, { kind: "audio", topic: TOPIC, part: "p1" })).status, 400);
  assert.equal((await submit(url, { kind: "audio", topic: TOPIC, style: "debate" })).status, 400);
  assert.equal((await submit(url, { kind: "audio", topic: TOPIC, part: "p1", style: "debate", text: "x" })).status, 400);
  assert.equal(host.sent.length, 1);
  await shutdown();
});

// The page offers all four ways to hear a part before any of them exists: the
// name of each file is fixed by the bridge, never guessed by the browser.
test("every part page carries one audio entry per style and serves the file once it exists", async () => {
  const { topic, view, shutdown } = await setup();
  const part = await view({ topic: TOPIC, part: "p1" });
  const url = part.structuredContent.url;
  const read = async () => {
    const page = await http(url);
    assert.equal(page.status, 200);
    const json = /<script type="application\/json" id="view-data">([\s\S]*?)<\/script>/.exec(page.body);
    assert.ok(json, "the part payload is embedded");
    return JSON.parse(json[1]);
  };
  const before = await read();
  assert.deepEqual(before.audio, {
    base: "file/explicaciones/adjuntos/audio/",
    styles: [
      { style: "debate", name: "Parte 1 - Claves - debate.m4a", exists: false, srt: "Parte 1 - Claves - debate.srt", srtExists: false },
      { style: "entrevista", name: "Parte 1 - Claves - entrevista.m4a", exists: false, srt: "Parte 1 - Claves - entrevista.srt", srtExists: false },
      { style: "charla", name: "Parte 1 - Claves - charla.m4a", exists: false, srt: "Parte 1 - Claves - charla.srt", srtExists: false },
      { style: "formal", name: "Parte 1 - Claves - formal.m4a", exists: false, srt: "Parte 1 - Claves - formal.srt", srtExists: false },
    ],
  });
  assert.equal(before.video.exists, true, "the video still reports itself");

  const dir = join(topic, "explicaciones", "adjuntos", "audio");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "Parte 1 - Claves - debate.m4a"), Buffer.from("0123456789"));
  writeFileSync(join(dir, "Parte 1 - Claves - debate.srt"), "1\n00:00:00,000 --> 00:00:01,000\nhueco\n");
  const after = await read();
  assert.equal(after.audio.styles[0].exists, true);
  assert.equal(after.audio.styles[0].srtExists, true, "the transcript is its own file");
  assert.equal(after.audio.styles[1].exists, false);
  assert.equal(after.audio.styles[1].srtExists, false);

  // The page's own directory is where its relative `file/...` URLs resolve.
  const pageDir = url.slice(0, url.lastIndexOf("/") + 1);
  const file = await http(`${pageDir}file/explicaciones/adjuntos/audio/Parte%201%20-%20Claves%20-%20debate.m4a`);
  assert.equal(file.status, 200);
  assert.match(file.headers["content-type"], /^audio\/mp4/);
  // The kit resolves its player and transcript from the payload alone, so the base
  // has to name the route itself: without `file/` every rich page 404s its audio.
  const own = await http(`${pageDir}${after.audio.base}${encodeURIComponent(after.audio.styles[0].name)}`);
  assert.equal(own.status, 200);
  assert.match(own.headers["content-type"], /^audio\/mp4/);
  const ownSrt = await http(`${pageDir}${after.audio.base}${encodeURIComponent(after.audio.styles[0].srt)}`);
  assert.equal(ownSrt.status, 200);
  assert.match(ownSrt.headers["content-type"], /^text\/plain/);
  await shutdown();
});

// #305: las reglas de autoría (summary, facts, ring) se miden al escribir una parte. Una página que el lector
// ya tenía sigue servida sin ellas: servir solo lee las reglas que no son de autoría.
test("a part's page that lacks only the authoring cues is still served", async () => {
  const { root, topic } = makeRoot();
  const kitDir = realpathSync(mkdtempSync(join(tmpdir(), "kit-")));
  writeFileSync(join(kitDir, "kit.js"), "console.log('kit');");
  writeFileSync(join(kitDir, "kit.css"), "body{}");
  mkdirSync(join(kitDir, "fonts"));
  writeFileSync(join(kitDir, "fonts", "atkinson-400.woff2"), "wOF2");
  const pagePath = join(topic, "explicaciones", "Parte 1 - Claves.html");
  // The page as #304 wrote it, before the cues: the clean fixture carries them now, so this copy keeps the old shape.
  writeFileSync(pagePath, readFileSync(join(import.meta.dirname, "..", "..", "tools", "register", "fixtures", "bench305", "tcp-handshake-sin-senales.html"), "utf8"));
  const host = makeHost();
  const gate = fakeGate(root, { ok: false, serves: true });
  registerBridge(host.api, { root, kitDir, frameAncestors: ["http://127.0.0.1:5555"], gateToolPath: gate.tool, gateVerdictsFile: join(root, ".learning-cache", "gate-verdicts.json") });
  // Closed like setup()'s bridge: here at the end, and through openServers if an assertion fails first.
  const shutdown = shutdownOf(host);
  openServers.push(shutdown);
  const result = await host.tools.get("learning_view").execute("x", { topic: TOPIC, part: "p1" }, undefined, undefined, { cwd: root });
  const page = await http(result.structuredContent.url);
  assert.equal(page.status, 200);
  assert.match(page.headers["content-security-policy"], /script-src 'self' https:\/\/cdn\.jsdelivr\.net 'unsafe-inline'/, "the learner gets the note instead of the page");
  await shutdown();
});

// #328: una página con una cerca de Markdown fuera de <pre> no se sirve: la regla `codigo-pagina` la rechaza
// y el lector recibe la nota.
test("a hand-built page with a raw Markdown fence is refused: the learner gets the note", async () => {
  // The real explain-check: setup()'s fake gate always serves, so the verdict has to come from the rule.
  const { topic, view, shutdown } = await setup({ gateToolPath: join(import.meta.dirname, "..", "..", "tools", "explain-check.mjs") });
  const pagePath = join(topic, "explicaciones", "Parte 1 - Claves.html");
  const fence = "<p>Para x = 184 ms, la distancia al centro:</p>\n\n```text\nz = (x - μ) / σ\nz = 2\n```\n";
  writeFileSync(pagePath, QUALIFYING_PAGE.replace("</body>", `${fence}</body>`));
  // The precondition: the code rule is what refuses the page. Otherwise this test proves nothing.
  const rep = JSON.parse(spawnSync(process.execPath, [join(import.meta.dirname, "..", "..", "tools", "explain-check.mjs"), pagePath, "--json"], { encoding: "utf8" }).stdout);
  assert.equal(rep.rows.find((r) => r.rule === "codigo-pagina")?.ok, false, "the fence passes the code rule: this test proves nothing");
  const served = await http((await view({ topic: TOPIC, part: "p1" })).structuredContent.url);
  assert.equal(served.status, 200);
  assert.doesNotMatch(served.headers["content-security-policy"], /script-src[^;]*'unsafe-inline'/, "the learner gets the note, not the tutor's page");
  assert.doesNotMatch(served.body, /Para x = 184 ms/, "the raw fence must not reach the learner");
  assert.match(served.body, /"kind":"part"/, "the note's reader answers");
  await shutdown();
});

test("a rich page that never heard of audio gets the control anyway", async () => {
  const { topic, view, shutdown } = await setup();
  writeFileSync(
    join(topic, "explicaciones", "Parte 1 - Claves.html"),
    QUALIFYING_PAGE,
  );
  const page = await http((await view({ topic: TOPIC, part: "p1" })).structuredContent.url);
  assert.equal(page.status, 200);
  assert.match(page.body, /<lk-audio><\/lk-audio>/);
  assert.match(page.body, /<lk-video><\/lk-video>/);
  assert.match(page.body, /kit\/kit\.js/);
  await shutdown();
});

test("a quick note is served with the view design, its embeds and no quiz", async () => {
  const { view, root, shutdown } = await setup();
  mkdirSync(join(root, "rapidos", "adjuntos"), { recursive: true });
  writeFileSync(join(root, "rapidos", "hash.md"), "---\ntipo: rapido\n---\n# Qué es un hash\n\n> [!video] Video\n> ![[hash.mp4]]\n");
  writeFileSync(join(root, "rapidos", "adjuntos", "hash.mp4"), "0123");
  const url = base(await view({}));
  const page = await http(`${url}rapidos/hash`);
  assert.equal(page.status, 200);
  const data = JSON.parse(page.body.match(/id="view-data">([\s\S]*?)<\/script>/)[1]);
  assert.equal(data.kind, "part");
  assert.equal(data.quiz, null);
  assert.match(data.markdown, /^# Qué es un hash/);
  assert.match(data.markdown, /<video controls preload="metadata" src="file\/adjuntos\/hash\.mp4">/);
  assert.equal((await http(`${url}rapidos/file/adjuntos/hash.mp4`)).status, 200);
  assert.equal((await http(`${url}rapidos/nope`)).status, 404);
  assert.equal((await http(`${url}rapidos/..%2Fsecret`)).status, 404);
  await shutdown();
});

test("session_shutdown closes the server", async () => {
  const { view, shutdown } = await setup();
  const url = (await view({})).structuredContent.url;
  await shutdown();
  await assert.rejects(http(url), /ECONNREFUSED/);
});

test("mini-quiz submit grades, stores the answers file and sends one follow-up chat message", async () => {
  const { view, topic, host, shutdown } = await setup();
  const url = base(await view({ topic: TOPIC, part: "p1" }));
  const [q1, q2] = await servedPart(url);
  const res = await submit(url, {
    kind: "mini-quiz",
    topic: TOPIC,
    part: "p1",
    answers: { q1: shownLetter(q1, "B"), q2: shownLetter(q2, "C") },
    reasoning: {
      ...why("q1"),
      q2: { razonamiento: "Pide qué error da Oracle. Pensé que C porque...\nlo vi en clase", confianza: "adivine" },
    },
    ownWords: "Una clave identifica una fila.",
  });
  assert.equal(res.status, 200, res.body);
  const body = JSON.parse(res.body);
  assert.deepEqual(body.results, [
    { id: "q1", chosen: shownLetter(q1, "B"), correct: shownLetter(q1, "B"), ok: true },
    { id: "q2", chosen: shownLetter(q2, "C"), correct: shownLetter(q2, "B"), ok: false },
  ]);
  assert.equal(body.score, "1/2");
  assert.deepEqual(storedAnswers(join(topic, "mini-quiz", "p1.answers.json")), {
    answers: { q1: "B", q2: "C" },
    razonamientos: {
      ...why("q1"),
      q2: { razonamiento: "Pide qué error da Oracle. Pensé que C porque...\nlo vi en clase", confianza: "adivine" },
    },
  });
  assert.equal(host.sent.length, 1);
  assert.deepEqual(host.sent[0].options, { deliverAs: "followUp" });
  const text = host.sent[0].content;
  assert.match(text, /^\[Vista HTML · sql-demo · p1 · mini-quiz\]/);
  assert.match(text, /mini-quiz\/p1\.answers\.json/);
  // The chat reads what the page showed: the letter the learner saw and its text, for the correct option too (#272).
  assert.ok(text.includes(`- q1: ${shownLetter(q1, "B")} «b» ✔\n  Pensamiento: pienso q1\n  Confianza: seguro\n`), text);
  assert.ok(text.includes(`- q2: ${shownLetter(q2, "C")} «c» ✘ (correcta: ${shownLetter(q2, "B")} «b»)\n  Pensamiento: Pide qué error da Oracle. Pensé que C porque...\n    lo vi en clase\n  Confianza: adiviné`), text);
  assert.match(text, /Vuelco con mis palabras:\n"""\nUna clave identifica una fila\.\n"""/);
  await shutdown();
});

test("a queued submit answers 202 at once and writes only after the topic ticket is free", async () => {
  const locks = createTopicLocks();
  const held = await locks.acquire(TOPIC);
  const { view, topic, host, shutdown } = await setup({ lockTopic: lockWithQueueFlag(locks) });
  const url = base(await view({ topic: TOPIC, part: "p1" }));
  const [q1, q2] = await servedPart(url);
  const answerFile = join(topic, "mini-quiz", "p1.answers.json");
  try {
    const started = Date.now();
    const response = await bounded(submit(url, {
      kind: "mini-quiz", topic: TOPIC, part: "p1",
      answers: { q1: shownLetter(q1, "B"), q2: shownLetter(q2, "C") },
      reasoning: why("q1", "q2"),
    }), 900, "a queued POST waited for the topic lock");
    assert.ok(Date.now() - started < 900, `the acknowledgement took ${Date.now() - started} ms`);
    assert.equal(response.status, 202, response.body);
    const ack = JSON.parse(response.body);
    assert.equal(ack.ok, true, response.body);
    assert.equal(ack.queued, true, response.body);
    assert.equal(existsSync(answerFile), false, "the answer file was written before the lock was owned");
    assert.equal(host.sent.length, 0, "the task was called before the lock was owned");

    held.release();
    await until(() => existsSync(answerFile) && host.sent.length === 1);
    assert.deepEqual(storedAnswers(answerFile), {
      answers: { q1: "B", q2: "C" }, razonamientos: why("q1", "q2"),
    });
    assert.match(host.sent[0].content, /mini-quiz\/p1\.answers\.json/);
  } finally {
    held.release();
    await shutdown();
  }
});

test("two queued submissions keep their order once the lock is free", async () => {
  const locks = createTopicLocks();
  const held = await locks.acquire(TOPIC);
  const { view, host, shutdown } = await setup({ lockTopic: lockWithQueueFlag(locks) });
  const url = base(await view({ topic: TOPIC, part: "p1" }));
  try {
    const first = await bounded(submit(url, { kind: "question", topic: TOPIC, part: "p1", text: "primera" }), 900, "the first POST waited for the lock");
    const second = await bounded(submit(url, { kind: "question", topic: TOPIC, part: "p1", text: "segunda" }), 900, "the second POST waited for the lock");
    assert.deepEqual([first.status, second.status], [202, 202]);
    assert.deepEqual([JSON.parse(first.body).queued, JSON.parse(second.body).queued], [true, true]);
    assert.equal(host.sent.length, 0);
    held.release();
    await until(() => host.sent.length === 2);
    assert.match(host.sent[0].content, /primera/);
    assert.match(host.sent[1].content, /segunda/);
  } finally {
    held.release();
    await shutdown();
  }
});

test("a queued submission outlives a client disconnect and still writes its answer file", async () => {
  const locks = createTopicLocks();
  const held = await locks.acquire(TOPIC);
  const { view, topic, host, shutdown } = await setup({ lockTopic: lockWithQueueFlag(locks) });
  const url = base(await view({ topic: TOPIC, part: "p1" }));
  const [q1, q2] = await servedPart(url);
  const answerFile = join(topic, "mini-quiz", "p1.answers.json");
  const payload = { kind: "mini-quiz", topic: TOPIC, part: "p1", answers: { q1: shownLetter(q1, "B"), q2: shownLetter(q2, "B") }, reasoning: why("q1", "q2") };
  try {
    const response = await bounded(submitThenDisconnect(url, payload), 900, "a queued POST waited for the lock");
    assert.equal(response.status, 202, response.body);
    assert.equal(JSON.parse(response.body).queued, true);
    held.release();
    await until(() => existsSync(answerFile) && host.sent.length === 1);
    assert.deepEqual(JSON.parse(readFileSync(answerFile, "utf8")).answers, { q1: "B", q2: "B" });
  } finally {
    held.release();
    await shutdown();
  }
});

// The standalone view's own handlers (app.js) and the kit elements it hosts must treat the
// bridge's 202 as an acknowledgement: no grade, no score, no invented delivery.
const ackQueued = (page) => page.route("**/submit", (route) => route.fulfill({
  status: 202, contentType: "application/json", body: JSON.stringify({ ok: true, queued: true }),
}));

test("the reader acknowledges a queued mini-quiz without drawing a verdict", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { view, shutdown } = await setup();
  const url = (await view({ topic: TOPIC, part: "p1" })).structuredContent.url;
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  await ackQueued(page);
  await page.goto(url);
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Enviar al tutor" }) });
  const fields = form.locator("fieldset.quiz-question");
  await fields.first().waitFor();
  for (const field of await fields.all()) {
    await field.locator("input[type=radio]").first().check();
    await field.locator(".confidence input").first().check();
  }
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/submit")),
    form.getByRole("button", { name: "Enviar al tutor" }).click(),
  ]);
  assert.equal(response.status(), 202, "the bridge queued the answer");
  await form.getByText(/En cola/).waitFor({ timeout: 3000 });
  assert.equal(await page.locator(".result, .reward").count(), 0, "the acknowledgement drew a grade");
  assert.equal(await form.locator(".error").count(), 0, "the acknowledgement was shown as an error");
  assert.equal(await form.locator("input:not([disabled]), textarea:not([disabled]), button:not([disabled])").count(), 0, "the quiz stayed open");
  await shutdown();
});

test("the reader acknowledges a queued quick checkpoint without a verdict", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { topic, view, shutdown } = await setup(LEARNER);
  writeFileSync(join(topic, "explicaciones", "Parte 1 - Claves.md"), CHECKPOINT_NOTE);
  const url = (await view({ topic: TOPIC, part: "p1" })).structuredContent.url;
  const [spec] = checkpointsOf(readerMarkdown((await http(url)).body));
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  await ackQueued(page);
  await page.goto(url);
  const card = page.locator("lk-quick-quiz").first();
  await card.locator("form").waitFor();
  await card.locator(`input[value="${shownIn(spec, "B")}"]`).check();
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/submit")),
    card.getByRole("button", { name: "Comprobar respuesta" }).click(),
  ]);
  assert.equal(response.status(), 202, "the bridge queued the answer");
  await card.locator(".lk-qq-result").getByText(/En cola/).waitFor({ timeout: 3000 });
  assert.equal(await card.locator(".lk-correct, .lk-error").count(), 0, "the acknowledgement drew a verdict");
  assert.equal(await card.locator("input:not([disabled]), button:not([disabled])").count(), 0, "the checkpoint stayed open");
  await shutdown();
});

test("a queued question is acknowledged without claiming it was delivered", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { view, shutdown } = await setup();
  const url = (await view({ topic: TOPIC, part: "p1" })).structuredContent.url;
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  await ackQueued(page);
  await page.goto(url);
  const form = page.locator("form.tutor");
  await form.locator("textarea").fill("¿Por qué la PK no admite NULL?");
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/submit")),
    form.getByRole("button", { name: "Enviar pregunta" }).click(),
  ]);
  assert.equal(response.status(), 202, "the bridge queued the question");
  const line = form.locator("p[role=status]");
  await line.getByText(/En cola/).waitFor({ timeout: 3000 });
  assert.equal(await line.textContent().then((text) => /Enviada al chat/.test(text)), false, "the question was not delivered yet");
  assert.equal(await form.locator(".error").count(), 0);
  await shutdown();
});

test("a queued code submission shows no invented tests or score", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { topic, view, shutdown } = await setup();
  codeFixture(topic);
  const url = (await view({ topic: TOPIC, part: "codigo/eco" })).structuredContent.url;
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  await ackQueued(page);
  await page.goto(url);
  await page.locator("textarea.code-editor").waitFor();
  const panel = page.locator(".code-results");
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/submit")),
    page.getByRole("button", { name: "Entregar al tutor" }).click(),
  ]);
  assert.equal(response.status(), 202, "the bridge queued the submission");
  await panel.getByText(/En cola/).waitFor({ timeout: 3000 });
  const text = await panel.textContent();
  assert.equal(/Resultado:|No se pudo ejecutar|Entrega guardada/.test(text), false, text);
  assert.equal(await panel.locator("h2, h3, pre, .correct, .error").count(), 0, "the acknowledgement drew test results");
  assert.equal(await page.getByRole("button", { name: "Entregar al tutor" }).isDisabled(), true, "the submission can be repeated");
  await shutdown();
});

test("a free topic still answers 200 with the finished body even with a topic lock", async () => {
  const locks = createTopicLocks();
  const { view, topic, host, shutdown } = await setup({ lockTopic: lockWithQueueFlag(locks) });
  const url = base(await view({ topic: TOPIC, part: "p1" }));
  const [q1, q2] = await servedPart(url);
  const res = await bounded(submit(url, {
    kind: "mini-quiz", topic: TOPIC, part: "p1",
    answers: { q1: shownLetter(q1, "B"), q2: shownLetter(q2, "C") }, reasoning: why("q1", "q2"),
  }), 900, "a free POST waited");
  assert.equal(res.status, 200, res.body);
  assert.equal(JSON.parse(res.body).queued, undefined, res.body);
  assert.equal(JSON.parse(res.body).score, "1/2");
  assert.equal(existsSync(join(topic, "mini-quiz", "p1.answers.json")), true);
  assert.equal(host.sent.length, 1);
  await shutdown();
});

test("a busy topic still refuses a foreign origin and a wrong token without queueing", async () => {
  const locks = createTopicLocks();
  const held = await locks.acquire(TOPIC);
  const { view, host, shutdown } = await setup({ lockTopic: lockWithQueueFlag(locks) });
  const url = base(await view({ topic: TOPIC, part: "p1" }));
  try {
    const foreign = await bounded(submit(url, { kind: "question", topic: TOPIC, text: "x" }, { origin: "http://evil.example" }), 900, "a refused POST waited for the lock");
    assert.equal(foreign.status, 403, foreign.body);
    const wrongToken = await bounded(http(`${new URL(url).origin}/${"0".repeat(64)}/submit`, {
      method: "POST", headers: { "content-type": "application/json", origin: new URL(url).origin },
      body: JSON.stringify({ kind: "question", topic: TOPIC, text: "x" }),
    }), 900, "a wrong-token POST waited for the lock");
    assert.equal(wrongToken.status, 404, wrongToken.body);
    assert.equal(host.sent.length, 0);
  } finally {
    held.release();
    await shutdown();
  }
});

// #272: a learner sees each question's options in an order of their own, relabelled A–E in that order, so the
// letter they pick is not always the tutor's. These helpers find the letter a page shows for a tutor's option by
// its text: the fixture's options are all different.
const TUTOR = { A: "a", B: "b", C: "c", D: "d", E: "No sé" };
const LEARNER = { tokenSeed: "ab".repeat(32) };
const shownLetter = (question, tutorLetter) => Object.keys(question.options).find((letter) => question.options[letter] === TUTOR[tutorLetter]);
const quizJson = async (url) => JSON.parse((await http(url)).body);
/** The questions of a part's mini-quiz, as the learner's page receives them. */
const servedPart = async (url, part = 'p1') => (await quizJson(`${url}api/quiz?topic=${TOPIC}&part=${part}`)).questions;
const pageData = (html) => JSON.parse(/<script type="application\/json" id="view-data">([\s\S]*?)<\/script>/.exec(html)[1]);

/** A second bridge over the same vault, as after a restart: the same root with the token its options derive. */
async function openBridge(root, options) {
  const host = makeHost();
  registerBridge(host.api, { root, ...options });
  const view = (params) => host.tools.get("learning_view").execute("call", params, undefined, undefined, { cwd: root });
  const shutdown = async () => {
    for (const handler of host.handlers.get("session_shutdown") ?? []) await handler({}, {});
  };
  openServers.push(shutdown);
  return { view, shutdown };
}

test("the quiz pages and API draw each question's options shuffled, «No sé» last, and never the key (#272)", async () => {
  const { view, shutdown } = await setup(LEARNER);
  const api = await quizJson(`${base(await view({ topic: TOPIC, part: "p1" }))}api/quiz?topic=${TOPIC}&part=p1`);
  const diagnosis = await view({ topic: TOPIC, part: "quiz" });
  const served = [...api.questions, ...pageData((await http(diagnosis.structuredContent.url)).body).quiz.questions];
  for (const q of served) {
    assert.deepEqual(Object.keys(q.options), ["A", "B", "C", "D", "E"]);
    assert.equal(q.options.E, "No sé", "«No sé» stays last");
    assert.deepEqual(Object.values(q.options).sort(), Object.values(TUTOR).sort(), "the options are the tutor's, in another order");
    assert.equal("answer" in q, false, "no answer key is served");
  }
  assert.ok(served.some((q) => Object.values(q.options).join("|") !== Object.values(TUTOR).join("|")), "some question is drawn in another order");
  assert.equal(JSON.stringify(api).includes('"answer"'), false);
  await shutdown();
});

test("a reload draws the same order, a restart with the same token draws it again, and another learner another (#272)", async () => {
  const { root, view, shutdown } = await setup(LEARNER);
  const quiz = async (bridge) => quizJson(`${base(await bridge.view({ topic: TOPIC, part: "p1" }))}api/quiz?topic=${TOPIC}&part=p1`);
  const first = await quiz({ view });
  assert.deepEqual(await quiz({ view }), first, "a reload shows the same order");
  await shutdown();
  const restarted = await openBridge(root, LEARNER);
  assert.deepEqual(await quiz(restarted), first, "a restart with the same token shows the same order");
  await restarted.shutdown();
  const other = await openBridge(root, { tokenSeed: "cd".repeat(32) });
  assert.notDeepEqual(await quiz(other), first, "another learner's token draws another order");
  await other.shutdown();
});

test("a mini-quiz answer is stored and graded in the tutor's letters and read back in the letters shown (#272)", async () => {
  const { view, topic, host, shutdown } = await setup(LEARNER);
  const url = base(await view({ topic: TOPIC, part: "p1" }));
  const { questions: [q1, q2] } = await quizJson(`${url}api/quiz?topic=${TOPIC}&part=p1`);
  const picks = { q1: shownLetter(q1, "B"), q2: shownLetter(q2, "C") };
  assert.notDeepEqual(picks, { q1: "B", q2: "C" }, "the learner sees other letters than the tutor's");
  const res = await submit(url, { kind: "mini-quiz", topic: TOPIC, part: "p1", answers: picks });
  assert.equal(res.status, 200, res.body);
  assert.deepEqual(JSON.parse(res.body).results, [
    { id: "q1", chosen: picks.q1, correct: shownLetter(q1, "B"), ok: true },
    { id: "q2", chosen: picks.q2, correct: shownLetter(q2, "B"), ok: false },
  ], "the results come in the letters shown");
  assert.deepEqual(JSON.parse(readFileSync(join(topic, "mini-quiz", "p1.answers.json"), "utf8")).answers, { q1: "B", q2: "C" }, "the file keeps the tutor's letters");
  assert.ok(host.sent[0].content.includes(`- q2: ${picks.q2} «c» ✘ (correcta: ${shownLetter(q2, "B")} «b»)`), host.sent[0].content);
  const after = await quizJson(`${url}api/quiz?topic=${TOPIC}&part=p1`);
  assert.deepEqual(after.answered.map(({ id, chosen, correct, ok }) => ({ id, chosen, correct, ok })), JSON.parse(res.body).results, "a reload shows the answers in the letters shown");
  await shutdown();
});

test("a diagnosis answer is stored in the tutor's letter and read back in the letter shown (#272)", async () => {
  const { view, topic, shutdown } = await setup(LEARNER);
  const diagnosis = await view({ topic: TOPIC, part: "quiz" });
  const { questions } = pageData((await http(diagnosis.structuredContent.url)).body).quiz;
  const d2 = questions.find((q) => q.id === "d2");
  // d1 is answered in the fixture already; d2 takes a letter the learner sees for another tutor letter.
  const tutorPick = ["A", "B", "C", "D"].find((letter) => shownLetter(d2, letter) !== letter);
  assert.ok(tutorPick, "d2 is drawn in another order");
  const expected = { id: "d2", chosen: shownLetter(d2, tutorPick), correct: shownLetter(d2, "B"), ok: tutorPick === "B" };
  const res = await submit(base(diagnosis), { kind: "diagnosis", topic: TOPIC, answers: { d2: expected.chosen } });
  assert.equal(res.status, 200, res.body);
  assert.deepEqual(JSON.parse(res.body).results, [expected]);
  assert.equal(JSON.parse(readFileSync(join(topic, "quiz.answers.json"), "utf8")).answers.d2, tutorPick, "the file keeps the tutor's letter");
  const reloaded = pageData((await http(diagnosis.structuredContent.url)).body).answered;
  assert.deepEqual(reloaded.find((r) => r.id === "d2"), expected, "the page reloads the letter the learner saw");
  await shutdown();
});

test("the question banks and the answer files are never served, whatever the file route is asked for (#272)", async () => {
  const { topic, view, shutdown } = await setup();
  const url = base(await view({ topic: TOPIC, part: "p1" }));
  writeFileSync(join(topic, "mini-quiz", "p1.answers.json"), JSON.stringify({ answers: { q1: "B" } }));
  assert.equal((await http(`${url}${TOPIC}/file/plan.json`)).status, 200, "the file route still serves topic files");
  for (const file of ["quiz.json", "mini-quiz/p1.json", "quiz.answers.json", "mini-quiz/p1.answers.json"]) {
    assert.equal((await http(`${url}${TOPIC}/file/${file}`)).status, 404, `${file} holds the keys or the tutor's own letters`);
  }
  await shutdown();
});

test("a symlinked practical bank stays hidden through both its lexical and resolved paths", async () => {
  const { topic, view, shutdown } = await setup();
  const banks = join(topic, "banks");
  mkdirSync(banks, { recursive: true });
  writeFileSync(join(banks, "p1.json"), JSON.stringify({ exercises: [
    { id: "modelo", enunciado: "Diseña un modelo", entregable: "Un diagrama", solucion: "BANK_SOLUTION_SECRET" },
  ] }));
  symlinkSync(banks, join(topic, "practica"), "dir");
  const url = base(await view({ topic: TOPIC, part: "p1" }));
  const quiz = await http(`${url}api/quiz?topic=${TOPIC}&part=p1`);
  assert.equal(quiz.status, 500);
  assert.doesNotMatch(quiz.body, /BANK_SOLUTION_SECRET/);
  const lexical = await http(`${url}${TOPIC}/file/practica/p1.json`);
  const resolvedPath = realpathSync(join(topic, "practica", "p1.json"));
  const resolvedRelative = relative(topic, resolvedPath).split(/[\\/]/).map(encodeURIComponent).join("/");
  const resolved = await http(`${url}${TOPIC}/file/${resolvedRelative}`);
  for (const response of [lexical, resolved]) {
    assert.equal(response.status, 404);
    assert.doesNotMatch(response.body, /BANK_SOLUTION_SECRET/);
  }
  await shutdown();
});

test("the reader draws the mini-quiz in the served order and answers with the letter it shows (#272)", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { view, topic, shutdown } = await setup(LEARNER);
  const result = await view({ topic: TOPIC, part: "p1" });
  const { questions: [q1, q2] } = await quizJson(`${base(result)}api/quiz?topic=${TOPIC}&part=p1`);
  const picks = { q1: shownLetter(q1, "B"), q2: shownLetter(q2, "C") };
  assert.notDeepEqual(picks, { q1: "B", q2: "C" }, "the learner sees other letters than the tutor's");
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  await page.goto(result.structuredContent.url);
  const fields = page.locator("fieldset.quiz-question");
  const options = (index) => page.locator(`input[type=radio][name="question-${index}"]`);
  assert.deepEqual(await options(0).evaluateAll((radios) => radios.map((radio) => radio.value)), Object.keys(q1.options), "the reader draws the letters in the served order");
  await page.locator(`input[type=radio][name="question-0"][value="${picks.q1}"]`).check();
  await page.locator(`input[type=radio][name="question-1"][value="${picks.q2}"]`).check();
  await page.getByRole("button", { name: "Enviar al tutor" }).click();
  await page.getByText("Indica en cada pregunta qué tan seguro estás: seguro, dudo o adiviné.").waitFor();
  for (const field of await fields.all()) await field.locator(".confidence input").first().check();
  const received = page.waitForResponse((response) => response.url().endsWith("/submit"), { timeout: 90_000 });
  await page.getByRole("button", { name: "Enviar al tutor" }).click();
  assert.equal((await received).status(), 200);
  assert.deepEqual(JSON.parse(readFileSync(join(topic, "mini-quiz", "p1.answers.json"), "utf8")).answers, { q1: "B", q2: "C" }, "the file keeps the tutor's letters");
  await shutdown();
});

// The reader's mini-quiz draws the code of a stem and of its pieza as code blocks, never as one run-on line (#332).
test('the mini-quiz draws the code of a stem and of its pieza as code blocks', { skip: !playwright && 'playwright not installed' }, async t => {
  const { topic, view, shutdown } = await setup();
  writeFileSync(join(topic, 'explicaciones', 'Parte 1 - Claves.html'), QUALIFYING_PAGE);
  const plsql = 'CREATE OR REPLACE PACKAGE PA_Reportes AS\n  PROCEDURE mostrar_cliente(p_id NUMBER);\nEND PA_Reportes;';
  mkdirSync(join(topic, 'mini-quiz'), { recursive: true });
  writeFileSync(join(topic, 'mini-quiz', 'p1.json'), JSON.stringify({ questions: [{ id: 'q1', enunciado: `¿Qué imprime el bloque?\n\`\`\`plsql\n${plsql}\n\`\`\``, pieza: { tipo: 'codigo', lenguaje: 'plsql', contenido: plsql }, options: { A: 'Lista los clientes.', B: 'Falla al compilar.', C: 'No imprime nada.', D: 'Entra en bucle.', E: 'No sé' }, answer: 'A' }] }));
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto((await view({ topic: TOPIC, part: 'p1' })).structuredContent.url);
  const question = page.locator('fieldset.lk-question').first();
  await question.waitFor();
  const blocks = question.locator('pre > code.language-plsql');
  await blocks.first().waitFor();
  assert.equal(await blocks.count(), 2, 'the fence of the stem and the pieza are both code blocks');
  assert.equal(await blocks.nth(0).textContent(), plsql, 'the stem keeps every line of the statement');
  assert.equal(await blocks.nth(1).textContent(), plsql, 'the pieza keeps every line of the statement');
  assert.match(await question.textContent(), /¿Qué imprime el bloque\?/, 'the sentence of the stem stays text');
  await shutdown();
});

// A part's exercises are the codigo/ ones whose "parte" names it. The mini-quiz shows each
// statement above its own answer box, and an answer reaches the tutor under its exercise (#253).
const quizQuestion = (id) => ({ id, enunciado: `Pregunta ${id}`, options: { A: "a", B: "b", C: "c", D: "d", E: "No sé" }, answer: "B" });

function linkedExercise(topic, id, { titulo, enunciado, parte }) {
  const dir = join(topic, "codigo", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "ejercicio.json"), JSON.stringify({ titulo, enunciado, lenguaje: "python", plantilla: "print(0)", parte, tests: [
    { nombre: "visible", entrada: "1 2\n", salida: "3\n" },
    { nombre: "secreto", entrada: "HIDDEN_SUM_41", salida: "HIDDEN_SUM_42", oculto: true },
  ] }));
}

function practicalFixture(topic, part = "p1") {
  mkdirSync(join(topic, "practica"), { recursive: true });
  writeFileSync(join(topic, "practica", `${part}.json`), JSON.stringify({ exercises: [
    { id: "modelo", enunciado: "Diseña un modelo relacional", entregable: "Un diagrama con sus claves", solucion: "SOLUTION_SECRET: cada tabla tiene una clave primaria" },
  ] }));
}

test("practical exercises are accepted and kept; their solutions appear only after mini-quiz submission", async () => {
  const { topic, view, host, shutdown } = await setup();
  practicalFixture(topic);
  const url = base(await view({ topic: TOPIC, part: "p1" }));
  const exerciseId = "practica/modelo";
  const before = await quizJson(`${url}api/quiz?topic=${TOPIC}&part=p1`);
  assert.deepEqual(before.exercises.find(({ id }) => id === exerciseId), {
    id: exerciseId,
    titulo: "Ejercicio práctico modelo",
    enunciado: "Diseña un modelo relacional",
    entregable: "Un diagrama con sus claves",
  });
  assert.doesNotMatch(JSON.stringify(before), /SOLUTION_SECRET/);
  const page = await http(`${url}${TOPIC}/p1`);
  assert.doesNotMatch(page.body, /SOLUTION_SECRET/);
  const source = await http(`${url}${TOPIC}/file/practica/p1.json`);
  assert.equal(source.status, 404);
  assert.doesNotMatch(source.body, /SOLUTION_SECRET/);

  const unknown = await submit(url, { kind: "mini-quiz", topic: TOPIC, part: "p1", answers: { q1: "B", q2: "B" }, exercises: { unknown: "respuesta" } });
  assert.equal(unknown.status, 400);
  assert.equal(existsSync(join(topic, "mini-quiz", "p1.answers.json")), false);
  const accepted = await submit(url, {
    kind: "mini-quiz", topic: TOPIC, part: "p1", answers: { q1: "B", q2: "B" },
    exercises: { [exerciseId]: "Uso una tabla por entidad" },
  });
  assert.equal(accepted.status, 200, accepted.body);
  assert.equal(JSON.parse(readFileSync(join(topic, "mini-quiz", "p1.answers.json"), "utf8")).exercises[exerciseId], "Uso una tabla por entidad");
  assert.match(host.sent[0].content, /practica\/modelo/);
  assert.match(host.sent[0].content, /Uso una tabla por entidad/);

  const after = await quizJson(`${url}api/quiz?topic=${TOPIC}&part=p1`);
  assert.equal(after.answeredExercises[exerciseId], "Uso una tabla por entidad");
  assert.equal(after.exercises.find(({ id }) => id === exerciseId).solucion, "SOLUTION_SECRET: cada tabla tiene una clave primaria");
  await shutdown();
});

test("the rich mini-quiz shows practical deliverables, keeps answers, and reveals solutions after submit and reload", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { topic, view, shutdown } = await setup();
  practicalFixture(topic);
  writeFileSync(join(topic, "explicaciones", "Parte 1 - Claves.html"), QUALIFYING_PAGE);
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto((await view({ topic: TOPIC, part: "p1" })).structuredContent.url);
  const exercise = page.locator("fieldset.lk-exercise").first();
  await exercise.waitFor();
  assert.match(await exercise.locator("legend").textContent(), /Diseña un modelo relacional/);
  assert.match(await exercise.textContent(), /Entregable: Un diagrama con sus claves/);
  assert.doesNotMatch(await exercise.textContent(), /SOLUTION_SECRET/);
  await exercise.locator("textarea").fill("Uso una tabla por entidad");
  for (const question of ["q1", "q2"]) await page.locator(`input[name="${question}"][value="B"]`).check();
  await page.getByRole("button", { name: "Enviar al tutor" }).click();
  await exercise.locator(".lk-exercise-solution").waitFor({ timeout: 90_000 });
  assert.match(await exercise.textContent(), /SOLUTION_SECRET: cada tabla tiene una clave primaria/);
  assert.equal(await exercise.locator("textarea").inputValue(), "Uso una tabla por entidad");

  await page.reload();
  const reloadedExercise = page.locator("fieldset.lk-exercise").first();
  await reloadedExercise.locator(".lk-exercise-solution").waitFor();
  assert.equal(await reloadedExercise.locator("textarea").inputValue(), "Uso una tabla por entidad");
  assert.match(await reloadedExercise.textContent(), /SOLUTION_SECRET: cada tabla tiene una clave primaria/);
  await shutdown();
});

test("the mini-quiz lists the code exercises linked to its part, with their statements and no hidden data", async () => {
  const { topic, view, shutdown } = await setup();
  codeFixture(topic);
  linkedExercise(topic, "suma", { titulo: "Suma", enunciado: "Suma dos enteros", parte: "p1" });
  writeFileSync(join(topic, "mini-quiz", "p2.json"), JSON.stringify({ questions: [quizQuestion("q1")] }));
  const url = base(await view({ topic: TOPIC, part: "p1" }));
  const mine = await http(`${url}api/quiz?topic=${TOPIC}&part=p1`);
  // The language is public (the reader names it and marks the answer box as code, #334); the tests and the paths are not.
  assert.deepEqual(JSON.parse(mine.body).exercises, [
    { id: "eco", titulo: "Eco", enunciado: "Repite la entrada", lenguaje: "python" },
    { id: "suma", titulo: "Suma", enunciado: "Suma dos enteros", lenguaje: "python" },
  ]);
  assert.doesNotMatch(mine.body, /HIDDEN_/);
  // A part with no exercises of its own gets an empty list, never another part's exercises.
  assert.deepEqual(JSON.parse((await http(`${url}api/quiz?topic=${TOPIC}&part=p2`)).body).exercises, []);
  await shutdown();
});

test("mini-quiz exercise answers are refused unless they name an exercise of their own part", async () => {
  const { topic, view, shutdown } = await setup();
  codeFixture(topic);
  writeFileSync(join(topic, "mini-quiz", "p2.json"), JSON.stringify({ questions: [quizQuestion("q1")] }));
  const url = base(await view({ topic: TOPIC, part: "p1" }));
  const answers = { q1: "B", q2: "C" };
  for (const exercises of ["SELECT * FROM t;", { nope: "x" }, { eco: 7 }]) {
    const res = await submit(url, { kind: "mini-quiz", topic: TOPIC, part: "p1", answers, exercises });
    assert.equal(res.status, 400, JSON.stringify(exercises));
  }
  assert.equal(existsSync(join(topic, "mini-quiz", "p1.answers.json")), false, "a refused submission records nothing");
  // Part p2 has no exercise, so naming p1's exercise there is refused too.
  const other = await submit(url, { kind: "mini-quiz", topic: TOPIC, part: "p2", answers: { q1: "B" }, exercises: { eco: "x" } });
  assert.equal(other.status, 400);
  await shutdown();
});

test("mini-quiz exercise answers reach the tutor labelled by their exercise", async () => {
  const { topic, view, host, shutdown } = await setup();
  codeFixture(topic);
  linkedExercise(topic, "suma", { titulo: "Suma", enunciado: "Suma dos enteros\nen una línea", parte: "p1" });
  const url = base(await view({ topic: TOPIC, part: "p1" }));
  const res = await submit(url, { kind: "mini-quiz", topic: TOPIC, part: "p1", answers: { q1: "B", q2: "C" }, exercises: { suma: "print(1 + 2)", eco: "   " } });
  assert.equal(res.status, 200, res.body);
  assert.equal(host.sent.length, 1);
  // Only the answered exercise is labelled: a blank box is not an answer.
  assert.match(host.sent[0].content, /\nEjercicios:\n2\. Suma \(suma\): Suma dos enteros\n    en una línea\n"""\nprint\(1 \+ 2\)\n"""/);
  assert.doesNotMatch(host.sent[0].content, /Repite la entrada/);
  await shutdown();
});

test("the reader's mini-quiz draws each exercise statement above its own box, and sends each answer labelled", { skip: !playwright && 'playwright not installed' }, async (t) => {
  const { topic, view, host, shutdown } = await setup();
  codeFixture(topic);
  linkedExercise(topic, "suma", { titulo: "Suma", enunciado: "Suma dos enteros", parte: "p1" });
  writeFileSync(join(topic, "explicaciones", "Parte 2 - Joins.md"), "---\ntipo: explicacion\n---\n# Parte 2 — Joins\n\nUn join une dos tablas.\n");
  writeFileSync(join(topic, "mini-quiz", "p2.json"), JSON.stringify({ questions: [quizQuestion("q1")] }));
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  await page.goto((await view({ topic: TOPIC, part: "p1" })).structuredContent.url);
  const boxes = page.locator("fieldset.exercise-box");
  assert.deepEqual(await boxes.locator("legend").allTextContents(), ["1. Repite la entrada", "2. Suma dos enteros"]);
  assert.equal(await boxes.locator("textarea").count(), 2);
  await page.locator('input[name="question-0"][value="B"]').check();
  await page.locator('input[name="question-1"][value="B"]').check();
  await page.locator('input[name="confidence-0"][value="seguro"]').check();
  await page.locator('input[name="confidence-1"][value="seguro"]').check();
  await boxes.nth(1).locator("textarea").fill("print(1 + 2)");
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/submit"), { timeout: 90_000 }),
    page.getByRole("button", { name: "Enviar al tutor" }).click(),
  ]);
  assert.equal(response.status(), 200);
  assert.match(host.sent[0].content, /\nEjercicios:\n2\. Suma \(suma\): Suma dos enteros\n"""\nprint\(1 \+ 2\)\n"""/);
  await page.goto((await view({ topic: TOPIC, part: "p2" })).structuredContent.url);
  assert.equal(await page.locator("fieldset.exercise-box").count(), 0, "a part without exercises draws no box");
  assert.equal(await page.getByText("Ejercicios (código o respuesta)").count(), 0);
  await shutdown();
});

test("the Markdown part page shows practical deliverables, keeps answers, and reveals solutions after submit and reload", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { topic, view, shutdown } = await setup();
  practicalFixture(topic);
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto((await view({ topic: TOPIC, part: "p1" })).structuredContent.url);
  const exercise = page.locator("fieldset.exercise-box").filter({ hasText: "Diseña un modelo relacional" });
  await exercise.waitFor();
  assert.match(await exercise.locator("legend").textContent(), /Diseña un modelo relacional/);
  assert.match(await exercise.textContent(), /Entregable: Un diagrama con sus claves/);
  assert.doesNotMatch(await exercise.textContent(), /SOLUTION_SECRET/);
  await exercise.locator("textarea").fill("Uso una tabla por entidad");
  for (const [index] of ["q1", "q2"].entries()) {
    await page.locator(`input[name="question-${index}"][value="B"]`).check();
    await page.locator(`input[name="confidence-${index}"][value="seguro"]`).check();
  }
  const response = page.waitForResponse((res) => res.url().endsWith("/submit"), { timeout: 90_000 });
  await page.getByRole("button", { name: "Enviar al tutor" }).click();
  assert.equal((await response).status(), 200);
  await exercise.locator(".exercise-solution").waitFor({ timeout: 90_000 });
  assert.match(await exercise.textContent(), /SOLUTION_SECRET: cada tabla tiene una clave primaria/);
  assert.equal(await exercise.locator("textarea").inputValue(), "Uso una tabla por entidad");

  await page.reload();
  const reloadedExercise = page.locator("fieldset.exercise-box").filter({ hasText: "Diseña un modelo relacional" });
  await reloadedExercise.locator(".exercise-solution").waitFor();
  assert.equal(await reloadedExercise.locator("textarea").inputValue(), "Uso una tabla por entidad");
  assert.match(await reloadedExercise.textContent(), /SOLUTION_SECRET: cada tabla tiene una clave primaria/);
  await shutdown();
});

test("reasoning written by the old two-prompt form still submits and is normalized", async () => {
  const { view, topic, host, shutdown } = await setup();
  const url = base(await view({ topic: TOPIC, part: "p1" }));
  const res = await submit(url, {
    kind: "mini-quiz",
    topic: TOPIC,
    part: "p1",
    answers: { q1: "B", q2: "B" },
    reasoning: {
      q1: { entendi: "primer", porque: "segundo", confianza: "dudo" },
      q2: { entendi: "otra", porque: "razón", confianza: "seguro" },
    },
  });
  assert.equal(res.status, 200, res.body);
  assert.deepEqual(JSON.parse(readFileSync(join(topic, "mini-quiz", "p1.answers.json"), "utf8")).razonamientos, {
    q1: { razonamiento: "primer\n\nsegundo", confianza: "dudo" },
    q2: { razonamiento: "otra\n\nrazón", confianza: "seguro" },
  });
  assert.match(host.sent[0].content, /Pensamiento: primer\n    \n    segundo/);
  await shutdown();
});

test("an already answered mini-quiz is refused with 409 and leaves the file and chat unchanged", async () => {
  const { view, topic, host, shutdown } = await setup();
  const url = base(await view({}));
  const file = join(topic, "mini-quiz", "p1.answers.json");
  // Answered the way a learner answers (#416): the file carries the quiz it answers, and only then is a
  // second answer a second answer.
  const quiz = JSON.parse((await http(`${url}api/quiz?topic=${TOPIC}&part=p1`)).body);
  const first = await submit(url, { kind: "mini-quiz", topic: TOPIC, part: "p1", answers: { q1: shownLetter(quiz.questions[0], "A"), q2: shownLetter(quiz.questions[1], "A") } });
  assert.equal(first.status, 200, first.body);
  const stored = readFileSync(file, "utf8");
  const res = await submit(url, { kind: "mini-quiz", topic: TOPIC, part: "p1", answers: { q1: "B", q2: "B" }, reasoning: why("q1", "q2") });
  assert.equal(res.status, 409);
  assert.equal(readFileSync(file, "utf8"), stored, "the refused answer changed nothing");
  assert.equal(host.sent.length, 1, "only the accepted answer reached the tutor");
  await shutdown();
});

// N3: a submission the turn lock refuses must not have run or saved anything.
test("a code submission refused by the turn lock runs nothing and leaves no file", async (t) => {
  // A real judge run, with an image that is on this machine (no digest pin needed for a test).
  if (spawnSync("docker", ["image", "inspect", "python:3.12-slim"]).status !== 0) return t.skip("python:3.12-slim is not installed");
  const runnersFile = join(mkdtempSync(join(tmpdir(), "runners-")), "runners.json");
  writeFileSync(runnersFile, JSON.stringify({ python: { image: "python:3.12-slim", file: "main.py", run: "python3 main.py" } }));
  let checks = 0;
  // The lock is free when the answer arrives and taken by the time the code has run.
  const { topic, host, view, shutdown } = await setup({ runnersFile, refuseTurn: () => (++checks >= 2 ? "El tutor está trabajando; espera a que termine." : null) });
  mkdirSync(join(topic, "codigo", "eco"), { recursive: true });
  writeFileSync(join(topic, "codigo", "eco", "ejercicio.json"), JSON.stringify({
    titulo: "Eco", enunciado: "Repite la entrada", lenguaje: "python",
    tests: [{ nombre: "eco", entrada: "hola\n", salida: "hola\n" }],
  }));
  const url = base(await view({}));
  const res = await submit(url, { kind: "code", topic: TOPIC, exercise: "eco", code: "print(input())" });
  assert.equal(res.status, 409, res.body);
  assert.match(JSON.parse(res.body).error, /El tutor está trabajando/);
  assert.equal(existsSync(join(topic, "codigo", "eco", "entregas")), false, "a refused submission leaves no file");
  assert.equal(host.sent.length, 0, "and the tutor is never asked");
  await shutdown();
});

// N4: only the refusals that saved something tell the learner to reload the page.
test("only the refusals that saved something advise a reload", async () => {
  let checks = 0;
  // The first answer is accepted (check 1), the second is the already-answered refusal (check 2) and the
  // locked question is refused (check 3): the turn lock must not mask the message each one carries.
  const { view, shutdown } = await setup({ refuseTurn: () => (++checks >= 3 ? "El tutor está trabajando; espera a que termine." : null) });
  const url = base(await view({}));
  // The quiz is already answered: something is saved, so the page is worth reloading.
  // Answered for real first: the file then names the quiz it answers (#416).
  const quiz = JSON.parse((await http(`${url}api/quiz?topic=${TOPIC}&part=p1`)).body);
  const first = await submit(url, { kind: "mini-quiz", topic: TOPIC, part: "p1", answers: { q1: shownLetter(quiz.questions[0], "A"), q2: shownLetter(quiz.questions[1], "A") } });
  assert.equal(first.status, 200, first.body);
  const answered = await submit(url, { kind: "mini-quiz", topic: TOPIC, part: "p1", answers: { q1: "B", q2: "B" }, reasoning: why("q1", "q2") });
  assert.equal(answered.status, 409, answered.body);
  const saved = JSON.parse(answered.body).error;
  assert.match(saved, /Ya respondiste/, "the refusal says what happened");
  assert.match(saved, /Recarga la página para ver las respuestas guardadas/);
  // The turn lock saved nothing: no reload advice.
  const locked = await submit(url, { kind: "question", topic: TOPIC, part: "p1", text: "¿Y esto?" });
  assert.equal(locked.status, 409, locked.body);
  const message = JSON.parse(locked.body).error;
  assert.match(message, /El tutor está trabajando/);
  assert.doesNotMatch(message, /Recarga la página/);
  await shutdown();
});

// N4: the page shows exactly the bridge's message. Only a submission that stored something
// advises a reload, and that advice is the bridge's, not the page's.
test('a refused submission shows the bridge message, with no reload advice', { skip: !playwright && 'playwright not installed' }, async (t) => {
  const { view } = await setup({ refuseTurn: () => 'El tutor está trabajando; espera a que termine.' });
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  const result = await view({ topic: TOPIC, part: 'p1' });
  await page.goto(base(result));
  await page.evaluate((url) => {
    const frame = document.createElement('iframe');
    frame.src = url;
    frame.style.cssText = 'width:1000px;height:2000px';
    document.body.append(frame);
  }, result.structuredContent.url);
  const frame = page.frameLocator('iframe');
  const fields = frame.locator('fieldset.quiz-question');
  await fields.first().waitFor();
  for (const field of await fields.all()) {
    await field.locator('input[type=radio]').first().check();
    if (await field.locator('.confidence').isVisible()) await field.locator('.confidence input').first().check();
  }
  await frame.getByRole('button', { name: 'Enviar al tutor' }).click();
  await frame.getByText(/El tutor está trabajando/).waitFor({ timeout: 90_000 });
  const shown = await frame.locator('body').innerText();
  assert.doesNotMatch(shown, /Recarga la página/, 'the turn lock stored nothing: no reload advice');
});

test("the part page reports recorded answers with their grading once the quiz is answered", async () => {
  const { view, shutdown } = await setup();
  // #416: the page reports the grading of answers that answer this quiz, so they are submitted here.
  const url = base(await view({ topic: TOPIC, part: "p1" }));
  const quiz = JSON.parse((await http(`${url}api/quiz?topic=${TOPIC}&part=p1`)).body);
  const sent = await submit(url, {
    kind: "mini-quiz", topic: TOPIC, part: "p1",
    answers: { q1: shownLetter(quiz.questions[0], "B"), q2: shownLetter(quiz.questions[1], "A") },
    reasoning: why("q2"),
  });
  assert.equal(sent.status, 200, sent.body);
  const page = await http((await view({ topic: TOPIC, part: "p1" })).structuredContent.url);
  const data = JSON.parse(page.body.match(/id="view-data">([\s\S]*?)<\/script>/)[1]);
  const [q1, q2] = data.quiz.questions;
  assert.deepEqual(data.answered, [
    { id: "q1", chosen: shownLetter(q1, "B"), correct: shownLetter(q1, "B"), ok: true },
    { id: "q2", chosen: shownLetter(q2, "A"), correct: shownLetter(q2, "B"), ok: false, razonamiento: "pienso q2", confianza: "seguro" },
  ]);
  assert.equal(data.verdicts, null);
  await shutdown();
});

test("diagnosis submit adds only new ids of the current round and keeps recorded answers", async () => {
  const { view, topic, host, shutdown } = await setup();
  const url = base(await view({ topic: TOPIC, part: "quiz" }));
  const page = await http(`${url}${TOPIC}/quiz`);
  const data = JSON.parse(page.body.match(/id="view-data">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(data.quiz.questions.map((q) => q.id), ["d1", "d2", "d3"]);
  const [d1, , d3] = data.quiz.questions;
  assert.deepEqual(data.answered, [{ id: "d1", chosen: shownLetter(d1, "B"), correct: shownLetter(d1, "B"), ok: true }]);
  const res = await submit(url, { kind: "diagnosis", topic: TOPIC, answers: { d2: "E" }, reasoning: why("d2") });
  assert.equal(res.status, 200, res.body);
  assert.deepEqual(JSON.parse(readFileSync(join(topic, "quiz.answers.json"), "utf8")), {
    answers: { d1: "B", d2: "E" },
    razonamientos: why("d2"),
  });
  assert.match(host.sent[0].content, /^\[Vista HTML · sql-demo · diagnóstico\]/);
  const again = await submit(url, { kind: "diagnosis", topic: TOPIC, answers: { d1: "A" }, reasoning: why("d1") });
  assert.equal(again.status, 409);
  const third = await submit(url, { kind: "diagnosis", topic: TOPIC, answers: { d3: shownLetter(d3, "A") }, reasoning: why("d3") });
  assert.equal(third.status, 200);
  assert.deepEqual(JSON.parse(readFileSync(join(topic, "quiz.answers.json"), "utf8")), {
    answers: { d1: "B", d2: "E", d3: "A" },
    razonamientos: why("d2", "d3"),
  });
  host.sent.pop();
  assert.equal(host.sent.length, 1);
  await shutdown();
});

test("part and diagnosis pages show the tutor's concept verdicts once recorded", async () => {
  const { view, topic, shutdown } = await setup();
  const verdicts = [
    { codigo: "1.1", estado: "claro", pregunta: "q1", evidencia: "pienso q1" },
    { codigo: "1.2", estado: "laguna", pregunta: "q2", evidencia: "pienso q2" },
  ];
  mkdirSync(join(topic, "feedback"));
  writeFileSync(join(topic, "feedback", "p1.json"), JSON.stringify({ partId: "p1", difficultyDetected: true, conceptos: verdicts }));
  writeFileSync(join(topic, "diagnostico-conceptos.json"), JSON.stringify({ conceptos: verdicts.slice(1) }));
  const url = base(await view({}));
  const part = await http(`${url}${TOPIC}/p1`);
  assert.deepEqual(JSON.parse(part.body.match(/id="view-data">([\s\S]*?)<\/script>/)[1]).verdicts, verdicts);
  const diagnosis = await http(`${url}${TOPIC}/quiz`);
  assert.deepEqual(JSON.parse(diagnosis.body.match(/id="view-data">([\s\S]*?)<\/script>/)[1]).verdicts, verdicts.slice(1));
  await shutdown();
});

test("a question to the tutor is sent with its context and writes no file", async () => {
  const { view, topic, host, shutdown } = await setup();
  const url = base(await view({}));
  const res = await submit(url, { kind: "question", topic: TOPIC, part: "p1", text: "¿Por qué la PK no admite NULL?", demo: "p1-claves.html" });
  assert.equal(res.status, 200, res.body);
  assert.equal(
    host.sent[0].content,
    '[Vista HTML · sql-demo · p1 · pregunta · demo p1-claves.html]\nPregunta de la persona:\n"""\n¿Por qué la PK no admite NULL?\n"""',
  );
  assert.equal(existsSync(join(topic, "mini-quiz", "p1.answers.json")), false);
  await shutdown();
});

// #276: an inline checkpoint's key stays with the bridge. The page draws its options in the learner's order with no
// answer and no explanation; the answer is graded on the server, as the mini-quiz is (#272).
const CHECKPOINTS = [
  { pregunta: "¿Qué identifica una clave?", correcta: "B", explicacion: "La clave identifica cada fila." },
  { pregunta: "¿Qué apunta una clave foránea?", correcta: "C", explicacion: "Apunta a la clave de otra tabla." },
];
const checkpointBlock = ({ pregunta, correcta, explicacion }) =>
  `<lk-quick-quiz point="1. Por qué existe" tag="conceptual">\n<script type="application/json">\n${JSON.stringify({ pregunta, opciones: TUTOR, correcta, explicacion })}\n</script>\n</lk-quick-quiz>`;
const CHECKPOINT_NOTE = `# Parte 1 — Claves\n\nUna **clave** identifica.\n\n${CHECKPOINTS.map(checkpointBlock).join("\n\n")}\n`;
/** The checkpoints a page carries, each as its element serves its JSON. */
const checkpointsOf = (text) =>
  [...text.matchAll(/<lk-quick-quiz\b[^>]*>\s*<script type="application\/json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
/** The Markdown a reader page carries, JSON-escaped in its view data. */
const readerMarkdown = (html) => pageData(html).markdown;
/** The letter a learner sees for one of the tutor's, in a served checkpoint. */
const shownIn = (spec, tutorLetter) => shownLetter({ options: spec.opciones }, tutorLetter);

test("a quick checkpoint's key never reaches the reader or the file route (#276)", async () => {
  const { topic, view, shutdown } = await setup(LEARNER);
  writeFileSync(join(topic, "explicaciones", "Parte 1 - Claves.md"), CHECKPOINT_NOTE);
  const result = await view({ topic: TOPIC, part: "p1" });
  const reader = await http(result.structuredContent.url);
  assert.equal(reader.status, 200, reader.body);
  const served = checkpointsOf(readerMarkdown(reader.body));
  assert.equal(served.length, CHECKPOINTS.length, "every checkpoint is drawn");
  for (const spec of served) assert.deepEqual(Object.keys(spec).sort(), ["id", "opciones", "pregunta"], "only the question reaches the page");
  for (const text of ['"correcta"', '"explicacion"', "identifica cada fila", "Apunta a la clave"]) {
    assert.equal(reader.body.includes(text), false, `the page carries «${text}»`);
  }
  const file = await http(`${base(result)}${TOPIC}/file/explicaciones/Parte%201%20-%20Claves.md`);
  assert.equal(file.status, 404, "the note is not served raw: its key is in the file");
  await shutdown();
});

test("a quick checkpoint's options come in the learner's order, «No sé» last, stable on reload and per learner (#276)", async () => {
  const { root, topic, view, shutdown } = await setup(LEARNER);
  writeFileSync(join(topic, "explicaciones", "Parte 1 - Claves.md"), CHECKPOINT_NOTE);
  const draw = async (bridge) => checkpointsOf(readerMarkdown((await http((await bridge.view({ topic: TOPIC, part: "p1" })).structuredContent.url)).body));
  const first = await draw({ view });
  assert.equal(first.length, CHECKPOINTS.length);
  for (const spec of first) {
    assert.deepEqual(Object.keys(spec.opciones), ["A", "B", "C", "D", "E"]);
    assert.equal(spec.opciones.E, "No sé", "«No sé» stays last");
    assert.deepEqual(Object.values(spec.opciones).sort(), Object.values(TUTOR).sort(), "the tutor's options, in another order");
  }
  assert.ok(first.some((spec) => Object.values(spec.opciones).join("|") !== Object.values(TUTOR).join("|")), "a checkpoint is drawn in another order");
  assert.deepEqual(await draw({ view }), first, "a reload draws the same order");
  const other = await openBridge(root, { tokenSeed: "cd".repeat(32) });
  assert.notDeepEqual(await draw(other), first, "another learner draws another order");
  await other.shutdown();
  await shutdown();
});

test("a quick checkpoint grades a right and a wrong answer on the server, in the letters the learner sees (#276)", async () => {
  const { root, topic, host, view, shutdown } = await setup(LEARNER);
  writeFileSync(join(topic, "explicaciones", "Parte 1 - Claves.md"), CHECKPOINT_NOTE);
  const result = await view({ topic: TOPIC, part: "p1" });
  const url = base(result);
  const [first, second] = checkpointsOf(readerMarkdown((await http(result.structuredContent.url)).body));
  const answer = (id, spec, tutor) => submit(url, { kind: "quick-quiz", topic: TOPIC, part: "p1", id, chosen: shownIn(spec, tutor) });
  const right = await answer("qq-1", first, "B");
  assert.equal(right.status, 200, right.body);
  const won = JSON.parse(right.body);
  assert.equal(won.ok, true);
  assert.equal(won.chosen, shownIn(first, "B"));
  assert.equal(won.correct, shownIn(first, "B"), "the right letter is the one the learner sees");
  assert.equal(won.explicacion, CHECKPOINTS[0].explicacion);
  const lost = JSON.parse((await answer("qq-2", second, "A")).body);
  assert.equal(lost.ok, false);
  assert.equal(lost.chosen, shownIn(second, "A"));
  assert.equal(lost.correct, shownIn(second, "C"));
  assert.equal(lost.explicacion, CHECKPOINTS[1].explicacion);
  assert.equal(host.sent.length, 2);
  assert.ok(host.sent[0].content.includes(`Resultado: ✔ Correcto (Eligió: ${shownIn(first, "B")} «b», Correcta: ${shownIn(first, "B")} «b»)`), host.sent[0].content);
  assert.ok(host.sent[1].content.includes(`Resultado: ✘ Incorrecto (Eligió: ${shownIn(second, "A")} «a», Correcta: ${shownIn(second, "C")} «c»)`), host.sent[1].content);
  assert.deepEqual(JSON.parse(stored(root, `telemetria/${TOPIC}`)).quizzes.map((e) => [e.ok, e.respuesta_alumno, e.respuesta_correcta]), [
    [true, shownIn(first, "B"), shownIn(first, "B")],
    [false, shownIn(second, "A"), shownIn(second, "C")],
  ], "the telemetry keeps the letters the learner saw");
  // The client cannot send its own verdict; an unknown checkpoint or option is refused and records nothing.
  const forged = await submit(url, { kind: "quick-quiz", topic: TOPIC, part: "p1", id: "qq-1", chosen: shownIn(first, "B"), ok: true });
  assert.equal(forged.status, 400, forged.body);
  assert.equal((await answer("qq-9", first, "B")).status, 404);
  assert.equal((await submit(url, { kind: "quick-quiz", topic: TOPIC, part: "p1", id: "qq-1", chosen: "F" })).status, 400);
  assert.equal(host.sent.length, 2, "refused answers send nothing to the chat");
  assert.equal(JSON.parse(stored(root, `telemetria/${TOPIC}`)).quizzes.length, 2, "refused answers record nothing");
  await shutdown();
});

test("a quick checkpoint in a quick note is served without its key and graded through its own note (#276)", async () => {
  const { root, view, shutdown } = await setup(LEARNER);
  mkdirSync(join(root, "rapidos"), { recursive: true });
  writeFileSync(join(root, "rapidos", "lstm.md"), `# LSTM\n\nLa celda guarda estado.\n\n${checkpointBlock(CHECKPOINTS[0])}\n`);
  const site = base(await view({}));
  const page = await http(`${site}rapidos/lstm`);
  assert.equal(page.status, 200, page.body);
  const [spec] = checkpointsOf(readerMarkdown(page.body));
  assert.deepEqual(Object.keys(spec).sort(), ["id", "opciones", "pregunta"]);
  assert.equal(page.body.includes("identifica cada fila"), false, "the quick note carries no explanation");
  const won = await submit(site, { kind: "quick-quiz", topic: "rapidos", note: "lstm", id: "qq-1", chosen: shownIn(spec, "B") });
  assert.equal(won.status, 200, won.body);
  assert.equal(JSON.parse(won.body).ok, true);
  const unnamed = await submit(site, { kind: "quick-quiz", topic: "rapidos", id: "qq-1", chosen: "A" });
  assert.equal(unnamed.status, 400, "a quick note's answer names its note");
  await shutdown();
});

test("a quick checkpoint on a rich page keeps its element and loses its key (#276)", async () => {
  const { topic, view, shutdown } = await setup(LEARNER);
  writeFileSync(join(topic, "explicaciones", "Parte 1 - Claves.html"), QUALIFYING_PAGE.replace("</body>", `${checkpointBlock(CHECKPOINTS[0])}\n</body>`));
  const result = await view({ topic: TOPIC, part: "p1" });
  const kitPage = await http(result.structuredContent.url);
  assert.equal(kitPage.status, 200, kitPage.body);
  assert.ok(kitPage.body.includes("window.LEARNING_BRIDGE"), "the rich page is the one served");
  const [spec] = checkpointsOf(kitPage.body);
  assert.deepEqual(Object.keys(spec).sort(), ["id", "opciones", "pregunta"]);
  assert.deepEqual(Object.keys(spec.opciones), ["A", "B", "C", "D", "E"], "the options keep their letters");
  assert.equal(spec.opciones.E, "No sé", "«No sé» stays last");
  assert.equal(kitPage.body.includes("identifica cada fila"), false, "the kit page carries no explanation");
  assert.equal(kitPage.body.includes('"correcta"'), false, "the kit page carries no key");
  const won = await submit(base(result), { kind: "quick-quiz", topic: TOPIC, part: "p1", id: "qq-1", chosen: shownIn(spec, "B") });
  assert.equal(JSON.parse(won.body).ok, true);
  const lost = await submit(base(result), { kind: "quick-quiz", topic: TOPIC, part: "p1", id: "qq-1", chosen: shownIn(spec, "A") });
  assert.equal(lost.status, 409, "a checkpoint answers once");
  await shutdown();
});

test("the kit page answers a quick checkpoint through the bridge and shows its verdict (#276)", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { topic, view, shutdown } = await setup(LEARNER);
  writeFileSync(join(topic, "explicaciones", "Parte 1 - Claves.html"), QUALIFYING_PAGE.replace("</body>", `${checkpointBlock(CHECKPOINTS[1])}\n</body>`));
  const url = (await view({ topic: TOPIC, part: "p1" })).structuredContent.url;
  const page = await http(url);
  const [spec] = checkpointsOf(page.body);
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const kitPage = await browser.newPage({ reducedMotion: 'reduce' });
  await kitPage.goto(url);
  const card = kitPage.locator("lk-quick-quiz").first();
  await card.locator("form").waitFor();
  assert.deepEqual(await card.locator("label.lk-option").allTextContents(), Object.entries(spec.opciones).map(([letter, text]) => `${letter}. ${text}`));
  await card.locator(`input[value="${shownIn(spec, "A")}"]`).check();
  const [response] = await Promise.all([
    kitPage.waitForResponse((r) => r.url().endsWith("/submit"), { timeout: 90_000 }),
    card.getByRole("button", { name: "Comprobar respuesta" }).click(),
  ]);
  assert.equal(response.status(), 200);
  await card.locator(".lk-qq-result").filter({ hasText: "Incorrecto" }).waitFor({ timeout: 90_000 });
  const said = await card.locator(".lk-qq-result").textContent();
  assert.ok(said.includes(CHECKPOINTS[1].explicacion), said);
  assert.ok(said.includes(`la correcta es ${shownIn(spec, "C")}`), said);
  await shutdown();
});

test("the reader answers a quick checkpoint in a quick note, which names its own note (#276)", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { root, view, shutdown } = await setup(LEARNER);
  mkdirSync(join(root, "rapidos"), { recursive: true });
  writeFileSync(join(root, "rapidos", "lstm.md"), `# LSTM\n\nLa celda guarda estado.\n\n${checkpointBlock(CHECKPOINTS[0])}\n`);
  const url = `${base(await view({}))}rapidos/lstm`;
  const [spec] = checkpointsOf(readerMarkdown((await http(url)).body));
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const reader = await browser.newPage({ reducedMotion: 'reduce' });
  await reader.goto(url);
  const card = reader.locator("lk-quick-quiz").first();
  await card.locator("form").waitFor();
  await card.locator(`input[value="${shownIn(spec, "B")}"]`).check();
  const [response] = await Promise.all([
    reader.waitForResponse((r) => r.url().endsWith("/submit"), { timeout: 90_000 }),
    card.getByRole("button", { name: "Comprobar respuesta" }).click(),
  ]);
  assert.equal(response.status(), 200);
  await card.locator(".lk-qq-result").filter({ hasText: "Correcto" }).waitFor({ timeout: 90_000 });
  assert.ok((await card.locator(".lk-qq-result").textContent()).includes(CHECKPOINTS[0].explicacion));
  await shutdown();
});

test("the reader draws a quick checkpoint in the learner's order and shows the server's verdict (#276)", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { topic, view, shutdown } = await setup(LEARNER);
  writeFileSync(join(topic, "explicaciones", "Parte 1 - Claves.md"), CHECKPOINT_NOTE);
  const url = (await view({ topic: TOPIC, part: "p1" })).structuredContent.url;
  const [spec] = checkpointsOf(readerMarkdown((await http(url)).body));
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const reader = await browser.newPage({ reducedMotion: 'reduce' });
  await reader.goto(url);
  const card = reader.locator("lk-quick-quiz").first();
  await card.locator("form").waitFor();
  assert.deepEqual(await card.locator("label.lk-option").allTextContents(), Object.entries(spec.opciones).map(([letter, text]) => `${letter}. ${text}`));
  await card.locator(`input[value="${shownIn(spec, "C")}"]`).check();
  const [response] = await Promise.all([
    reader.waitForResponse((r) => r.url().endsWith("/submit"), { timeout: 90_000 }),
    card.getByRole("button", { name: "Comprobar respuesta" }).click(),
  ]);
  assert.equal(response.status(), 200);
  await card.locator(".lk-qq-result").filter({ hasText: "Incorrecto" }).waitFor({ timeout: 90_000 });
  assert.ok((await card.textContent()).includes(CHECKPOINTS[0].explicacion));
  await shutdown();
});

test("a quick checkpoint answer is recorded as telemetry and delivered to the chat (#276)", async () => {
  const { view, root, topic, host, shutdown } = await setup(LEARNER);
  writeFileSync(join(topic, "explicaciones", "Parte 1 - Claves.md"), CHECKPOINT_NOTE);
  const result = await view({ topic: TOPIC, part: "p1" });
  const [spec] = checkpointsOf(readerMarkdown((await http(result.structuredContent.url)).body));
  const res = await submit(base(result), { kind: "quick-quiz", topic: TOPIC, part: "p1", id: "qq-1", chosen: shownIn(spec, "B") });
  assert.equal(res.status, 200, res.body);
  assert.ok(host.sent[0].content.includes("[Vista HTML · sql-demo · p1 · quiz rápido · 1. Por qué existe]"));
  assert.ok(host.sent[0].content.includes("✔ Correcto"));
  assert.equal(JSON.parse(stored(root, "telemetria")).estadisticas_globales.total_quizzes, 1);
  assert.equal(JSON.parse(stored(root, `telemetria/${TOPIC}`)).quizzes.length, 1);
  await shutdown();
});

test("submit refuses foreign origins, non-JSON, oversize, unknown fields and invalid answers without side effects", async () => {
  const { view, topic, host, shutdown } = await setup();
  const url = base(await view({}));
  const valid = { kind: "mini-quiz", topic: TOPIC, part: "p1", answers: { q1: "B", q2: "B" }, reasoning: why("q1", "q2") };
  const cases = [
    [await submit(url, valid, { origin: "http://evil.example" }), 403],
    [await submit(url, valid, { origin: "null" }), 403],
    [await submit(url, valid, { "content-type": "text/plain" }), 415],
    [await submit(url, "x".repeat(70 * 1024)), 413],
    [await submit(url, "{not json"), 400],
    [await submit(url, { ...valid, extra: 1 }), 400],
    [await submit(url, { ...valid, answers: { q1: "F", q2: "B" } }), 400],
    [await submit(url, { ...valid, answers: { q1: "B" } }), 400],
    [await submit(url, { ...valid, answers: { q1: "B", q2: "B", q9: "A" } }), 400],
    [await submit(url, { ...valid, topic: "../x" }), 400],
    [await submit(url, { ...valid, part: "p2" }), 400],
    [await submit(url, { ...valid, ownWords: "x".repeat(9000) }), 400],
    [await submit(url, { ...valid, reasoning: { ...why("q1"), q2: "solo texto" } }), 400],
    [await submit(url, { ...valid, reasoning: { ...why("q1", "q2"), q2: { razonamiento: "y", confianza: "seguro", extra: "z" } } }), 400],
    [await submit(url, { ...valid, reasoning: { ...why("q1"), q2: { razonamiento: "y", confianza: "mucho" } } }), 400],
    [await submit(url, { ...valid, reasoning: { ...why("q1"), q2: { razonamiento: "y", confianza: "constructor" } } }), 400],
    [await submit(url, { ...valid, reasoning: { ...why("q1", "q2", "q9") } }), 400],
    [await submit(url, { kind: "prompt", topic: TOPIC, text: "rm -rf" }), 400],
    [await submit(url, { kind: "question", topic: TOPIC, text: "" }), 400],
  ];
  for (const [res, status] of cases) assert.equal(res.status, status, res.body);
  assert.equal(existsSync(join(topic, "mini-quiz", "p1.answers.json")), false);
  assert.equal(host.sent.length, 0);
  const wrongToken = await http(`${new URL(url).origin}/${"0".repeat(64)}/submit`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: new URL(url).origin },
    body: JSON.stringify(valid),
  });
  assert.equal(wrongToken.status, 404);
  assert.equal(host.sent.length, 0);
  await shutdown();
});

test("a quiz is answered without writing a thought, and the message quotes no empty reasoning", async () => {
  const { view, topic, host, shutdown } = await setup();
  const url = base(await view({}));
  const [q1, q2] = await servedPart(url);
  const res = await submit(url, { kind: "mini-quiz", topic: TOPIC, part: "p1", answers: { q1: shownLetter(q1, "B"), q2: shownLetter(q2, "B") } });
  assert.equal(res.status, 200, res.body);
  const graded = JSON.parse(res.body);
  assert.equal(graded.score, "2/2");
  const saved = JSON.parse(readFileSync(join(topic, "mini-quiz", "p1.answers.json"), "utf8"));
  assert.deepEqual(saved.razonamientos, {});
  const said = host.sent.map((m) => m.content).join("\n");
  assert.match(said, /Respuestas y razonamientos guardados/);
  assert.ok(!said.includes("Pensamiento:"), said);
  await shutdown();
});

test("a thought with no text is saved as no thought, even when a confidence was picked", async () => {
  const { view, topic, host, shutdown } = await setup();
  const url = base(await view({}));
  const res = await submit(url, {
    kind: "mini-quiz",
    topic: TOPIC,
    part: "p1",
    answers: { q1: "B", q2: "B" },
    reasoning: { q1: { razonamiento: "   ", confianza: "seguro" }, q2: { confianza: "dudo" } },
  });
  assert.equal(res.status, 200, res.body);
  const saved = JSON.parse(readFileSync(join(topic, "mini-quiz", "p1.answers.json"), "utf8"));
  assert.deepEqual(saved.razonamientos, {});
  const said = host.sent.map((m) => m.content).join("\n");
  assert.ok(!said.includes("Pensamiento:"), said);
  await shutdown();
});

test("reasoning null means the learner wrote nothing", async () => {
  const { view, topic, shutdown } = await setup();
  const url = base(await view({}));
  const res = await submit(url, { kind: "mini-quiz", topic: TOPIC, part: "p1", answers: { q1: "B", q2: "B" }, reasoning: null });
  assert.equal(res.status, 200, res.body);
  const saved = JSON.parse(readFileSync(join(topic, "mini-quiz", "p1.answers.json"), "utf8"));
  assert.deepEqual(saved.razonamientos, {});
  await shutdown();
});

test("a thought keeps its unicode and line breaks, and the chat quotes it verbatim", async () => {
  const { view, topic, host, shutdown } = await setup();
  const url = base(await view({}));
  const first = "Primero descarto la clave foránea 🔑";
  const second = "porque el empleado puede no tener jefe";
  const res = await submit(url, {
    kind: "mini-quiz",
    topic: TOPIC,
    part: "p1",
    answers: { q1: "B", q2: "B" },
    reasoning: { q1: { razonamiento: `${first}\n${second}`, confianza: "seguro" } },
  });
  assert.equal(res.status, 200, res.body);
  const saved = JSON.parse(readFileSync(join(topic, "mini-quiz", "p1.answers.json"), "utf8"));
  assert.equal(saved.razonamientos.q1.razonamiento, `${first}\n${second}`);
  assert.equal(saved.razonamientos.q1.confianza, "seguro");
  const said = host.sent.map((m) => m.content).join("\n");
  assert.ok(said.includes(first) && said.includes(second), said);
  assert.ok(said.indexOf(first) < said.indexOf(second), said);
  await shutdown();
});

test("a mixed answers file keeps old and new thoughts side by side", async () => {
  const { view, topic, shutdown } = await setup();
  const url = base(await view({}));
  const res = await submit(url, {
    kind: "mini-quiz",
    topic: TOPIC,
    part: "p1",
    answers: { q1: "B", q2: "B" },
    reasoning: { q1: { entendi: "a", porque: "b" }, q2: { razonamiento: "nuevo" } },
  });
  assert.equal(res.status, 200, res.body);
  const saved = JSON.parse(readFileSync(join(topic, "mini-quiz", "p1.answers.json"), "utf8"));
  assert.equal(saved.razonamientos.q2.razonamiento, "nuevo");
  assert.match(saved.razonamientos.q1.razonamiento, /a[\s\S]*b/);
  await shutdown();
});

test("the index degrades one broken topic instead of failing the gallery", () => {
  const { root } = makeRoot();
  const bomba = join(root, "bomba");
  mkdirSync(bomba, { recursive: true });
  writeFileSync(join(bomba, "plan.json"), JSON.stringify({ topic: "Bomba", parts: [{ id: "p1", slug: "p1", title: "P1" }] }));
  // `explicaciones` is a FILE: partNote's readdirSync explodes on it.
  writeFileSync(join(bomba, "explicaciones"), "not a directory");
  const rows = listTopics(root);
  const bomb = rows.find((r) => r.id === "bomba");
  assert.ok(bomb);
  assert.equal(bomb.title, "Bomba");
  assert.deepEqual(bomb.parts, []);
  assert.deepEqual(bomb.exercises, []);
  assert.ok(rows.find((r) => r.id === TOPIC).parts.length > 0);
});

// The note stays the source: a figure written as a JSON scene is drawn by the
// visual engine in the reader, so the same note follows the paper it lands on.
test("a note figure is drawn by the visual engine, in the reader's theme", { skip: !playwright && 'playwright not installed' }, async t => {
  const { root, view } = await setup();
  mkdirSync(join(root, 'rapidos'), { recursive: true });
  const scene = JSON.stringify({
    title: 'El almacén',
    aria: 'Una rejilla con el robot en la esquina y la salida al otro lado',
    viewBox: '0 0 360 290',
    grids: [{ x: 16, y: 40, cols: 4, rows: 3, w: 82, h: 82, cells: [{ c: 0, r: 0, kind: 'robot' }, { c: 3, r: 0, kind: 'exit', label: '+1' }] }],
    arrows: [{ x1: 20, y1: 260, x2: 320, y2: 260, tone: 'blue', label: 'el robot sigue su política' }],
  });
  writeFileSync(join(root, 'rapidos', 'figura.md'), `# Figura\n\n<lk-figure>\n<script type="application/json">${scene}</script>\n</lk-figure>\n\nCómo leerlo: entra por la casilla del robot y mira la salida.\n`);
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  await page.goto(base(await view({})) + 'rapidos/figura');
  const figure = page.locator('lk-figure');
  await figure.locator('svg').waitFor();
  // The drawing names tones; the page paper decides their colour.
  const ink = () => figure.evaluate(node => getComputedStyle(node.querySelector('svg')).getPropertyValue('--v-ink').trim());
  assert.equal(await ink(), '#0F2E3D', 'the light paper comes from the engine tokens');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  assert.equal(await ink(), '#F1EFE8', 'the dark paper swaps the same tokens');
  // Fills are mixed against the paper, never layered with alpha over an assumed white page.
  assert.equal(await figure.locator('svg [fill*="rgba("]').count(), 0);
  assert.equal(await figure.locator('svg [stroke*="rgba("]').count(), 0, 'nothing is layered with alpha');
});

test("visuals count fenced figures and inline elements, never code samples", () => {
  assert.equal(countVisuals("```python\nprint(1)\n```\n"), 0);
  assert.equal(countVisuals("```mermaid\ngraph TD; A-->B;\n```\n"), 1);
  assert.equal(countVisuals("<figure><svg viewBox='0 0 1 1'></svg></figure>"), 2);
  assert.equal(countVisuals("```text\n<svg>\n```\n"), 0, "a sample is not a figure");
  assert.equal(countVisuals("```js\nconst a = 1;\n```\n\n```mermaid\ngraph TD;\n```\n"), 1);
});

// The counter accepts only scenes the renderer can draw: an unknown tone, an
// unknown anchor, a non-numeric width and a viewBox without four numbers are
// refused here exactly as `sceneDraws` refuses them.
test("a scene the engine cannot draw is not a visual", () => {
  const figure = (scene) => `<lk-figure>\n<script type="application/json">${JSON.stringify(scene)}</script>\n</lk-figure>`;
  const invalid = [
    { labels: [{ x: 1, y: 1, text: "a", tone: "purple" }] },
    { labels: [{ x: 1, y: 1, text: "a", anchor: "middle-ish" }] },
    { arrows: [{ x1: 1, y1: 1, x2: 9, y2: 1, width: "wide" }] },
    { viewBox: "0 0 360", arrows: [{ x1: 1, y1: 1, x2: 9, y2: 1 }] },
  ];
  for (const scene of invalid) assert.equal(countVisuals(figure(scene)), 0, JSON.stringify(scene));
  // The shapes that worked before still count.
  assert.equal(countVisuals(figure({ labels: [{ x: 1, y: 1, text: "a", tone: "blue", anchor: "middle" }] })), 1);
  assert.equal(countVisuals(figure({ viewBox: "0 0 360 290", arrows: [{ x1: 1, y1: 1, x2: 9, y2: 1, width: 2 }] })), 1);
  assert.equal(countVisuals(figure({ grids: [{ cols: 1, rows: 1, w: 9, h: 9, cells: [{ c: 0, r: 0, kind: "value", text: "V(s)" }] }] })), 1, "a value cell may show its own text");
});

// A note figure is a JSON scene the reader draws; the counter only sees a
// visual when there is something in the scene to draw, and it accepts the same
// shapes the renderer iterates.
test("visuals count an lk-figure scene with content, never an empty one", () => {
  const figure = (payload) => `<lk-figure>\n<script type="application/json">${payload}</script>\n</lk-figure>\n`;
  assert.equal(countVisuals(figure('{"grids":[{"cols":4,"rows":3,"w":9,"h":9,"cells":[{"c":0,"r":0}]}]}')), 1);
  assert.equal(countVisuals(figure('{"title":"Solo un título"}')), 0, "a scene that draws nothing is not a visual");
  assert.equal(countVisuals(figure("{}")), 0);
  assert.equal(countVisuals(figure("{\"grids\": [")), 0, "a broken scene is not a visual");
  assert.equal(countVisuals("```html\n" + figure('{"grids":[{"cols":4}]}') + "```\n"), 0, "a sample is not a figure");
  assert.equal(countVisuals(figure('{"grids":"4"}')), 0, "a string is not a list of grids");
  assert.equal(countVisuals(figure('{"boxes":5}')), 0, "a number is not a list of boxes");
  assert.equal(countVisuals(figure('{"arrows":[]}')), 0, "an empty list draws nothing");
  assert.equal(countVisuals(figure('{"arrows":""}')), 0);
  assert.equal(countVisuals(figure('{"bars":{"baseline":100}}')), 0, "bars needs a bars list");
  assert.equal(countVisuals(figure('{"bars":{"baseline":100,"bars":[{"x":1,"w":9,"h":20}]}}')), 1);
  // An entry the renderer refuses makes the whole scene undrawable.
  for (const scene of ['{"grids":[{}]}', '{"arrows":[{}]}', '{"paths":[{}]}', '{"boxes":[{}]}', '{"labels":[{}]}', '{"bars":{"bars":[{}]}}']) {
    assert.equal(countVisuals(figure(scene)), 0, scene);
  }
  // A well-typed scene that paints nothing is a blank box, not a visual.
  assert.equal(countVisuals(figure('{"grids":[{"cols":1,"rows":1,"w":9,"h":9,"cells":[]}]}')), 0, "a grid without cells draws nothing");
  assert.equal(countVisuals(figure('{"bars":{}}')), 0, "bars without bars draws nothing");
  assert.equal(countVisuals(figure('{"bars":{"bars":[{"x":1,"h":0}]}}')), 0, "a zero-height bar paints nothing");
  assert.equal(countVisuals(figure('{"grids":[{"cols":1,"rows":1,"w":9,"h":9,"cells":[{"c":0,"r":0}]}]}')), 1);
  // A compact figure and an inline element on one line both draw, so both count.
  const compact = `<lk-figure><script type="application/json">{"grids":[{"cols":1,"rows":1,"w":9,"h":9,"cells":[{"c":0,"r":0}]}]}</script></lk-figure>`;
  assert.equal(countVisuals(`${compact}<svg><circle cx="1" cy="1" r="1"/></svg>`), 2);
  assert.equal(countVisuals(`<svg><circle cx="1" cy="1" r="1"/></svg>${compact}`), 2);
});

test("the new step figures count as visuals without losing the old ones", () => {
  const block = (tag, payload) => `<${tag}>\n<script type="application/json">${payload}</script>\n</${tag}>\n`;
  const cases = [
    ["lk-stage", '{"question":"¿Qué pasa?","focus":"pasa","actors":[{"id":"a","kind":"block","cell":"A1","name":"A","color":"#123456"}],"lanes":[],"steps":[{}]}'],
    ["lk-codestep", '{"title":"Bucle","language":"python","code":["x = 1"],"steps":[{"line":1,"state":{},"narrator":["Empieza."]}]}'],
    ["lk-tablestep", '{"title":"Filas","tables":{"t":{"columns":["id"],"rows":[{"id":"r1","cells":{"id":"r1"}}]}},"steps":[{"op":"select","table":"t","columns":["id"]}]}'],
    ["lk-guided", '{"form":"formula","kicker":"K","question":"¿Cuánto?","steps":[{"blocks":[{"kind":"note","text":"Respuesta."}]}]}'],
    ["lk-lanes", '{"form":"timeline","kicker":"K","question":"¿Cuándo?","timeUnit":"día","timeMax":4,"lanes":[{"id":"a","name":"A"}],"items":[{"id":"i","lane":"a","label":"Paso","start":0,"end":2}],"steps":[{}]}'],
  ];
  for (const [tag, payload] of cases) {
    assert.equal(countVisuals(block(tag, payload)), 1, `${tag} draws a figure`);
    assert.equal(countVisuals(block(tag, '{"title":"vacío"}')), 0, `${tag} without its payload is not a visual`);
    assert.equal(countVisuals(`\`\`\`text\n${block(tag, payload)}\n\`\`\``), 0, `${tag} in a sample is not a visual`);
  }
  assert.equal(countVisuals(cases.map(([tag, payload]) => block(tag, payload)).join("\n")), cases.length);
  assert.equal(countVisuals(block("lk-figure", '{"grids":[{"cols":1,"rows":1,"w":9,"h":9,"cells":[{"c":0,"r":0}]}]}')), 1, "the old figure still counts");
});

test("a topic reports what it still owes: missing parts, promised visuals and missing quiz", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gaps-")));
  const topic = join(root, "tema");
  mkdirSync(join(topic, "explicaciones"), { recursive: true });
  mkdirSync(join(topic, "mini-quiz"), { recursive: true });
  writeFileSync(
    join(topic, "plan.json"),
    JSON.stringify({
      topic: "Tema",
      parts: [
        { id: "p1", title: "Uno", slug: "Uno", visualsPlanned: true },
        { id: "p2", title: "Dos", slug: "Dos", visualsPlanned: true },
        { id: "p3", title: "Tres", slug: "Tres" },
      ],
    }),
  );
  writeFileSync(join(topic, "explicaciones", "Parte 1 - Uno.md"), "# Uno\n\nSolo texto, ninguna figura.\n");
  writeFileSync(join(topic, "explicaciones", "Parte 2 - Dos.md"), "# Dos\n\n```mermaid\ngraph TD; A-->B;\n```\n");
  writeFileSync(join(topic, "mini-quiz", "p2.json"), JSON.stringify({ questions: [] }));

  const [summary] = listTopics(root);
  assert.deepEqual(summary.gaps, { missing: ["p3"], noVisuals: ["p1"], noQuiz: ["p1"] });
  assert.deepEqual(summary.parts.map((p) => p.visuals), [0, 1, 0]);
});

test('wide reading mode is opt-in, spreads the prose and survives a reload', { skip: !playwright && 'playwright not installed' }, async (t) => {
  const { view, topic } = await setup();
  const sections = Array.from(
    { length: 24 },
    (_, i) =>
      `## Sección ${i + 1}\n\nUn párrafo de prueba con suficiente texto como para que el reparto en dos columnas se observe en una pantalla ancha, sin depender de una figura.\n`,
  ).join('\n');
  writeFileSync(join(topic, 'explicaciones', 'Parte 1 - Claves.md'), `# Parte 1 — Claves\n\n${sections}`);
  const result = await view({ topic: TOPIC, part: 'p1' });

  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1500, height: 900 } });
  const measure = () =>
    page.evaluate(() => {
      const prose = document.querySelector('.prose');
      const toggle = document.querySelector('.reading-toggle');
      const box = document.querySelector('#app').getBoundingClientRect();
      return {
        columns: getComputedStyle(prose).columnCount,
        width: Math.round(box.width),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        pressed: toggle?.getAttribute('aria-pressed') ?? null,
        label: toggle?.textContent ?? '',
      };
    });

  await page.goto(result.structuredContent.url);
  const narrow = await measure();
  assert.equal(narrow.columns, 'auto', 'the default reader is a single narrow flow');
  assert.ok(narrow.width <= 800, `the default reader stays narrow (${narrow.width}px)`);
  assert.equal(narrow.pressed, 'false', 'the wide mode is off by default');
  assert.match(narrow.label, /modo ancho/i, 'the reader offers the toggle');
  assert.equal(narrow.overflow, 0, 'the default reader never overflows horizontally');

  await page.getByRole('button', { name: /modo ancho/i }).click();
  const wide = await measure();
  assert.equal(wide.columns, '2', 'the wide mode splits the prose into two columns');
  assert.ok(wide.width > 1200, `the wide mode uses the horizontal space (${wide.width}px)`);
  assert.equal(wide.pressed, 'true', 'the toggle reports the mode as on');
  assert.equal(wide.overflow, 0, 'the wide mode never overflows horizontally');

  await page.reload();
  assert.equal((await measure()).columns, '2', 'the chosen mode survives a reload');

  await page.setViewportSize({ width: 900, height: 900 });
  assert.equal((await measure()).columns, 'auto', 'a narrow screen keeps one column even in wide mode');
});

// The toggle belongs to the page, not to the template that served it: a
// hand-built part is authored as one narrow column and must still offer the
// same control, and the same persisted choice, as a generated one.
test('a hand-built part page offers the same wide reading toggle', { skip: !playwright && 'playwright not installed' }, async (t) => {
  const { view, topic } = await setup();
  const sections = Array.from(
    { length: 12 },
    (_, i) =>
      `<section><h3>Sección ${i + 1}</h3><p>Un párrafo corto.</p></section>`,
  ).join('');
  writeFileSync(
    join(topic, 'explicaciones', 'Parte 1 - Claves.html'),
    QUALIFYING_PAGE.replace('</main>', `${sections}</main>`),
  );
  const result = await view({ topic: TOPIC, part: 'p1' });

  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1500, height: 900 } });
  const measure = () =>
    page.evaluate(() => {
      const main = document.querySelector('main');
      const toggle = document.querySelector('.reading-toggle');
      return {
        columns: getComputedStyle(main).columnCount,
        width: Math.round(main.getBoundingClientRect().width),
        pressed: toggle?.getAttribute('aria-pressed') ?? null,
        label: toggle?.textContent ?? '',
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });

  await page.goto(result.structuredContent.url);
  const narrow = await measure();
  assert.match(narrow.label, /modo ancho/i, 'a hand-built part offers the toggle too');
  assert.equal(narrow.pressed, 'false', 'the wide mode is off by default');
  assert.ok(narrow.width <= 800, `the hand-built page keeps its own narrow column (${narrow.width}px)`);
  assert.equal(narrow.overflow, 0, 'the narrow hand-built page never overflows horizontally');

  await page.getByRole('button', { name: /modo ancho/i }).click();
  const wide = await measure();
  assert.equal(wide.pressed, 'true', 'the toggle reports the mode as on');
  assert.ok(wide.width > 1200, `the wide mode uses the horizontal space (${wide.width}px)`);
  assert.equal(wide.columns, '2', 'the wide mode splits the hand-built page into two columns');
  assert.equal(wide.overflow, 0, 'the wide mode never overflows horizontally');

  await page.reload();
  assert.equal((await measure()).pressed, 'true', 'the chosen mode survives a reload');

  await page.setViewportSize({ width: 900, height: 900 });
  assert.equal(await page.locator('.reading-toggle').isVisible(), false, 'below 1080 px the toggle is hidden');
});

// A hand-built page usually wraps its content in one element, and that element
// carries the authored max-width. Wide mode is the one thing allowed to override
// it: a wrapper that cannot break leaves the right half of the page empty.
test('wide mode spreads a wrapped hand-built page across both columns', { skip: !playwright && 'playwright not installed' }, async (t) => {
  const { view, topic } = await setup();
  const sections = Array.from(
    { length: 10 },
    (_, i) =>
      `<section><h3>Sección ${i + 1}</h3><p>Un párrafo corto.</p></section>`,
  ).join('');
  writeFileSync(
    join(topic, 'explicaciones', 'Parte 1 - Claves.html'),
    QUALIFYING_PAGE.replace('<main class="page">', '<main class="page"><div class="wrap">').replace('</main>', `${sections}</div></main>`),
  );
  const result = await view({ topic: TOPIC, part: 'p1' });

  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1500, height: 900 } });
  const spread = () =>
    page.evaluate(() => {
      const main = document.querySelector('main');
      const box = main.getBoundingClientRect();
      const middle = box.left + box.width / 2;
      // The reader's index sits fixed beside the text from 1360 px (kit.css), so it is not one of the page's columns.
      const blocks = [...document.querySelectorAll('main .wrap > *:not(.lk-toc)')];
      return {
        columns: getComputedStyle(main).columnCount,
        wrapper: Math.round(document.querySelector('.wrap').getBoundingClientRect().width),
        left: blocks.filter((b) => b.getBoundingClientRect().left < middle).length,
        right: blocks.filter((b) => b.getBoundingClientRect().left >= middle).length,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });

  await page.goto(result.structuredContent.url);
  const narrow = await spread();
  assert.equal(narrow.columns, 'auto', 'the narrow page is a single flow');
  assert.equal(narrow.right, 0, 'the narrow page keeps everything in one column');

  await page.getByRole('button', { name: /modo ancho/i }).click();
  const wide = await spread();
  assert.equal(wide.columns, '2', 'the wide mode splits the wrapped page into two columns');
  assert.ok(wide.left > 0, `the first column carries content (${wide.left} blocks)`);
  assert.ok(wide.right > 0, `the second column carries content, not a hole (${wide.right} blocks)`);
  assert.ok(wide.wrapper > 1200, `an authored max-width on the wrapper is overridden (${wide.wrapper}px)`);
  assert.equal(wide.overflow, 0, 'the wide mode never overflows horizontally');
});

// The studio offers Artículo / Ancho / Libro and posts the choice to the page.
// Ancho is the document's wide mode: one control, not two, and the button has to
// report the mode the studio chose.
test("the studio's Ancho mode turns on the document's wide reading", { skip: !playwright && 'playwright not installed' }, async (t) => {
  const { view, topic } = await setup();
  const sections = Array.from(
    { length: 24 },
    (_, i) =>
      `## Sección ${i + 1}\n\nUn párrafo de prueba con suficiente texto como para que el reparto en dos columnas se observe en una pantalla ancha, sin depender de una figura.\n`,
  ).join('\n');
  writeFileSync(join(topic, 'explicaciones', 'Parte 1 - Claves.md'), `# Parte 1 — Claves\n\n${sections}`);
  const result = await view({ topic: TOPIC, part: 'p1' });

  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1500, height: 900 } });
  const measure = () =>
    page.evaluate(() => ({
      wide: document.body.classList.contains('wide'),
      book: document.body.classList.contains('book'),
      columns: getComputedStyle(document.querySelector('.prose')).columnCount,
      pressed: document.querySelector('.reading-toggle')?.getAttribute('aria-pressed') ?? null,
    }));
  const say = (mode) => page.evaluate((m) => window.postMessage({ type: 'learning-reading-mode', mode: m }, '*'), mode);

  await page.goto(result.structuredContent.url);
  assert.deepEqual(await measure(), { wide: false, book: false, columns: 'auto', pressed: 'false' }, 'the page starts narrow');

  await say('ancho');
  await page.waitForTimeout(150);
  const wide = await measure();
  assert.equal(wide.wide, true, 'Ancho in the studio turns on the wide mode');
  assert.equal(wide.columns, '2', 'Ancho in the studio splits the prose into two columns');
  assert.equal(wide.pressed, 'true', 'the button reports the mode the studio chose');

  await say('articulo');
  await page.waitForTimeout(150);
  const back = await measure();
  assert.equal(back.wide, false, 'Artículo turns the wide mode off again');
  assert.equal(back.columns, 'auto', 'Artículo returns to one column');
  assert.equal(back.pressed, 'false', 'the button follows the studio back');

  await say('libro');
  await page.waitForTimeout(150);
  const book = await measure();
  assert.equal(book.book, true, 'Libro still paginates');
  assert.equal(book.wide, false, 'Libro is not the wide mode');
});

test('every reader page declares the shared icon and serves it under the token', async () => {
  const { view } = await setup();
  const result = await view({ topic: TOPIC, part: 'p1' });
  const url = new URL(result.structuredContent.url);
  const page = await http(url.href);
  assert.equal(page.status, 200);
  const icon = page.body.match(/<link rel="icon" href="([^"]+)" type="image\/svg\+xml">/);
  assert.ok(icon, 'the page declares an svg icon');
  const svg = await http(new URL(icon[1], url).href);
  assert.equal(svg.status, 200);
  assert.match(svg.headers['content-type'], /^image\/svg\+xml/);
  assert.match(svg.body, /^<svg /);
  assert.equal((await http(new URL('/favicon.svg', url).href)).status, 404, 'the icon stays behind the token');
});

// The note's own kit vocabulary carries JSON: a walkthrough scene holds arrays like
// rows":[["7","..."]]. The wikilink rewrite must never touch that payload, or the deck
// silently dies inside the reader ("El recorrido tiene un JSON inválido").
test("obsidianToMarkdown keeps walkthrough JSON payloads intact", () => {
  const markdown = [
    "# Nota",
    "",
    '<lk-walkthrough>',
    '<script type="application/json">',
    '{"title":"Dos filas","steps":[{"title":"a","text":"b","scene":{"grids":[{"x":1,"y":2,"cols":["a","b"],"rows":[["7","x"],["11","y"]]}]}}]}',
    "</script>",
    "</lk-walkthrough>",
    "",
    "Cómo leerlo: dos filas.",
    "",
    "Ver [[otra nota]] para más.",
  ].join("\n");
  const out = obsidianToMarkdown(markdown, mkdtempSync(join(tmpdir(), "note-")));
  assert.ok(out.includes('"rows":[["7","x"],["11","y"]]'), `payload corrupted: ${out.slice(out.indexOf('"rows"'), out.indexOf('"rows"') + 40)}`);
  assert.ok(out.includes("Ver otra nota para más."), "a real wikilink must still resolve");
  assert.ok(out.includes("Cómo leerlo: dos filas."), "the reading guide survives");
});

// The same payload can appear inside a fenced block (a sample of the format): it is shown,
// never rewritten, and never resolved into a link.
test("obsidianToMarkdown leaves fenced samples alone", () => {
  const markdown = ["# N", "", "```json", '{"rows":[["7"]]}', "```", "", "Ver [[otra]]"].join("\n");
  const out = obsidianToMarkdown(markdown, mkdtempSync(join(tmpdir(), "note-")));
  assert.ok(out.includes('{"rows":[["7"]]}'), "a fenced sample is not a payload to rewrite");
  assert.ok(out.includes("Ver otra"), "wikilinks outside the fence still resolve");
});

// The note is written in the kit's own vocabulary: without kit.css the browser falls back to
// raw inline markup (huge default buttons floating over the text), which is exactly the design
// the reader must never show. The page ships the stylesheet before app.css so the note keeps
// the kit's paper layout and app.css still wins for the page chrome.
test("the part page ships the kit stylesheet and scripts for the note's own elements", async () => {
  const { view, shutdown } = await setup();
  const result = await view({ topic: TOPIC, part: "p1" });
  const page = await http(result.structuredContent.url);
  assert.match(page.body, /<link rel="stylesheet" href="[^"]*kit\/kit\.css\?v=\d+">/, "kit.css must load before app.css");
  assert.match(page.body, /kit\/scene\.js\?v=\d+/, "scene.js must load so a deck can be drawn");
  assert.match(page.body, /kit\/kit\.js\?v=\d+/, "kit.js must load so the custom elements upgrade");
  assert.match(page.body, /kit\/stage\.css\?v=\d+/, "stage.css must load with the kit stylesheet");
  assert.match(page.body, /kit\/stage\.js\?v=\d+/, "stage.js must load so lk-stage upgrades");
  const kitAt = page.body.indexOf("kit/kit.css");
  const appAt = page.body.indexOf("app.css");
  assert.ok(kitAt !== -1 && appAt !== -1 && kitAt < appAt, "kit.css comes first, app.css refines it");
  await shutdown();
});

// A learner reported a control as still broken after it was fixed: the page cached app.css for
// an hour, so the deploy never reached their tab. Every view asset now carries a version stamp
// and must be revalidated, so the next load cannot show yesterday's stylesheet.
test("view assets are versioned and revalidated on every load", async () => {
  const { view, shutdown } = await setup();
  const result = await view({ topic: TOPIC, part: "p1" });
  const page = await http(result.structuredContent.url);
  assert.match(page.body, /app\.css\?v=\d+/, "app.css carries a version stamp");
  assert.match(page.body, /app\.js\?v=\d+/, "app.js carries the same stamp");
  const stamped = /app\.css\?v=(\d+)/.exec(page.body);
  const css = await http(`${result.structuredContent.base}app.css?v=${stamped[1]}`);
  assert.equal(css.status, 200);
  assert.equal(css.headers["cache-control"], "no-cache", "a deploy must be visible on the next load");
  await shutdown();
});

// A demo page under explicaciones/demos/ links the kit with a relative path
// (../../../kit/kit.js). Served through the reader, that climbs to
// <topic>/file/kit/..., so the same kit route must answer there or every deck in
// a demo page stays an unstyled, undrawn placeholder.
test("a demo page finds the kit through its own relative path", async () => {
  const { view, shutdown } = await setup();
  const result = await view({ topic: TOPIC, part: "p1" });
  const base = result.structuredContent.base;
  const viaTopic = await http(`${base}${TOPIC}/kit/kit.js`);
  assert.equal(viaTopic.status, 200);
  assert.match(viaTopic.headers["content-type"], /^text\/javascript/);
  assert.match(viaTopic.body, /lk-walkthrough/);
  const nested = await http(`${base}${TOPIC}/file/kit/kit.js`);
  assert.equal(nested.status, 200, "a deeper demo resolves one level further");
  const css = await http(`${base}${TOPIC}/kit/kit.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers["content-type"], /^text\/css/);
  assert.equal((await http(`${base}${TOPIC}/kit/nope.js`)).status, 404);
  assert.equal((await http(`${base}${TOPIC}/file/kit/..%2Fkit.css`)).status, 404);
  await shutdown();
});

// The reader draws a note figure with the engine the CLI uses, served beside the
// kit so the same file draws a still, a frame and a page.
test("the reader serves the visual engine beside the kit", async () => {
  const { view, shutdown } = await setup();
  const result = await view({ topic: TOPIC, part: "p1" });
  const base = result.structuredContent.base;
  const engine = await http(`${base}kit/visuals/draw.js`);
  assert.equal(engine.status, 200);
  assert.match(engine.headers["content-type"], /^text\/javascript/);
  assert.match(engine.body, /LKVisuals/);
  assert.match(engine.body, /function renderScene/);
  assert.equal((await http(`${base}${TOPIC}/kit/visuals/draw.js`)).status, 200, "a page under a topic resolves the same route");
  assert.equal((await http(`${base}${TOPIC}/file/kit/visuals/draw.js`)).status, 200, "a demo one level deeper does too");
  assert.equal((await http(`${base}kit/visuals/theme.mjs`)).status, 404, "only the classic engine file is served");
  assert.equal((await http(`${base}kit/visuals/nope.js`)).status, 404, "the route never guesses a file");
  await shutdown();
});

test("a regeneration backup refuses what a deletion refuses, and moves nothing on a refusal", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "regen-")));
  const topic = join(root, "redes");
  mkdirSync(join(topic, "explicaciones"), { recursive: true });
  writeFileSync(join(topic, "plan.json"), JSON.stringify({ topic: "Redes", parts: [{ id: "p1", title: "Capas", slug: "Capas", subtema: "1.1" }] }));
  writeFileSync(join(topic, "explicaciones", "Parte 1 - Capas.md"), "# Parte 1\n");

  assert.throws(() => backupPartForRegeneration(root, { topic: "../etc", part: "p1" }), /invalid topic id/);
  assert.throws(() => backupPartForRegeneration(root, { topic: "redes", part: "../p1" }), /invalid part id/);
  assert.throws(() => backupPartForRegeneration(root, { topic: "redes", part: "p9" }), /is not in the plan/);
  assert.throws(() => backupPartForRegeneration(root, { topic: "nada", part: "p1" }), /has no plan/);
  assert.equal(existsSync(join(root, ".papelera")), false, "a refused backup leaves no trash behind");
  assert.equal(existsSync(join(topic, "explicaciones", "Parte 1 - Capas.md")), true);

  // A part whose files are already gone is not an error: there is nothing to keep.
  rmSync(join(topic, "explicaciones", "Parte 1 - Capas.md"));
  assert.deepEqual(backupPartForRegeneration(root, { topic: "redes", part: "p1" }), { trash: "", moved: [] });
  assert.equal(existsSync(join(root, ".papelera")), false);
});

test("two regenerations in the same millisecond keep both previous versions", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "regen-")));
  const topic = join(root, "redes");
  mkdirSync(join(topic, "explicaciones"), { recursive: true });
  writeFileSync(join(topic, "plan.json"), JSON.stringify({ topic: "Redes", parts: [{ id: "p1", title: "Capas", slug: "Capas", subtema: "1.1" }] }));
  const page = join(topic, "explicaciones", "Parte 1 - Capas.html");
  const moment = new Date("2026-01-01T00:00:00.000Z");

  writeFileSync(page, "<p>primera version</p>");
  backupPartForRegeneration(root, { topic: "redes", part: "p1" }, moment);
  writeFileSync(page, "<p>segunda version</p>");
  backupPartForRegeneration(root, { topic: "redes", part: "p1" }, moment);

  // Both versions are the learner's earlier work: neither may overwrite the other.
  const kept = readdirSync(join(root, ".papelera"), { recursive: true })
    .map(String)
    .filter((name) => name.endsWith("Parte 1 - Capas.html"))
    .map((name) => readFileSync(join(root, ".papelera", name), "utf8"));
  assert.deepEqual(kept.sort(), ["<p>primera version</p>", "<p>segunda version</p>"]);
});

test("a rich page keeps its media controls inside the article and one number per index entry", { skip: playwright ? false : "playwright not installed" }, async (t) => {
  const { topic, view, shutdown } = await setup();
  mkdirSync(join(topic, "explicaciones"), { recursive: true });
  writeFileSync(
    join(topic, "explicaciones", "Parte 1 - Claves.html"),
    QUALIFYING_PAGE.replace('<h2>El 20% que rinde el 80%</h2>', '<h2>1. El 20% que rinde el 80%</h2>'),
  );
  const url = (await view({ topic: TOPIC, part: "p1" })).structuredContent.url;
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  await page.goto(url);
  await page.waitForTimeout(800);

  const layout = await page.evaluate(() => {
    const rect = (node) => {
      const r = node.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), width: Math.round(r.width) };
    };
    const main = document.querySelector("main");
    const audio = document.querySelector("lk-audio");
    const video = document.querySelector("lk-video");
    const toc = document.querySelector(".lk-toc");
    return {
      main: rect(main),
      title: rect(main.querySelector("h1")),
      audio: audio ? rect(audio) : null,
      video: video ? rect(video) : null,
      insideMain: !!document.querySelector("main lk-audio"),
      toc: toc ? rect(toc) : null,
      entries: [...document.querySelectorAll(".lk-toc li")].map((li) => li.textContent.trim()),
      page: document.documentElement.scrollWidth,
    };
  });

  // The audio and the video belong to the part: inside its measure, after the title.
  assert.equal(layout.insideMain, true, "the audio control is outside the article");
  for (const [name, control] of [["audio", layout.audio], ["video", layout.video]]) {
    assert.ok(control, `the page lost its ${name} control`);
    assert.ok(control.left >= layout.main.left - 1, `${name} starts left of the article: ${JSON.stringify(control)}`);
    assert.ok(control.right <= layout.main.right + 1, `${name} spills past the article: ${JSON.stringify(control)}`);
    assert.ok(control.top >= layout.title.top, `${name} sits above the title: ${JSON.stringify(control)}`);
  }

  // The list numbers the entries; a heading that already says "1." would count twice.
  assert.deepEqual(layout.entries, ["Ruta", "El 20% que rinde el 80%", "Mini-quiz"]);

  // A 180 px column broke a title into a lone word on a desktop screen.
  assert.ok(layout.toc.width >= 220, `the index is too narrow: ${layout.toc.width}px`);
  assert.ok(layout.toc.left >= layout.main.right, "the index covers the article");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  const phone = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(phone <= 390, `the phone page overflows horizontally: ${phone}px`);
  await shutdown();
});

// ── The learner's real conditions (#207) ─────────────────────────────────────
// Every figure gate ran in a light theme, a narrow column and the headless
// default font. The learner read the same pages on a black paper, in wide mode,
// with the reader's own serif, and the callouts pointed at the wrong glyphs.
// These tests render the part through the real reader — marked, DOMPurify,
// math.js, app.js, book.js and the kit — because a hand-built page cannot prove
// what the learner sees: rendering the note by hand turned the inline
// `<lk-math>` of a paragraph into a real element and swallowed the sentence.
const KIT_EXAMPLES = join(import.meta.dirname, "kit", "examples");
const SHOTS = "/tmp/207-shots";
const example = (name) => readFileSync(join(KIT_EXAMPLES, name), "utf8");
// The kit blocks of an example, verbatim: a part carries the same figures.
const kitBlocks = (name) => [...example(name).matchAll(/<lk-(?:scene|walkthrough)[\s\S]*?<\/lk-(?:scene|walkthrough)>/g)].map((m) => m[0]);

// A part as the learner read it: sections of prose with a scene and a deck.
function partNote() {
  const prose = (n) => `<section><h2>${n}. Una sección</h2>${"<p>El texto de la sección explica una idea y la deja dicha en una línea.</p>".repeat(12)}</section>`;
  return ["# Parte 1 — Claves", prose(1), `<section><h2>2. La fórmula</h2>${kitBlocks("formula-anotada.md")[0]}</section>`, prose(3), `<section><h2>4. La curva</h2>${kitBlocks("curva-gaussiana.md")[0]}</section>`, prose(5)].join("\n\n");
}

async function readerPart(t, markdown, { theme = "light", width = 900, height = 1000, wide = false } = {}) {
  const { topic, view } = await setup();
  writeFileSync(join(topic, "explicaciones", "Parte 1 - Claves.md"), markdown);
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width, height }, deviceScaleFactor: 2 });
  const result = await view({ topic: TOPIC, part: "p1" });
  await page.goto(`${result.structuredContent.url}?theme=${theme}`);
  await page.evaluate(() => document.fonts.ready);
  if (wide) await page.locator(".reading-toggle").click();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(120);
  return page;
}

// What the reader actually gets, measured in the browser: a callout whose guide
// does not end on its glyph, a stroke over a word, ink that does not contrast
// with its paper, a stage that drew nothing, a figure scaled above its viewBox.
const MEASURE = (theme) => {
  const out = { empty: [], missed: [], overlaps: [], faint: [], scaled: [], islands: [] };
  const night = theme === "dark" || theme === "black";
  const rgb = (value) => {
    const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/.exec(value);
    return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] } : null;
  };
  const lum = ({ r, g, b }) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => { const [hi, lo] = lum(a) > lum(b) ? [lum(a), lum(b)] : [lum(b), lum(a)]; return (hi + 0.05) / (lo + 0.05); };
  const paper = (node) => {
    for (let el = node; el; el = el.parentElement) {
      const c = rgb(getComputedStyle(el).backgroundColor);
      if (c && c.a > 0.9) return c;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  };
  const screen = (path, at) => {
    const m = path.getScreenCTM(), p = path.getPointAtLength(at);
    return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f };
  };
  const round = (n) => Math.round(n * 10) / 10;
  for (const stage of document.querySelectorAll(".lk-wt-stage, .lk-scene-stage, .lk-figure-stage")) {
    const svg = stage.querySelector("svg");
    if (!svg) { out.empty.push(`${stage.className}: no svg`); continue; }
    const box = svg.getBoundingClientRect();
    if (box.width < 40 || box.height < 40) out.empty.push(`${stage.className}: ${Math.round(box.width)}×${Math.round(box.height)}`);
    // Una figura crece hasta el ancho de una columna de lectura, con un tope de
    // 1,6× su viewBox: en modo ancho el deck ya no queda flotando pequeño dentro
    // del marco, y sus etiquetas nunca bajan del tamaño de lectura.
    const vb = svg.viewBox?.baseVal?.width || 0;
    if (vb && box.width / vb > 1.62) out.scaled.push(`${stage.className}: ${Math.round(box.width)}px para un viewBox de ${Math.round(vb)} (${round(box.width / vb)}×)`);
    // Un recorrido muestra un paso por vez: se mide cada paso, porque el que
    // nadie mira es donde el callout se desvía sin que se note.
    // #209: a scene is one surface with the page. In the night papers no white sheet is
    // drawn behind it and no piece of the drawing is filled white: that is the island.
    if (night) {
      const host = stage.closest("lk-scene, lk-figure, lk-walkthrough") ?? stage;
      const sheet = rgb(getComputedStyle(host).backgroundColor);
      if (sheet && sheet.a > 0.9 && sheet.r > 240 && sheet.g > 240 && sheet.b > 240) out.islands.push(`${stage.className}: la hoja de la escena es blanca sobre el papel ${theme}`);
      const white = [...svg.querySelectorAll("rect, circle, path")].filter((el) => {
        if (el.closest("marker")) return false;
        const fill = rgb(getComputedStyle(el).fill);
        return fill && fill.a > 0.9 && fill.r > 240 && fill.g > 240 && fill.b > 240;
      });
      if (white.length) out.islands.push(`${stage.className}: ${white.length} pieza(s) se pintan de blanco sobre el papel ${theme}`);
    }
    const steps = [...svg.querySelectorAll("[data-step]")];
    const shownNow = steps.map((g) => g.style.display);
    const passes = steps.length ? steps.map((_, i) => i + 1) : [0];
    for (const pass of passes) {
      steps.forEach((g) => { g.style.display = pass && Number(g.dataset.step) === pass ? "" : "none"; });
      const atoms = [...svg.querySelectorAll("tspan[data-atom]")].map((node) => ({ at: Number(node.dataset.atom), text: node.textContent, box: node.getBoundingClientRect() }));
      // A callout names its glyph; the guide has to end on that glyph's box.
      for (const guide of svg.querySelectorAll("[data-callout-guide]")) {
        const n = guide.dataset.calloutGuide;
        if (guide.dataset.atom === undefined) { out.missed.push(`la guía ${n} no declara su símbolo`); continue; }
        const path = guide.querySelector("path");
        const atom = atoms[Number(guide.dataset.atom)];
        if (!path || !atom || !atom.box.width) { out.missed.push(`la guía ${n} apunta al átomo ${guide.dataset.atom}, que no existe`); continue; }
        const tip = screen(path, path.getTotalLength());
        const b = atom.box;
        const gap = Math.hypot(Math.max(b.x - tip.x, 0, tip.x - b.right), Math.max(b.y - tip.y, 0, tip.y - b.bottom));
        if (gap > 3) out.missed.push(`la guía ${n} queda a ${round(gap)} px de «${atom.text}»`);
      }
      // The badge numbers are drawn over the guide that starts at their centre.
      const words = [...svg.querySelectorAll("text")]
        .filter((node) => !node.closest("[data-callout]"))
        .map((node) => ({ node, text: node.textContent.trim(), box: node.getBoundingClientRect() }))
        .filter((w) => w.text && w.box.width > 1);
      for (const path of svg.querySelectorAll("path[stroke]")) {
        if (path.closest("marker")) continue;
        // A stroke of a step nobody is looking at crosses nothing: its geometry still
        // answers getScreenCTM, so it has to be skipped by hand.
        if (path.closest("[data-step]")?.style.display === "none") continue;
        const total = path.getTotalLength?.() ?? 0;
        if (!total) continue;
        for (let i = 0; i <= 32; i++) {
          const p = screen(path, (total * i) / 32);
          const hit = words.find((w) => p.x > w.box.x + 2 && p.x < w.box.right - 2 && p.y > w.box.y + 2 && p.y < w.box.bottom - 2);
          if (hit) { out.overlaps.push(`un trazo cruza «${hit.text.slice(0, 24)}»`); break; }
        }
      }
      for (const word of words) {
        const ink = rgb(getComputedStyle(word.node).fill);
        if (!ink) continue;
        const c = ratio(ink, paper(word.node));
        if (c < 4.5) out.faint.push(`«${word.text.slice(0, 24)}» ${round(c)}:1`);
      }
    }
    steps.forEach((g, i) => { g.style.display = shownNow[i]; });
  }
  // #222: the classic deck follows the page paper in the night themes, and its own
  // words (title, caption, step buttons) read at 4.5:1 on it.
  for (const deck of document.querySelectorAll("lk-walkthrough")) {
    for (const node of deck.querySelectorAll(".lk-title, .lk-wt-caption strong, .lk-wt-caption p, .lk-wt-count, .lk-wt-bar button:not(:disabled):not(.lk-wt-dot), .lk-wt-full")) {
      if (!node.textContent.trim()) continue;
      const ink = rgb(getComputedStyle(node).color);
      if (!ink) continue;
      const c = ratio(ink, paper(node));
      if (c < 4.5) out.faint.push(`${node.className || node.tagName} del deck ${round(c)}:1`);
    }
  }
  return out;
};

const MATRIX = ["light", "dark", "black"].flatMap((theme) => [["narrow", 900, false], ["wide", 1920, true]].map(([size, width, wide]) => ({ theme, size, width, wide })));

// marked eats the backslash of `\;` `\!` `\,` before math.js sees it: the learner read
// «x+2=3; ⟹; x=3−2» and «, exp!(». The formula goes to KaTeX exactly as written, in
// the three forms a note uses: display dollars, inline dollars and the kit element.
test("spacing commands reach KaTeX untouched in $$, $ and <lk-math>", { skip: !playwright && "playwright not installed" }, async (t) => {
  const note = [
    "# Espacios", "",
    "Display: $$x\\;=\\;1$$", "",
    "Inline: $\\exp\\!(x)$ y fin.", "",
    "<lk-math display>x + 2 = 3 \\;\\Longrightarrow\\; x = 3 - 2 \\;\\Longrightarrow\\; x = 1</lk-math>", "",
    "Elemento en línea: <lk-math>\\exp\\!(x)\\,dx</lk-math> fin.", "",
  ].join("\n");
  const page = await readerPart(t, note);
  await page.locator(".katex").first().waitFor({ timeout: 15000 });
  await page.waitForFunction(() => document.querySelectorAll(".katex").length >= 4, null, { timeout: 15000 });
  const seen = await page.evaluate(() => [...document.querySelectorAll(".katex")].map((k) => k.querySelector("annotation")?.textContent ?? ""));
  assert.deepEqual(seen, [
    "x\\;=\\;1",
    "\\exp\\!(x)",
    "x + 2 = 3 \\;\\Longrightarrow\\; x = 3 - 2 \\;\\Longrightarrow\\; x = 1",
    "\\exp\\!(x)\\,dx",
  ]);
  // What the learner sees is the `.katex-html` layer: a stray «;» «!» or «,» there is the bug.
  const visible = await page.evaluate(() => [...document.querySelectorAll(".katex-html")].map((k) => k.textContent));
  assert.equal(visible.some((text) => /[;!,]/.test(text.replace(/[\u2061\u2063]/g, ""))), false, `a spacing command leaked into the formula: ${JSON.stringify(visible)}`);
});

// The reader's own prose must survive the reader: an inline `<lk-math>` inside a
// paragraph is a code span, not an element that swallows the sentence.
test("the part's prose reaches the reader whole, inline code included", { skip: !playwright && "playwright not installed" }, async (t) => {
  const page = await readerPart(t, example("formula-anotada.md"));
  await page.locator("lk-scene svg").waitFor();
  const prose = await page.locator(".prose p").last().textContent();
  assert.match(prose, /va con <lk-math> y su cuenta renglón a renglón/);
  assert.match(prose, /Nunca se escribe dos veces la misma fórmula/);
  assert.equal(await page.locator(".prose code", { hasText: "<lk-math>" }).count(), 1, "the inline code span is a code span");
});

test("every figure keeps its callouts on their glyphs, its stage drawn, its type at reading size and its ink readable, in every theme and width", { skip: !playwright && "playwright not installed" }, async (t) => {
  mkdirSync(SHOTS, { recursive: true });
  const articles = [
    ["formula-anotada", example("formula-anotada.md")],
    ["curva-gaussiana", example("curva-gaussiana.md")],
    ["formula-gaussiana", example("formula-gaussiana.md")],
    // An lk-figure names tones, not colours: it has to follow the night paper too.
    ["figura", `# Figura\n\n<lk-figure>\n<script type="application/json">\n${JSON.stringify({ title: "El almacén", aria: "Una rejilla con el robot y la salida", viewBox: "0 0 760 290", grids: [{ x: 16, y: 40, cols: 4, rows: 3, w: 82, h: 82, cells: [{ c: 0, r: 0, kind: "robot" }, { c: 3, r: 0, kind: "exit", label: "+1" }] }], arrows: [{ x1: 20, y1: 260, x2: 320, y2: 260, tone: "blue", label: "el robot sigue su política" }] })}\n</script>\n</lk-figure>\n`],
    ["parte", partNote()],
  ];
  for (const [name, markdown] of articles) {
    for (const { theme, size, width, wide } of MATRIX) {
      const page = await readerPart(t, markdown, { theme, width, wide });
      await page.locator("lk-scene svg, lk-walkthrough svg, lk-figure svg").first().waitFor();
      const seen = await page.evaluate(MEASURE, theme);
      const where = `${name} · ${theme} · ${size}`;
      assert.deepEqual(seen.empty, [], `${where}: una figura quedó sin dibujar`);
      assert.deepEqual(seen.missed, [], `${where}: un callout no termina en el símbolo que nombra`);
      assert.deepEqual(seen.overlaps, [], `${where}: un trazo cruza un texto`);
      assert.deepEqual(seen.faint, [], `${where}: la tinta de la figura no se lee sobre su papel`);
      assert.deepEqual(seen.scaled, [], `${where}: la figura se estira por encima de su viewBox`);
      assert.deepEqual(seen.islands, [], `${where}: la escena es una isla blanca sobre el papel de noche`);
      await page.screenshot({ path: join(SHOTS, `figura-${name}-${theme}-${size}.png`), fullPage: true });
      const deck = page.locator("lk-walkthrough").first();
      if (name === "curva-gaussiana" && await deck.count()) {
        mkdirSync(STORY_SHOTS, { recursive: true });
        await deck.scrollIntoViewIfNeeded();
        await deck.screenshot({ path: join(STORY_SHOTS, `curva-gaussiana-${theme}-${size}-walkthrough.png`) });
      }
    }
  }
});

// A callout names the symbol it points at. An x coordinate measured against one
// font is what put ① on «=» and ⑥ on nothing in the learner's reader.
test("the gated examples anchor every callout to a symbol, never to an x coordinate", () => {
  const specs = kitBlocks("formula-anotada.md").filter((block) => block.startsWith("<lk-scene")).map((block) => JSON.parse(/<script type="application\/json">([\s\S]*?)<\/script>/.exec(block)[1]));
  const callouts = specs.flatMap((spec) => spec.scene.callouts ?? []);
  assert.ok(callouts.length > 0, "formula-anotada.md has no callouts");
  for (const callout of callouts) {
    assert.ok(Number.isInteger(callout.at) || typeof callout.symbol === "string", `el callout ${callout.n} no declara su símbolo`);
    assert.equal(callout.to, undefined, `el callout ${callout.n} todavía apunta a una coordenada`);
  }
});

// Wide mode is two columns; a deck that is not told to cross them is split in
// two, and the learner saw only its title with an empty stage beside it.
test("a walkthrough in wide mode renders its stage in place, once, with readable buttons", { skip: !playwright && "playwright not installed" }, async (t) => {
  const page = await readerPart(t, partNote(), { width: 1920, height: 1080, wide: true });
  const deck = page.locator("lk-walkthrough").first();
  await deck.locator("svg").waitFor();
  const seen = await deck.evaluate((node) => {
    const stage = node.querySelector(".lk-wt-stage");
    const bar = node.querySelector(".lk-wt-bar");
    const prev = bar.querySelector("button");
    const rgb = (value) => { const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/.exec(value); return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] } : null; };
    const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const paper = (el) => { for (let n = el; n; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c && c.a > 0.9) return c; } return { r: 255, g: 255, b: 255, a: 1 }; };
    const [hi, lo] = [lum(rgb(getComputedStyle(prev).color)), lum(paper(prev))].sort((a, b) => b - a);
    const box = stage.getBoundingClientRect();
    return {
      fragments: node.getClientRects().length,
      span: getComputedStyle(node).columnSpan,
      breakInside: getComputedStyle(node).breakInside,
      stage: [Math.round(box.width), Math.round(box.height)],
      title: node.querySelector(".lk-title").getBoundingClientRect().y,
      bar: bar.getBoundingClientRect().y,
      contrast: Math.round(((hi + 0.05) / (lo + 0.05)) * 10) / 10,
    };
  });
  assert.equal(seen.span, "all", "el deck no cruza las columnas: se parte entre ellas y su título queda en una con el escenario en la otra");
  assert.equal(seen.breakInside, "avoid", "el deck no está protegido de partirse entre columnas");
  assert.equal(seen.fragments, 1, "el deck se parte entre las dos columnas");
  assert.ok(seen.stage[0] > 100 && seen.stage[1] > 100, `el escenario quedó vacío: ${seen.stage}`);
  assert.ok(seen.title < seen.bar, "el título quedó debajo de sus controles");
  assert.ok(seen.contrast >= 4.5, `el botón «Anterior» no se lee sobre su papel: ${seen.contrast}:1`);
  await page.screenshot({ path: join(SHOTS, "wide-deck.png"), fullPage: true });
});

// A piece is a figure: in wide mode it crosses both columns like a scene, so the
// «Cómo leerlo» line the author writes under it stays under it (#287). Without the
// span the deck fitted in one column and the line landed at the top of the other:
// the learner read «Cómo leerlo: las tarjetas comparan…» above a figure that was
// not the one it described.
test("a piece crosses both columns and keeps its «Cómo leerlo» under it", { skip: !playwright && "playwright not installed" }, async (t) => {
  const cartas = `<lk-cards>
<script type="application/json">
{"title":"Orientaciones de los ejes","cards":[
 {"id":"row","verdict":"ok","pill":"FILA","title":"Dirección fila","draw":{"refs":[{"text":"row","icon":"read","tone":"green"}],"target":{"text":"horizontal"}},"reason":"Lee de izquierda a derecha"},
 {"id":"col","verdict":"no","pill":"COLUMNA","title":"Dirección columna","draw":{"refs":[{"text":"column","icon":"write","tone":"amber"}],"target":{"text":"vertical"}},"reason":"Lee de arriba hacia abajo"}
]}
</script>
</lk-cards>`;
  const prosa = (n) => `## ${n}. Una sección\n\n${"El texto de la sección explica una idea y la deja dicha en una línea.\n\n".repeat(10)}`;
  const note = `# Parte 1 — Claves\n\n${prosa(1)}\n${cartas}\n\nCómo leerlo: las tarjetas comparan las dos orientaciones de los ejes.\n\n${prosa(2)}`;
  const page = await readerPart(t, note, { width: 1920, height: 1080, wide: true });
  const seen = await page.evaluate(() => {
    const cards = document.querySelector("lk-cards");
    const caption = cards.nextElementSibling;
    const figure = cards.getBoundingClientRect();
    const pie = caption.getBoundingClientRect();
    const prose = document.querySelector(".prose");
    const proseBox = prose.getBoundingClientRect();
    return {
      columns: getComputedStyle(prose).columnCount,
      span: getComputedStyle(cards).columnSpan,
      caption: (caption.textContent || "").trim().slice(0, 40),
      shared: Math.round(Math.min(figure.right, pie.right) - Math.max(figure.left, pie.left)),
      below: Math.round(pie.top - figure.bottom),
      // Una columna de la prosa es su ancho menos el hueco entre las dos.
      columnWidth: (proseBox.width - parseFloat(getComputedStyle(prose).columnGap || "0")) / 2,
      figureWidth: Math.round(figure.width),
    };
  });
  assert.equal(seen.columns, "2", "the wide reader is two columns");
  assert.match(seen.caption, /^Cómo leerlo/, `the line under the deck is not its caption: ${seen.caption}`);
  assert.equal(seen.span, "all", "la pieza no cruza las columnas: su pie deja de estar debajo de ella");
  assert.ok(seen.shared > 0, `el pie quedó fuera de la franja de su figura: ${seen.shared}px`);
  assert.ok(seen.below >= 0 && seen.below < 64, `el pie quedó a ${seen.below}px de su figura`);
  assert.ok(seen.figureWidth >= seen.columnWidth * 1.2, `la pieza mide ${seen.figureWidth}px y una columna ${Math.round(seen.columnWidth)}px: no ocupa las dos`);
  await page.screenshot({ path: join(SHOTS, "wide-piece-caption.png"), fullPage: true });
});

// Full screen is where the letters are meant to grow. From wide mode the deck
// kept its 320 px column and the figure stayed a thumbnail on a 1920 px screen.
test("full screen grows the figure from wide mode", { skip: !playwright && "playwright not installed" }, async (t) => {
  const page = await readerPart(t, partNote(), { width: 1920, height: 1080, wide: true });
  const deck = page.locator("lk-walkthrough").first();
  await deck.locator("svg").waitFor();
  await deck.getByRole("button", { name: "Pantalla completa" }).click();
  await page.waitForFunction(() => document.fullscreenElement?.classList.contains("lk-walkthrough"));
  await page.waitForTimeout(250);
  const full = await deck.evaluate((node) => {
    const svg = node.querySelector("svg").getBoundingClientRect();
    return { w: Math.round(svg.width), h: Math.round(svg.height), screen: [innerWidth, innerHeight] };
  });
  assert.ok(full.h >= full.screen[1] * 0.5 || full.w >= full.screen[0] * 0.5, `la figura no creció en pantalla completa: ${full.w}×${full.h} en ${full.screen.join("×")}`);
  await page.screenshot({ path: join(SHOTS, "wide-deck-fullscreen.png") });
});

// ── Formulas and exercises, step by step (#209) ─────────────────────────────
// The learner asked for the formula to be shown whole and then symbol by symbol,
// and for a worked exercise to show the arrow that moves a term across the
// equation. Both are the same `<lk-story>` furniture: a header with the formula
// or equation, a stage with the actors and the movement, a narrator and a player.
// These tests render both examples through the real reader in every theme and
// width, step through every step, and measure what the learner sees: a tag whose
// elbow does not land on its piece, a moving-term arrow that does not start and
// end on the two measured boxes, a label below the reading size, a figure that
// grew past its cap.
const STORY_SHOTS = "/tmp/vl-shots";
const STORY_MATRIX = ["light", "dark", "black"].flatMap((theme) => [
  { theme, size: "narrow", width: 900, wide: false },
  { theme, size: "wide", width: 1920, wide: true },
  // El teléfono es el ancho que el alumno usa de verdad: la cabecera se mide ahí
  // entera, no solo en la columna de escritorio (#243).
  { theme, size: "phone", width: 390, wide: false },
]);

const STORY_MEASURE = (_card, { theme, size: phoneSize }) => {
  const phone = phoneSize === "phone";
  const out = { empty: [], missed: [], moves: [], tiny: [], scaled: [], focus: [], faint: [], islands: [], small: [], header: [], pieces: [] };
  const gap = (p, b) => Math.hypot(Math.max(b.x - p.x, 0, p.x - b.right), Math.max(b.y - p.y, 0, p.y - b.bottom));
  const rgb = (value) => {
    const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/.exec(value);
    return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] } : null;
  };
  const lum = ({ r, g, b }) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => { const [hi, lo] = lum(a) > lum(b) ? [lum(a), lum(b)] : [lum(b), lum(a)]; return (hi + 0.05) / (lo + 0.05); };
  const paper = (node) => {
    for (let el = node; el; el = el.parentElement) {
      const c = rgb(getComputedStyle(el).backgroundColor);
      if (c && c.a > 0.9) return c;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  };
  const night = theme === "dark" || theme === "black";
  for (const story of document.querySelectorAll("lk-story")) {
    const svg = story.querySelector("svg");
    if (!svg) { out.empty.push("lk-story: no svg"); continue; }
    const box = svg.getBoundingClientRect();
    if (box.width < 40 || box.height < 40) out.empty.push(`lk-story: ${Math.round(box.width)}×${Math.round(box.height)}`);
    const vb = svg.viewBox?.baseVal?.width || 0;
    if (vb && box.width / vb > 1.62) out.scaled.push(`lk-story: ${Math.round(box.width)}px para un viewBox de ${Math.round(vb)}`);
    const scale = vb ? box.width / vb : 1;
    // One surface: the stage has no paper of its own, and it fills the card it lives in.
    const card = story.getBoundingClientRect();
    const stage = story.querySelector(".lk-story-stage");
    const panel = stage.getBoundingClientRect();
    const stagePaper = rgb(getComputedStyle(stage).backgroundColor);
    const cardPaper = paper(story);
    if (stagePaper && stagePaper.a > 0.05 && ratio(stagePaper, cardPaper) > 1.05) out.islands.push(`el escenario pinta ${getComputedStyle(stage).backgroundColor} sobre una tarjeta ${JSON.stringify(cardPaper)}`);
    if (panel.width < card.width - 4) out.islands.push(`el escenario mide ${Math.round(panel.width)} px en una tarjeta de ${Math.round(card.width)} px`);
    // The drawing is centred in its panel, not pushed to a side.
    if (Math.abs((box.left + box.right) / 2 - (panel.left + panel.right) / 2) > 2) out.islands.push("el dibujo no queda centrado en su escenario");
    const steps = [...svg.querySelectorAll("[data-step]")];
    const shownNow = steps.map((g) => g.style.display);
    for (const pass of steps.map((_, i) => i + 1)) {
      steps.forEach((g) => { g.style.display = Number(g.dataset.step) === pass ? "" : "none"; });
      const step = steps.find((g) => Number(g.dataset.step) === pass);
      for (const tag of step.querySelectorAll("[data-tag-to]")) {
        const target = step.querySelector(`[data-actor="${tag.dataset.tagTo}"], [data-box-id="${tag.dataset.tagTo}"], [data-label-id="${tag.dataset.tagTo}"], [data-icon-id="${tag.dataset.tagTo}"], [data-callout="${tag.dataset.tagTo}"]`);
        const elbow = tag.querySelector("[data-elbow]");
        if (!target || !elbow) { out.missed.push(`el rótulo «${tag.dataset.tagText}» no tiene destino`); continue; }
        const end = elbow.getPointAtLength(elbow.getTotalLength());
        const m = elbow.getScreenCTM();
        const p = { x: m.a * end.x + m.c * end.y + m.e, y: m.b * end.x + m.d * end.y + m.f };
        const gapPx = gap(p, target.getBoundingClientRect());
        if (gapPx > 3) out.missed.push(`el rótulo «${tag.dataset.tagText}» queda a ${Math.round(gapPx)} px de su pieza`);
      }
      // #217: props, state marks and result marks are anchored and inside the canvas.
      {
        const vbox = svg.viewBox.baseVal;
        const inside = (b) => Math.min(b.x - vbox.x, b.y - vbox.y, vbox.x + vbox.width - (b.x + b.width), vbox.y + vbox.height - (b.y + b.height));
        const touch = (a, b) => !(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
        const actors = [...step.querySelectorAll("[data-actor]")].map((a) => ({ id: a.dataset.actor, b: a.getBBox() }));
        const props = [...step.querySelectorAll("[data-prop-id]")].map((p) => ({ id: p.dataset.propId, on: p.dataset.propOn, b: p.getBBox(), missing: p.dataset.propMissing }));
        for (const p of props) {
          if (p.missing) { out.pieces.push(`la pieza ${p.id} nombra a ${p.missing}, que no está en el paso`); continue; }
          if (!p.b.width) { out.pieces.push(`la pieza ${p.id} no dibuja nada`); continue; }
          if (inside(p.b) < 12) out.pieces.push(`la pieza ${p.id} queda a ${Math.round(inside(p.b))}u del borde del lienzo`);
          for (const a of actors) if (touch(p.b, a.b)) out.pieces.push(`la pieza ${p.id} se encima sobre ${a.id}`);
          for (const o of props) if (o.id !== p.id && o.b.width && touch(p.b, o.b)) out.pieces.push(`la pieza ${p.id} se encima sobre ${o.id}`);
        }
        for (const glyph of step.querySelectorAll("[data-state-mark] text, [data-mark-kind] text")) {
          const b = glyph.getBBox();
          if (inside(b) < 12) out.pieces.push(`la marca ${glyph.textContent} queda a ${Math.round(inside(b))}u del borde del lienzo`);
          for (const a of actors) if (touch(b, a.b)) out.pieces.push(`la marca ${glyph.textContent} se encima sobre ${a.id}`);
          for (const p of props) if (p.b.width && touch(b, p.b)) out.pieces.push(`la marca ${glyph.textContent} se encima sobre ${p.id}`);
        }
        for (const a of step.querySelectorAll('[data-actor][data-state="invalid"]')) {
          if (!a.querySelector("[data-strike]")) out.pieces.push(`el actor inválido ${a.dataset.actor} no está tachado`);
        }
      }
      for (const move of step.querySelectorAll("[data-move-from]")) {
        const from = step.querySelector(`[data-actor="${move.dataset.moveFrom}"], [data-prop-id="${move.dataset.moveFrom}"]`);
        const to = step.querySelector(`[data-actor="${move.dataset.moveTo}"], [data-prop-id="${move.dataset.moveTo}"]`);
        const path = move.querySelector("[data-move-path]");
        if (!from || !to || !path) { out.moves.push(`el movimiento ${move.dataset.moveFrom}→${move.dataset.moveTo} no tiene sus actores`); continue; }
        const m = path.getScreenCTM();
        const at = (len) => { const p = path.getPointAtLength(len); return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f }; };
        const start = at(0), end = at(path.getTotalLength());
        const startGap = gap(start, from.getBoundingClientRect());
        const endGap = gap(end, to.getBoundingClientRect());
        if (startGap > 3) out.moves.push(`la flecha de «${move.dataset.moveVerb}» no empieza en ${move.dataset.moveFrom} (${Math.round(startGap)} px)`);
        if (endGap > 3) out.moves.push(`la flecha de «${move.dataset.moveVerb}» no termina en ${move.dataset.moveTo} (${Math.round(endGap)} px)`);
      }
      for (const t of step.querySelectorAll("text")) {
        const text = t.textContent.trim();
        const size = Number(t.getAttribute("font-size")) || 0;
        if (!text || !size) continue;
        const px = size * scale;
        if (px < 14) out.tiny.push(`«${text.slice(0, 20)}» a ${px.toFixed(1)} px`);
        const ink = rgb(getComputedStyle(t).fill);
        if (ink) {
          const c = ratio(ink, cardPaper);
          if (c < 4.5) out.faint.push(`«${text.slice(0, 20)}» ${Math.round(c * 10) / 10}:1`);
        }
      }
      // In the night papers no white surface is drawn: a white fill is the island.
      if (night) {
        for (const el of step.querySelectorAll("rect, circle, path")) {
          if (el.closest("marker")) continue;
          const fill = rgb(getComputedStyle(el).fill);
          if (fill && fill.a > 0.9 && fill.r > 240 && fill.g > 240 && fill.b > 240) { out.islands.push("una pieza del escenario se pinta de blanco sobre el papel de noche"); break; }
        }
      }
      out.focus.push({ step: pass, focused: [...story.querySelectorAll(".lk-token[data-focus='1']")].map((t) => t.dataset.atom) });
    }
    steps.forEach((g, i) => { g.style.display = shownNow[i]; });
    // The narrator and the header equation are the most readable things on the card.
    const size = (selector) => parseFloat(getComputedStyle(story.querySelector(selector)).fontSize);
    if (size(".lk-story-narrator") < 17) out.small.push(`el narrador mide ${size(".lk-story-narrator")} px (mínimo 17)`);
    // La ecuación nunca baja del suelo de lectura (14 px): primero se escala para
    // caber entera y, por debajo del suelo, se parte por tokens (#243). El mínimo de
    // 22 px de #222 cede ante la línea entera: una cabecera de 21 px que se lee
    // completa es mejor que una de 28 px cortada por los dos lados.
    if (size(".lk-story-formula") < 14) out.small.push(`la ecuación de la cabecera mide ${size(".lk-story-formula")} px (mínimo 14)`);
    // #222: en la columna de escritorio la cabecera es UNA línea. Un grupo resaltado
    // no la parte ni separa sus letras: conserva el ancho que tiene sin resaltar.
    // En el teléfono la línea se escala y, por debajo del suelo, se parte por tokens:
    // lo que se mide ahí es que nada quede cortado.
    const formula = story.querySelector(".lk-story-formula");
    if (formula) {
      const tokens = [...formula.querySelectorAll(".lk-token")];
      const headBox = story.querySelector(".lk-story-head")?.getBoundingClientRect();
      if (headBox) {
        const inside = (r) => r.left >= headBox.left - 0.5 && r.right <= headBox.right + 0.5 && r.top >= headBox.top - 0.5 && r.bottom <= headBox.bottom + 0.5;
        for (const t of tokens) {
          const r = t.getBoundingClientRect();
          if (!r.width && !r.height) continue;
          if (!inside(r)) out.header.push(`«${t.textContent.trim().slice(0, 24)}» se sale de la cabecera (${Math.round(r.left - headBox.left)} … ${Math.round(r.right - headBox.right)})`);
        }
        const lit = formula.querySelector(".lk-token-focus");
        if (lit) {
          const r = lit.getBoundingClientRect();
          if (r.left < headBox.left - 0.5 || r.right > headBox.right + 0.5) out.header.push(`el token resaltado «${lit.textContent.trim().slice(0, 24)}» no se ve entero`);
        }
        if (formula.scrollWidth > formula.clientWidth + 1) out.header.push(`la cabecera se desliza (${formula.scrollWidth} > ${formula.clientWidth}): escálala o pártela por tokens`);
      }
      const tops = tokens.map((t) => Math.round(t.getBoundingClientRect().top));
      if (!phone && Math.max(...tops) - Math.min(...tops) > 4) out.header.push(`la ecuación se parte en ${new Set(tops).size} líneas`);
      const line = parseFloat(getComputedStyle(formula).lineHeight) || parseFloat(getComputedStyle(formula).fontSize) * 1.5;
      if (!phone && formula.clientHeight > line * 1.4) out.header.push(`la cabecera mide ${formula.clientHeight} px de alto para una línea de ${Math.round(line)} px`);
      const extent = () => tokens.length ? tokens[tokens.length - 1].getBoundingClientRect().right - tokens[0].getBoundingClientRect().left : 0;
      const focused = tokens.filter((t) => t.dataset.focus === "1");
      for (const t of focused) {
        const spacing = getComputedStyle(t).letterSpacing;
        if (spacing !== "normal" && parseFloat(spacing) !== 0) out.header.push(`el átomo resaltado «${t.textContent}» separa sus letras (${spacing})`);
      }
      if (focused.length) {
        const lit = extent();
        const was = focused.map((t) => t.className);
        focused.forEach((t) => { t.className = "lk-token"; delete t.dataset.focus; });
        const plain = extent();
        focused.forEach((t, i) => { t.className = was[i]; t.dataset.focus = "1"; });
        if (Math.abs(lit - plain) > Math.max(3, plain * 0.01)) out.header.push(`resaltar un grupo cambia el ancho de la ecuación: ${Math.round(plain)} → ${Math.round(lit)} px`);
      }
    }
    const chip = story.querySelector(".lk-story-narrator .lk-chip");
    if (chip && parseFloat(getComputedStyle(chip).fontSize) < 15) out.small.push("las fichas del narrador bajan de 15 px");
  }
  return out;
};

// The focus ids each step declares, read from the example's JSON, so the header
// highlight is checked against the step it belongs to.
const storyFocus = (markdown) => {
  const spec = JSON.parse(/<lk-story>[\s\S]*?<script type="application\/json">([\s\S]*?)<\/script>/.exec(markdown)[1]);
  return spec.steps.map((step) => step.focus ?? []);
};

const STORY_EXAMPLES = [["formula-gaussiana", "formula-gaussiana.md"], ["derivacion-x", "derivacion-x.md"], ["propiedad-rust", "propiedad-rust.md"], ["prestamos-rust", "prestamos-rust.md"], ["plsql-transaccion", "plsql-transaccion.md"], ["bayes-mil-personas", "bayes-mil-personas.md"]];

for (const [name, file] of STORY_EXAMPLES) {
  test(`the ${name} walkthrough anchors every tag and moving term and keeps its labels at reading size, in every theme and width`, { skip: !playwright && "playwright not installed" }, async (t) => {
    mkdirSync(STORY_SHOTS, { recursive: true });
    const markdown = example(file);
    const focus = storyFocus(markdown);
    for (const { theme, size, width, wide } of STORY_MATRIX) {
      const page = await readerPart(t, markdown, { theme, width, wide });
      const story = page.locator("lk-story").first();
      await story.locator("svg").waitFor();
      const steps = await story.locator(".lk-story-seg").count();
      for (let s = 0; s < steps; s++) {
        if (s > 0) await story.getByRole("button", { name: "Paso siguiente" }).click();
        await story.locator(".lk-story-count").filter({ hasText: `${s + 1} / ${steps}` }).waitFor();
        await page.waitForTimeout(60);
        const seen = await story.evaluate(STORY_MEASURE, { theme, size, width });
        const where = `${name} · ${theme} · ${size} · paso ${s + 1}`;
        assert.deepEqual(seen.empty, [], `${where}: el recorrido quedó sin dibujar`);
        assert.deepEqual(seen.missed, [], `${where}: un rótulo no termina en su pieza`);
        assert.deepEqual(seen.moves, [], `${where}: la flecha del término no empieza y termina en sus dos cajas medidas`);
        assert.deepEqual(seen.tiny, [], `${where}: una etiqueta se dibuja por debajo del tamaño de lectura`);
        assert.deepEqual(seen.scaled, [], `${where}: la figura creció por encima de su tope`);
        assert.deepEqual(seen.islands, [], `${where}: el recorrido no es una sola hoja (isla blanca o escenario que no llena la tarjeta)`);
        assert.deepEqual(seen.faint, [], `${where}: la tinta del escenario no se lee sobre el papel`);
        assert.deepEqual(seen.small, [], `${where}: el narrador o la cabecera bajan del tamaño de lectura`);
        assert.deepEqual(seen.header, [], `${where}: la cabecera se parte en dos líneas o el resaltado separa sus letras`);
        assert.deepEqual(seen.pieces, [], `${where}: una pieza, un ✓ o un ✗ queda fuera del lienzo, sin su actor o encima de otra pieza`);
        const focused = seen.focus.find((f) => f.step === s + 1)?.focused ?? [];
        assert.deepEqual(focused, focus[s], `${where}: la cabecera no resalta los átomos del paso`);
        // The story itself, never the full page: a full-page capture drags the fixed
        // progress bar and the wide-mode button into the middle of the figure.
        await story.screenshot({ path: join(STORY_SHOTS, `${name}-${theme}-${size}-paso-${s + 1}.png`) });
        if ((theme === "black" && wide) || (theme === "light" && !wide)) {
          await story.scrollIntoViewIfNeeded();
          await page.screenshot({ path: join(STORY_SHOTS, `${name}-${theme}-${size}-paso-${s + 1}-vista.png`) });
        }
      }
      await page.close();
    }
  });
}

// ── Visual pieces: verdict cards, memory, tables, sets (#218–#221) ───────────
// Each piece is drawn by the real reader in every theme and width, and measured
// with the same function the gates use (`measurePiece`): nothing off the canvas,
// no word over another, no connector that misses its cell or crosses a word, ink
// that reads on its paper, no white island on the night papers. A story that
// draws a piece is stepped, and every step is measured and photographed.
const PIECE_SHOTS = "/tmp/vp-shots";
const PIECE_MATRIX = [
  ...STORY_MATRIX,
  { theme: "light", size: "phone", width: 390, wide: false },
  { theme: "black", size: "phone", width: 390, wide: false },
];
// The study view keeps the kit's elements (#261): a note with a frequency tree gets the tree in the
// real reader, drawn by the kit, not an element the sanitiser strips.
test("a note with a frequency tree renders the tree in the real reader", { skip: !playwright && "playwright not installed" }, async (t) => {
  const page = await readerPart(t, example("bayes-mil-personas.md"));
  const tree = page.locator("lk-tree").first();
  await tree.locator(".lk-tsvg").waitFor();
  assert.equal(await tree.locator(".lk-tnode").count(), 7, "one node per group");
  assert.equal(await tree.locator(".lk-tbranch").count(), 6, "one branch per split");
});

const PIECE_HOSTS = "lk-cards, lk-memory, lk-tables, lk-venn, lk-tree";
// What each kind owes the learner beyond the generic measure.
const PIECE_ASSERTS = {
  "lk-memory": async (host, _size, where) => {
    const seen = await host.evaluate((node) => [...node.querySelectorAll(".lk-mstep")].map((step) => ({
      badge: step.querySelector(".lk-mbadge")?.textContent,
      code: Boolean(step.querySelector(".lk-mcode")?.textContent),
      live: step.querySelectorAll("svg path[data-from][data-to]").length,
      dead: step.querySelectorAll("svg path[data-from]:not([data-to])").length,
      crosses: step.querySelectorAll(".lk-mcross").length,
    })));
    assert.ok(seen.length >= 2, `${where}: the diagram has no steps`);
    seen.forEach((step, i) => {
      assert.equal(step.badge, String(i + 1), `${where}: step ${i + 1} is not numbered`);
      assert.ok(step.code, `${where}: step ${i + 1} does not repeat its code line`);
      assert.equal(step.crosses, step.dead, `${where}: step ${i + 1} has a dead pointer without its ✗`);
    });
  },
  "lk-cards": async (host, size, where) => {
    const seen = await host.evaluate((node) => {
      const cards = [...node.querySelectorAll(".lk-card")];
      const tops = cards.map((c) => Math.round(c.getBoundingClientRect().top));
      const red = (c) => { const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(getComputedStyle(c).borderTopColor); return m ? +m[1] > +m[2] + 40 && +m[1] > +m[3] : false; };
      return { n: cards.length, distinctTops: new Set(tops).size, failing: cards.filter((c) => c.dataset.verdict === "no").map(red), passing: cards.filter((c) => c.dataset.verdict === "ok").map(red) };
    });
    assert.ok(seen.failing.every(Boolean) && !seen.passing.some(Boolean), `${where}: the failing card is not the only one tinted red`);
    if (seen.n >= 2) {
      if (size === "phone") assert.equal(seen.distinctTops, seen.n, `${where}: the cards do not stack on a phone`);
      else assert.ok(seen.distinctTops < seen.n, `${where}: the cards do not sit side by side`);
    }
  },
  // #252: two joined tables stack below the side-by-side width, and sit side by side above it.
  "lk-tables": async (host, size, where) => {
    const seen = await host.evaluate((node) => {
      const join = node.querySelector(".lk-tjoin");
      const tables = join ? [...join.querySelectorAll(":scope > .lk-ttable")] : [];
      return {
        joined: tables.length === 2,
        stacked: join?.dataset.layout === "stack",
        sameRow: tables.length === 2 && Math.abs(tables[0].getBoundingClientRect().top - tables[1].getBoundingClientRect().top) < 2,
      };
    });
    if (!seen.joined) return;
    if (size === "phone") assert.ok(seen.stacked, `${where}: the two tables sit side by side on a phone`);
    else assert.ok(seen.sameRow, `${where}: the two tables stack although the column fits them side by side`);
  },
};
// Pieces the example draws: [selector, owner, how many steps to photograph].
// The learner's real part (#252) is the fixture, not an example: two tables joined on a 390 px column.
const PIECE_EXAMPLES = [["bayes-mil-personas", "bayes-mil-personas.md"], ["prestamos-rust", "prestamos-rust.md"], ["memoria-string-rust", "memoria-string-rust.md"], ["sql-join-videojuegos", "sql-join-videojuegos.md"], ["sql-group-by", "sql-group-by.md"], ["sql-venn-joins", "sql-venn-joins.md"], ["plsql-parte-1-v3", "../test/fixtures/plsql-parte-1-v3.md"]];
// Every kit example that draws lk-tables is in the matrix, so a new one cannot skip the phone width.
test("every kit example that draws lk-tables is in the visual matrix", () => {
  const drawn = readdirSync(KIT_EXAMPLES, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    // `lk-tablestep` is a different element: match the whole tag name.
    .filter((file) => /<lk-tables[\s>]/.test(example(file)));
  assert.ok(drawn.length >= 1, "no kit example draws lk-tables");
  for (const file of drawn) assert.ok(PIECE_EXAMPLES.some(([, owner]) => owner === file), `${file} draws lk-tables but is not in the piece matrix`);
});

for (const [name, file] of PIECE_EXAMPLES) {
  test(`the ${name} pieces pass the measure in every theme and width`, { skip: !playwright && "playwright not installed" }, async (t) => {
    mkdirSync(PIECE_SHOTS, { recursive: true });
    const markdown = example(file);
    for (const { theme, size, width, wide } of PIECE_MATRIX) {
      const page = await readerPart(t, markdown, { theme, width, wide });
      await page.locator(".lk-p, lk-story svg").first().waitFor();
      const hosts = page.locator(`${PIECE_HOSTS}, lk-story`);
      const count = await hosts.count();
      assert.ok(count > 0, `${name} · ${theme} · ${size}: the reader drew no piece`);
      for (let h = 0; h < count; h++) {
        const host = hosts.nth(h);
        const tag = await host.evaluate((node) => node.tagName.toLowerCase());
        const where = `${name} · ${theme} · ${size} · ${tag}`;
        if (tag === "lk-story") {
          const steps = await host.locator(".lk-story-seg").count();
          for (let s = 0; s < steps; s++) {
            if (s > 0) await host.getByRole("button", { name: "Paso siguiente" }).click();
            await host.locator(".lk-story-count").filter({ hasText: `${s + 1} / ${steps}` }).waitFor();
            await page.waitForTimeout(60);
            if (!(await host.locator(".lk-story-piece:visible").count())) continue;
            const { problems } = await host.evaluate(measurePiece);
            assert.deepEqual(problems, [], `${where} · paso ${s + 1}`);
            await host.screenshot({ path: join(PIECE_SHOTS, `${name}-${tag}-${theme}-${size}-paso-${s + 1}.png`) });
          }
        } else {
          await host.locator(".lk-p").first().waitFor();
          const { problems } = await host.evaluate(measurePiece);
          assert.deepEqual(problems, [], where);
          await PIECE_ASSERTS[tag]?.(host, size, where);
          await host.screenshot({ path: join(PIECE_SHOTS, `${name}-${tag}-${theme}-${size}.png`) });
        }
      }
      await page.close();
    }
  });
}

// A story that draws a piece also owns the whole screen: the piece grows with it and
// every step stays measured (nothing clipped by the full-screen stage).
test("full screen keeps every piece step inside the canvas and measured", { skip: !playwright && "playwright not installed" }, async (t) => {
  mkdirSync(PIECE_SHOTS, { recursive: true });
  for (const [name, file] of PIECE_EXAMPLES) {
    const markdown = example(file);
    const storyJson = /<lk-story>[\s\S]*?<script type="application\/json">([\s\S]*?)<\/script>/.exec(markdown)?.[1];
    if (!storyJson || !JSON.parse(storyJson).steps.some((step) => ["cards", "memory", "tables", "venn"].some((k) => step.stage?.[k]))) continue;
    const page = await readerPart(t, markdown, { theme: "black", width: 1920, height: 1080, wide: true });
    const story = page.locator("lk-story").first();
    await story.locator(".lk-story-stage .lk-p").first().waitFor();
    const steps = await story.locator(".lk-story-seg").count();
    await story.evaluate((node) => node.requestFullscreen?.());
    await page.waitForFunction(() => document.fullscreenElement?.tagName === "LK-STORY");
    await page.waitForTimeout(250);
    for (let s = 0; s < steps; s++) {
      if (s > 0) await story.getByRole("button", { name: "Paso siguiente" }).click();
      await story.locator(".lk-story-count").filter({ hasText: `${s + 1} / ${steps}` }).waitFor();
      await page.waitForTimeout(120);
      const { problems } = await story.evaluate(measurePiece);
      assert.deepEqual(problems, [], `${name} · pantalla completa · paso ${s + 1}`);
      const clipped = await story.evaluate((node) => {
        const stage = node.querySelector(".lk-story-stage").getBoundingClientRect();
        const piece = node.querySelector(".lk-story-piece:not([hidden]) .lk-p").getBoundingClientRect();
        return piece.top < stage.top - 1 || piece.bottom > stage.bottom + 1 ? `la pieza mide ${Math.round(piece.height)} px en un escenario de ${Math.round(stage.height)} px` : "";
      });
      assert.equal(clipped, "", `${name} · pantalla completa · paso ${s + 1}`);
      await page.screenshot({ path: join(PIECE_SHOTS, `${name}-black-fullscreen-paso-${s + 1}.png`) });
    }
    await page.close();
  }
});

test("full screen grows every walkthrough and keeps their labels at reading size", { skip: !playwright && "playwright not installed" }, async (t) => {
  mkdirSync(STORY_SHOTS, { recursive: true });
  for (const [name, file] of STORY_EXAMPLES) {
    const page = await readerPart(t, example(file), { theme: "black", width: 1920, height: 1080, wide: true });
    const story = page.locator("lk-story").first();
    await story.locator("svg").waitFor();
    await story.getByRole("button", { name: "Paso siguiente" }).click();
    await page.waitForTimeout(80);
    await story.evaluate((node) => node.requestFullscreen?.());
    await page.waitForFunction(() => document.fullscreenElement?.tagName === "LK-STORY");
    await page.waitForTimeout(250);
    const full = await story.evaluate((node) => {
      const svg = node.querySelector("svg");
      const box = svg.getBoundingClientRect();
      const scale = svg.viewBox?.baseVal?.width ? box.width / svg.viewBox.baseVal.width : 1;
      const labels = [...node.querySelectorAll("svg text")].map((t) => ({
        text: t.textContent.trim(),
        px: (Number(t.getAttribute("font-size")) || 0) * scale,
      })).filter((l) => l.text);
      const html = [...node.querySelectorAll(".lk-story-formula, .lk-story-narrator, .lk-story-player")].map((el) => ({ text: el.className, px: parseFloat(getComputedStyle(el).fontSize) }));
      return { w: Math.round(box.width), h: Math.round(box.height), screen: [innerWidth, innerHeight], labels: [...labels, ...html] };
    });
    assert.ok(full.h >= full.screen[1] * 0.4 || full.w >= full.screen[0] * 0.4, `la figura no creció en pantalla completa: ${full.w}×${full.h} en ${full.screen.join("×")}`);
    const tiny = full.labels.filter((l) => l.px && l.px < 14);
    assert.deepEqual(tiny, [], `${name}: una etiqueta se dibuja por debajo del tamaño de lectura en pantalla completa`);
    await page.screenshot({ path: join(STORY_SHOTS, `${name}-black-fullscreen.png`) });
    await page.close();
  }
});

// The six icon kinds the kit draws: each one has to put visible ink on the
// stage in the reader, in every theme and width. The robot of «El problema que
// solo existe en el tiempo» was declared at x 8 with size 56, so half of it sat
// outside the viewBox and the SVG clipped it; the icon's default white fill on
// white paper left only a 2-unit outline. Both are fixed: the tone's soft fill
// and a centre kept inside the canvas.
test("all six icon kinds draw visible ink in the reader, in every theme and width", { skip: !playwright && "playwright not installed" }, async (t) => {
  mkdirSync(STORY_SHOTS, { recursive: true });
  const kinds = ["robot", "house", "doc", "person", "coin", "gear"];
  const spec = {
    viewBox: "0 0 760 200",
    title: "Los seis iconos",
    caption: "Cada icono dibuja su objeto con la tinta de su tono.",
    scene: { icons: kinds.map((kind, i) => ({ kind, id: kind, x: 70 + i * 124, y: 90, size: 56, tone: ["blue", "green", "amber", "red", "blue", "green"][i] })) },
  };
  const markdown = `# Los seis iconos\n\nUn icono se dibuja con la tinta de su tono.\n\n<lk-scene>\n<script type="application/json">\n${JSON.stringify(spec)}\n</script>\n</lk-scene>\n`;
  for (const { theme, size, width, wide } of STORY_MATRIX) {
    const page = await readerPart(t, markdown, { theme, width, wide });
    await page.locator("lk-scene svg").waitFor();
    const seen = await page.evaluate((kinds) => {
      const svg = document.querySelector("lk-scene svg");
      const vb = svg.viewBox.baseVal;
      return kinds.map((kind) => {
        const g = svg.querySelector(`[data-icon="${kind}"]`);
        if (!g) return { kind, why: "no se dibujó" };
        const b = g.getBBox();
        const inside = b.x >= vb.x - 1 && b.y >= vb.y - 1 && b.x + b.width <= vb.x + vb.width + 1 && b.y + b.height <= vb.y + vb.height + 1;
        const inked = [...g.querySelectorAll("circle, path, rect")].some((el) => {
          const fill = el.getAttribute("fill");
          const stroke = el.getAttribute("stroke");
          return (fill && fill !== "#ffffff" && fill !== "none") || (stroke && stroke !== "#ffffff" && stroke !== "none");
        });
        return { kind, w: b.width, h: b.height, inside, inked };
      });
    }, kinds);
    const where = `${theme} · ${size}`;
    assert.deepEqual(seen.filter((s) => s.why || s.w < 10 || s.h < 10), [], `${where}: un icono no dibuja tinta`);
    assert.deepEqual(seen.filter((s) => !s.inside), [], `${where}: un icono queda fuera del lienzo`);
    assert.deepEqual(seen.filter((s) => !s.inked), [], `${where}: un icono no tiene tinta`);
    await page.screenshot({ path: join(STORY_SHOTS, `iconos-${theme}-${size}.png`), fullPage: true });
    await page.close();
  }
});

// ── #228 the scenario explorer: a system map whose focus follows the steps ───
// The learner's reference draws every actor of a scenario once and then moves the
// camera with a numbered step list. The explorer does the same with our own pieces:
// the active step focuses its actors, the map says what travels, the details panel
// tells the step and the log fills as it advances. This renders the worked example
// through the real reader in every theme and width, steps through all of it, and
// measures what the learner sees with the same function the gates use.
const EXPLORER_SHOTS = "/tmp/se-shots";
const EXPLORER_MATRIX = ["light", "dark", "black"].flatMap((theme) => [
  { theme, size: "narrow", width: 900, wide: false },
  { theme, size: "wide", width: 1920, wide: true },
  { theme, size: "phone", width: 390, wide: false },
]);
const explorerSpec = (markdown) => JSON.parse(/<lk-explorer[\s\S]*?<script type="application\/json">([\s\S]*?)<\/script>/.exec(markdown)[1]);

// The note is what the learner reads (#265). A page the tutor wrote beside it is served only when it passes
// the same gates as the note and carries every figure the note has. The bench page of #264 does neither: it
// drops the note's story and turns the mini-quiz into a numbered list, so the learner gets the note instead.
const BENCH265 = join(import.meta.dirname, "..", "..", "tools", "register", "fixtures", "bench265");
const TCP_PART = "Parte 1 - El saludo inicial y los números de secuencia";
const viewData = (html) => {
  const match = /<script type="application\/json" id="view-data">([\s\S]*?)<\/script>/.exec(html);
  return match ? JSON.parse(match[1]) : undefined;
};
// The bench's TCP part as a vault folder; a test replaces the note or the page when it needs another one.
function tcpTopic(root, { note, page } = {}) {
  const topic = join(root, "tcp-handshake");
  cpSync(join(BENCH265, "tcp-handshake"), topic, { recursive: true });
  if (note !== undefined) writeFileSync(join(topic, "explicaciones", `${TCP_PART}.md`), note);
  if (page !== undefined) writeFileSync(join(topic, "explicaciones", `${TCP_PART}.html`), page);
  return topic;
}
const cleanNote = readFileSync(join(BENCH265, "clean", "tcp-handshake.md"), "utf8");
const cleanPage = readFileSync(join(BENCH265, "clean", "tcp-handshake.html"), "utf8");

test("the bench page that drops the note's story is refused: the learner gets the note and its interactive quiz", async () => {
  const { root, view } = await setup();
  tcpTopic(root);
  const result = await view({ topic: "tcp-handshake", part: "p1" });
  const data = viewData(await fetch(result.structuredContent.url).then((r) => r.text()));
  assert.ok(data, "the bench page was served instead of the note");
  assert.match(data.markdown, /<lk-story[\s>]/, "the note's story did not reach the reader");
  assert.equal(data.quiz?.questions.length, 3, "the mini-quiz is not the interactive quiz");
});

test("a page that passes the gates and carries every figure of the note is served as the learner's page", async () => {
  const { root, view } = await setup();
  tcpTopic(root, { note: cleanNote, page: cleanPage });
  const result = await view({ topic: "tcp-handshake", part: "p1" });
  const served = await fetch(result.structuredContent.url).then((r) => r.text());
  assert.equal(viewData(served), undefined, "a page that passes the gates was replaced by the note");
  assert.match(served, /<lk-story[\s>]/);
});

test("a page that passes the gates but drops a figure of the note is refused", async () => {
  const { root, view } = await setup();
  tcpTopic(root, { note: cleanNote, page: cleanPage.replace(/<lk-cards>[\s\S]*?<\/lk-cards>/, "") });
  const result = await view({ topic: "tcp-handshake", part: "p1" });
  const data = viewData(await fetch(result.structuredContent.url).then((r) => r.text()));
  assert.ok(data, "a page without the note's cards was served");
});

test("the note's mini-quiz is drawn once, as the interactive quiz", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { root, view } = await setup();
  tcpTopic(root);
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1000, height: 900 } });
  const result = await view({ topic: "tcp-handshake", part: "p1" });
  await page.goto(result.structuredContent.url);
  await page.locator("fieldset.quiz-question").first().waitFor({ timeout: 5000 });
  assert.equal(await page.locator("fieldset.quiz-question").count(), 3, "the interactive quiz does not carry the three questions");
  assert.equal(await page.locator(".prose li", { hasText: "¿Por qué el cliente genera" }).count(), 0, "the note's numbered mini-quiz is drawn beside the interactive one");
  assert.equal(await page.getByRole("heading", { name: "Mini-quiz" }).count(), 1, "the mini-quiz heading is doubled");
});

test("the scenario explorer follows its steps in every theme and width, in both views and full screen", { skip: !playwright && "playwright not installed" }, async (t) => {
  // La matriz cubre las tres tintas en los tres anchos: estrecho, ancho y teléfono.
  assert.deepEqual(EXPLORER_MATRIX.map(({ theme, size }) => `${theme}-${size}`).sort(), ["black-narrow", "black-phone", "black-wide", "dark-narrow", "dark-phone", "dark-wide", "light-narrow", "light-phone", "light-wide"], "la matriz del explorador no cubre las tres tintas en los tres anchos");
  mkdirSync(EXPLORER_SHOTS, { recursive: true });
  const markdown = example("abrir-una-pagina.md");
  const spec = explorerSpec(markdown);
  for (const { theme, size, width, wide } of EXPLORER_MATRIX) {
    const page = await readerPart(t, markdown, { theme, width, wide });
    const host = page.locator("lk-explorer").first();
    await host.locator(".lk-p").waitFor();
    // The reader's reading-progress line is a 2 px fixed bar at the top of the viewport. A tall piece
    // is captured from a viewport that starts inside it, so the bar lands across the control row in the
    // image. The review shots show the explorer only: the bar stays in the reader, hidden here.
    await page.addStyleTag({ content: "progress.lk-progress { display: none !important; }" });
    const steps = await host.locator(".lk-xstep").count();
    assert.equal(steps, spec.steps.length, `${theme} · ${size}: el explorador no dibujó todos sus pasos`);
    // El diseño de la columna en el lector real: con sitio, la lista, el mapa y el panel van
    // en fila; en un teléfono, el mapa, el panel, la lista y el registro, uno debajo de otro.
    const box = (sel) => host.locator(sel).first().evaluate((n) => { const r = n.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; });
    const [list, map, details, log] = [await box(".lk-xlist"), await box(".lk-xmap"), await box(".lk-xdetails"), await box(".lk-xlog")];
    const hostWidth = Math.round(await host.evaluate((n) => n.getBoundingClientRect().width));
    if (size === "phone") assert.ok(map.b <= details.t + 1 && details.b <= list.t + 1 && list.b <= log.t + 1, `${theme} · ${size}: el teléfono no apila mapa, panel, lista y registro (host ${hostWidth}px)`);
    else assert.ok(list.r <= map.l + 1 && map.r <= details.l + 1, `${theme} · ${size}: la lista, el mapa y el panel no van en fila (host ${hostWidth}px)`);
    for (let s = 0; s < steps; s++) {
      if (s) await host.getByRole("button", { name: "Paso siguiente" }).click();
      await host.locator(".lk-xpos").filter({ hasText: `${s + 1} / ${steps}` }).waitFor();
      await page.waitForTimeout(80);
      const where = `explorador · ${theme} · ${size} · paso ${s + 1}`;
      const { problems } = await host.evaluate(measurePiece);
      assert.deepEqual(problems, [], where);
      const seen = await host.evaluate(() => ({
        focused: [...document.querySelectorAll(".lk-xactor[data-focus='1']")].map((c) => c.dataset.actor).sort(),
        travel: document.querySelector(".lk-xtravel").textContent,
        log: [...document.querySelectorAll(".lk-xlogrow")].filter((r) => !r.hidden).length,
        title: document.querySelector(".lk-xtitle")?.textContent,
        rows: document.querySelectorAll(".lk-xrow").length,
      }));
      assert.deepEqual(seen.focused, [...(spec.steps[s].focus ?? [])].sort(), `${where}: el mapa no enfoca a los actores del paso`);
      assert.equal(seen.travel, spec.steps[s].travels.label, `${where}: el mapa no dice qué viaja`);
      assert.equal(seen.title, spec.steps[s].title, `${where}: el panel no cuenta el paso`);
      assert.equal(seen.rows, spec.steps[s].details.rows.length, `${where}: el panel no muestra sus filas`);
      assert.equal(seen.log, s + 1, `${where}: el registro no tiene una fila por paso`);
      // The screenshots the review asks for: black × wide, every step; light × phone,
      // the first and the last.
      if ((theme === "black" && wide) || (theme === "light" && size === "phone" && (s === 0 || s === steps - 1))) {
        await host.screenshot({ path: join(EXPLORER_SHOTS, `explorador-${theme}-${size}-paso-${s + 1}.png`) });
      }
    }
    // The second view of the same flow: one lifeline per actor, one arrow per step.
    await host.getByRole("button", { name: "Ver la secuencia" }).click();
    await page.waitForTimeout(150);
    const seq = await host.evaluate(measurePiece);
    assert.deepEqual(seq.problems, [], `explorador · ${theme} · ${size} · secuencia`);
    const arrows = await host.evaluate(() => [...document.querySelectorAll(".lk-xseqarrow")].map((p) => (p.getAttribute("d") || "").length));
    assert.equal(arrows.length, spec.steps.length, `${theme} · ${size}: la secuencia no dibuja una flecha por paso`);
    assert.ok(arrows.every((len) => len > 8), `${theme} · ${size}: una flecha de la secuencia no une dos vidas`);
    await host.getByRole("button", { name: "Ver la secuencia" }).click();
    await page.waitForTimeout(120);
    // Full screen: the explorer takes the screen, the map grows with it and every
    // piece of the map stays measured.
    const before = await host.evaluate((node) => Math.round(node.querySelector(".lk-xmap").getBoundingClientRect().width));
    await host.evaluate((node) => node.requestFullscreen?.());
    await page.waitForFunction(() => document.fullscreenElement?.tagName === "LK-EXPLORER");
    await page.waitForTimeout(250);
    const full = await host.evaluate((node) => {
      const map = node.querySelector(".lk-xmap").getBoundingClientRect();
      return { host: Math.round(node.getBoundingClientRect().width), w: Math.round(map.width), h: Math.round(map.height), screen: [innerWidth, innerHeight] };
    });
    assert.ok(full.host >= full.screen[0] * 0.85, `${theme} · ${size}: el explorador no ocupa la pantalla (${full.host} en ${full.screen[0]})`);
    // En un teléfono la pantalla completa es la misma pantalla: el mapa no puede
    // crecer más allá de su ancho, así que se le pide el ancho útil de la ventana.
    assert.ok(full.w >= Math.min(before, Math.round(full.screen[0] * 0.85)), `${theme} · ${size}: el mapa se encogió en pantalla completa (${before} → ${full.w})`);
    assert.ok(full.w >= 320, `${theme} · ${size}: el mapa no creció en pantalla completa (${full.w}×${full.h})`);
    const fullProblems = await host.evaluate(measurePiece);
    assert.deepEqual(fullProblems.problems, [], `explorador · ${theme} · ${size} · pantalla completa`);
    await page.screenshot({ path: join(EXPLORER_SHOTS, `explorador-${theme}-${size}-pantalla-completa.png`) });
    await page.close();
  }
});

// #338: a demo reports its own height and the reader frames it to that height, between 320 and 900 px. The bridge
// adds the reporter to every demo page it serves, so no demo carries it; a demo that never reports keeps its frame.
const DEMO_HEIGHT_MARKER = "learning-demo-height";
const demoPage = (body, style = "margin:0") => `<!doctype html><html><head><meta charset="utf-8"></head><body style="${style}">${body}</body></html>`;

test("a demo page is served with the height reporter, and only demo pages are", async () => {
  const { topic, view, shutdown } = await setup();
  writeFileSync(join(topic, "explicaciones", "demos", "p1-claves.html"), "<!doctype html><html><head><title>demo</title></head><body><p>demo</p></body></html>");
  writeFileSync(join(topic, "notas.html"), "<p>no es demo</p>");
  const url = (await view({ topic: TOPIC, part: "p1" })).structuredContent.url;
  const served = await http(new URL("file/explicaciones/demos/p1-claves.html", url).href);
  assert.equal(served.status, 200);
  assert.equal(served.headers["content-security-policy"], "sandbox allow-scripts", "a demo keeps its sandbox");
  assert.equal(served.headers["content-length"], String(Buffer.byteLength(served.body)));
  assert.equal(served.body.split("<script>").length - 1, 1, "one reporter per demo page");
  assert.ok(served.body.includes(DEMO_HEIGHT_MARKER), "the reporter posts the height");
  assert.ok(served.body.indexOf("<script>") < served.body.indexOf("</head>"), "the reporter sits in the head");
  assert.match(served.body, /<p>demo<\/p>/);
  // Any other HTML page of the topic is not served through the file route at all, so none can take the reporter.
  const other = await http(new URL("file/notas.html", url).href);
  assert.equal(other.status, 404, "a page outside explicaciones/demos/ is not served as a file");
  await shutdown();
});

// The reader page of the fixture part at one viewport. `demo` answers the demo route in place of the bridge: a fixture
// that reports on its own terms, or a page that never reports.
async function readerFrame(t, url, viewport, demo) {
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  if (demo !== undefined) {
    await page.route("**/file/explicaciones/demos/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "content-security-policy": "sandbox allow-scripts" }, body: demo }),
    );
  }
  await page.goto(url);
  const frame = page.locator('iframe[title="p1-claves.html"]');
  await frame.waitFor();
  return { page, frame, errors };
}
// The frame's height as the reader set it: the demo's own viewport, without the frame's border.
const frameHeight = (frame) => frame.evaluate((el) => el.clientHeight);
const waitForFrameHeight = (page, height) =>
  page.waitForFunction((h) => document.querySelector('iframe[title="p1-claves.html"]')?.clientHeight === h, height, { timeout: 4000 });
// Whether the demo's own document scrolls inside its frame.
async function demoScrolls(frame) {
  const demo = await (await frame.elementHandle()).contentFrame();
  return demo.evaluate(() => document.documentElement.scrollHeight > window.innerHeight);
}

test("a demo's frame takes the height the demo reports, between 320 and 900 px", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { view, shutdown } = await setup();
  const url = (await view({ topic: TOPIC, part: "p1" })).structuredContent.url;
  for (const [reported, expected] of [[1200, 900], [400, 400], [100, 320]]) {
    const demo = `<!doctype html><html><body><script>parent.postMessage({ type: "${DEMO_HEIGHT_MARKER}", height: ${reported} }, "*");</script></body></html>`;
    const { page, frame, errors } = await readerFrame(t, url, { width: 1200, height: 900 }, demo);
    await waitForFrameHeight(page, expected);
    assert.equal(await frameHeight(frame), expected, `a demo reporting ${reported} px`);
    assert.deepEqual(errors, [], "the reader raises no page error");
  }
  await shutdown();
});

test("the reporter sizes a demo to its content: a short demo has no scrollbar, a tall one scrolls at 900 px", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { topic, view, shutdown } = await setup();
  const url = (await view({ topic: TOPIC, part: "p1" })).structuredContent.url;
  const demos = join(topic, "explicaciones", "demos", "p1-claves.html");
  writeFileSync(demos, demoPage('<div style="height:400px"></div>'));
  const short = await readerFrame(t, url, { width: 1200, height: 900 });
  await waitForFrameHeight(short.page, 400);
  assert.equal(await frameHeight(short.frame), 400, "a 400 px demo gets 400 px");
  assert.equal(await demoScrolls(short.frame), false, "a 400 px demo has no scrollbar");
  writeFileSync(demos, demoPage('<div style="height:1200px"></div>'));
  const tall = await readerFrame(t, url, { width: 1200, height: 900 });
  await waitForFrameHeight(tall.page, 900);
  assert.equal(await frameHeight(tall.frame), 900, "a 1200 px demo gets the 900 px cap");
  assert.equal(await demoScrolls(tall.frame), true, "above the cap the demo scrolls");
  await shutdown();
});

test("a demo that never reports keeps the frame its stylesheet gives it, with no error", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { view, shutdown } = await setup();
  const url = (await view({ topic: TOPIC, part: "p1" })).structuredContent.url;
  const silent = "<!doctype html><html><body><p>sin informe</p></body></html>";
  const wide = await readerFrame(t, url, { width: 1200, height: 900 }, silent);
  await (await wide.frame.elementHandle()).contentFrame().then((demo) => demo.waitForLoadState("load"));
  // The stylesheet's height is the frame's border box; the demo's own viewport is the border's width shorter.
  const outer = (frame) => frame.evaluate((el) => el.getBoundingClientRect().height);
  assert.equal(await outer(wide.frame), 420, "the desktop frame keeps its 420 px");
  assert.deepEqual(wide.errors, []);
  await wide.page.setViewportSize({ width: 390, height: 844 });
  await wide.page.waitForTimeout(300);
  assert.equal(await outer(wide.frame), 360, "the phone frame keeps its 360 px");
  assert.deepEqual(wide.errors, []);
  await shutdown();
});

test("a phone width recomputes a demo's frame, and a wide screen shrinks it again", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { topic, view, shutdown } = await setup();
  const url = (await view({ topic: TOPIC, part: "p1" })).structuredContent.url;
  const prose = "Una frase de la demo que se repite para ocupar varias líneas en un teléfono. ".repeat(12);
  writeFileSync(join(topic, "explicaciones", "demos", "p1-claves.html"), demoPage(`<p>${prose}</p>`, "margin:0;padding:20px;font:16px/1.5 sans-serif"));
  const { page, frame, errors } = await readerFrame(t, url, { width: 1200, height: 900 });
  await page.waitForTimeout(500);
  const wide = await frameHeight(frame);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  const phone = await frameHeight(frame);
  assert.ok(phone > wide, `a narrow screen wraps the text into more lines (${wide} → ${phone})`);
  assert.equal(await demoScrolls(frame), false, "the phone frame fits the demo");
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.waitForTimeout(500);
  assert.equal(await frameHeight(frame), wide, "back on a wide screen the frame shrinks to its content");
  assert.deepEqual(errors, []);
  await shutdown();
});

// #348: runnable languages are the merged catalogue filtered by image presence.
function catalogueFile(entries) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "bridge-catalogue-")));
  const file = join(dir, "runners.json");
  writeFileSync(file, JSON.stringify(entries));
  return file;
}

const presenceStub = (log) => [
  "#!/bin/sh",
  `printf '%s\\n' "$*" >> ${JSON.stringify(log)}`,
  'if [ "$1" = "image" ] && [ "$2" = "inspect" ]; then',
  '  case "$3" in',
  '    *present*) exit 0 ;;',
  '    *) echo "Error: No such image: $3" >&2; exit 1 ;;',
  '  esac',
  'fi',
  'if [ "$1" = "pull" ]; then exit 0; fi',
  "exit 1",
  "",
].join("\n");

test("the runnable list, the pull line and the pull action come from the merged catalogue (#348)", async (t) => {
  const log = join(realpathSync(mkdtempSync(join(tmpdir(), "docker-pull-"))), "calls.log");
  t.after(dockerStub(presenceStub(log)));
  const builtinFile = catalogueFile({ python: { image: "python-builtin:348", file: "main.py", run: "python3 main.py", size: "~18 MB" } });
  const machineFile = catalogueFile({
    python: { image: "python-missing:348", file: "main.py", run: "python3 main.py", size: "~19 MB" },
    rust: { image: "rust-present:348", file: "main.rs", run: "./main", size: "~20 MB" },
    cobol: { image: "", file: "main.cbl", run: "cobc -x main.cbl" },
  });
  const { topic, view } = await setup({ runnersFile: builtinFile, machineRunnersFile: machineFile, env: {} });
  writeFileSync(join(topic, "runners.json"), JSON.stringify({ go: { image: "go-present:348", file: "main.go", run: "go run main.go", size: "~25 MB" } }));
  codeExercise(topic, "plsql");
  const result = await view({ topic: TOPIC, part: "codigo/bloque" });
  assert.equal(result.isError, false);
  const url = base(result);
  // The reader asks this endpoint as it loads; it is what warms the cached list the page carries.
  const listed = JSON.parse((await http(`${url}api/runners?topic=${encodeURIComponent(TOPIC)}`)).body);
  const page = codeViewData((await http(result.structuredContent.url)).body);
  assert.ok(page.runnable.includes("rust"), "the machine overlay is in the page's runnable list");
  assert.ok(page.runnable.includes("go"), "the topic overlay is in the page's runnable list");
  assert.equal(page.runnable.includes("python"), false, "a missing image is not runnable here");
  assert.match(page.warnings.join(" "), /cobol/);

  assert.deepEqual(listed.runnable.slice().sort(), ["go", "rust"]);
  const python = listed.languages.find((l) => l.language === "python");
  assert.equal(python.present, false);
  assert.equal(python.pull, "docker pull python-missing:348");
  assert.equal(python.size, "~19 MB");
  assert.doesNotMatch(existsSync(log) ? readFileSync(log, "utf8") : "", /^pull /m, "a page or a listing never pulls an image");

  const asked = await codePost(url, "api/code/pull", { language: "python", topic: TOPIC });
  assert.equal(asked.status, 200);
  assert.ok(["pulling", "done"].includes(JSON.parse(asked.body).state));
  for (let i = 0; i < 40 && !/^pull python-missing:348$/m.test(existsSync(log) ? readFileSync(log, "utf8") : ""); i++) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.match(readFileSync(log, "utf8"), /^pull python-missing:348$/m, "only the explicit action pulls");
  // El estado de la descarga avanza en segundo plano: se espera a que llegue, no se asume el instante.
  let status = JSON.parse((await http(`${url}api/code/pull?language=python&topic=${encodeURIComponent(TOPIC)}`)).body);
  for (let i = 0; i < 80 && status.state === "pulling"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    status = JSON.parse((await http(`${url}api/code/pull?language=python&topic=${encodeURIComponent(TOPIC)}`)).body);
  }
  assert.equal(status.state, "done", "a finished pull is a state, not an error dump");
  assert.equal(typeof status.message, "string");
});

test("a topic overlay adds a language that runs, without touching the builtins (#348)", async (t) => {
  t.after(dockerStub([
    "#!/bin/sh",
    'if [ "$1" = "image" ]; then exit 0; fi',
    'if [ "$1" = "run" ]; then',
    '  work=""',
    '  while [ "$#" -gt 0 ]; do',
    '    if [ "$1" = "-v" ]; then work="${2%%:*}"; fi',
    "    shift",
    "  done",
    '  for f in "$work"/.judge/in/*; do',
    '    i=$(basename "$f")',
    '    printf "listo\\n" > "$work/.judge/out/$i.out"',
    '    printf "" > "$work/.judge/out/$i.err"',
    '    printf "0 1\\n" > "$work/.judge/meta/$i"',
    "  done",
    "  exit 0",
    "fi",
    "exit 1",
    "",
  ].join("\n")));
  const builtinFile = catalogueFile({ python: { image: "python-builtin:348", file: "main.py", run: "python3 main.py" } });
  const { topic, view } = await setup({ runnersFile: builtinFile, env: {} });
  writeFileSync(join(topic, "runners.json"), JSON.stringify({ rust: { image: "rust-topic:348", file: "main.rs", run: "cat main.rs" } }));
  codeExercise(topic, "rust");
  const result = await view({ topic: TOPIC, part: "codigo/bloque" });
  const page = codeViewData((await http(result.structuredContent.url)).body);
  assert.equal(page.exercise.lenguaje, "rust");
  assert.equal(page.exercise.ejecutable, true);
  const run = await codePost(base(result), "api/code/run", { topic: TOPIC, exercise: "bloque", code: "fn main() {}" });
  assert.equal(run.status, 200);
  assert.equal(JSON.parse(run.body).aprobados, 1, "the topic runner really graded the answer");
});

test("a seeded sqlite exercise runs, grades and is saved through the reader (#348)", { skip: spawnSync("docker", ["image", "inspect", loadRunners().sqlite.image]).status !== 0 && "sqlite image is not installed" }, async () => {
  const { topic, host, view } = await setup({ env: {} });
  const dir = join(topic, "codigo", "consulta");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "setup.sql"), "CREATE TABLE alumnos(nombre TEXT);\nINSERT INTO alumnos(nombre) VALUES ('Grace'), ('Ada');\n");
  writeFileSync(join(dir, "ejercicio.json"), JSON.stringify({
    titulo: "Alumnos ordenados",
    enunciado: "Escribe la consulta que devuelve los nombres en orden alfabético.",
    lenguaje: "sqlite",
    setupFile: "setup.sql",
    parte: "p1",
    tests: [{ nombre: "orden", entrada: "", salida: "Ada\nGrace\n" }],
  }));
  const result = await view({ topic: TOPIC, part: "codigo/consulta" });
  const page = codeViewData((await http(result.structuredContent.url)).body);
  assert.equal(page.exercise.ejecutable, true);
  assert.equal(page.exercise.setupFile, "setup.sql");
  const url = base(result);
  const code = "SELECT nombre FROM alumnos ORDER BY nombre;\n";
  const run = await codePost(url, "api/code/run", { topic: TOPIC, exercise: "consulta", code });
  assert.equal(run.status, 200);
  assert.equal(JSON.parse(run.body).aprobados, 1);
  const submitted = await codePost(url, "submit", { topic: TOPIC, exercise: "consulta", code, kind: "code" });
  assert.equal(JSON.parse(submitted.body).score, "1/1");
  assert.equal(JSON.parse(readFileSync(join(dir, "entregas", "001.json"), "utf8")).codigo, code);
  assert.equal(host.sent.length, 1);
});

test("learning_view exports the merged catalogue's runnable languages for the tutor (#348)", async (t) => {
  t.after(dockerStub(presenceStub(join(realpathSync(mkdtempSync(join(tmpdir(), "docker-tool-"))), "calls.log"))));
  const builtinFile = catalogueFile({ python: { image: "python-tool-missing:348", file: "main.py", run: "python3 main.py" } });
  const machineFile = catalogueFile({ rust: { image: "rust-tool-present:348", file: "main.rs", run: "./main" } });
  const { view } = await setup({ runnersFile: builtinFile, machineRunnersFile: machineFile, env: {} });
  const result = await view({ topic: TOPIC });
  assert.equal(result.isError, false);
  assert.ok(result.structuredContent.runnable.includes("rust"), "the tool's own list is accurate on first call, without a page warming it");
  assert.equal(result.structuredContent.runnable.includes("python"), false);
  assert.match(result.content[0].text, /Ejecutables aquí: rust/);
  assert.ok(Array.isArray(result.structuredContent.runners));
});

test("a missing setupFile is an honest no-run, not a 500 (#348)", async () => {
  const { topic, view } = await setup({ env: {} });
  const dir = join(topic, "codigo", "sin-semilla");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "ejercicio.json"), JSON.stringify({
    titulo: "Sin semilla",
    enunciado: "El tutor nombró una semilla que no existe.",
    lenguaje: "sqlite",
    setupFile: "no-existe.sql",
    tests: [{ nombre: "consulta", entrada: "", salida: "1\n" }],
  }));
  const url = base(await view({ topic: TOPIC, part: "codigo/sin-semilla" }));
  const run = await codePost(url, "api/code/run", { topic: TOPIC, exercise: "sin-semilla", code: "SELECT 1;\n" });
  assert.equal(run.status, 200, "an authoring error is a truthful notice, never a dead end");
  const data = JSON.parse(run.body);
  assert.match(data.aviso, /setupFile|semilla/i);
  assert.deepEqual(data.resultados, []);
  assert.equal(data.total, 0);
});

test("the reader's install hint is short, copyable and remembered only for the session (#348)", { skip: !playwright && "playwright not installed" }, async (t) => {
  t.after(dockerStub(presenceStub(join(realpathSync(mkdtempSync(join(tmpdir(), "docker-hint-"))), "calls.log"))));
  const builtinFile = catalogueFile({
    python: { image: "python:3.12-alpine-present@sha256:b658b05ce9c4", file: "main.py", run: "python3 main.py", size: "~18 MB", label: "Python 3.12" },
    plsql: { image: "python:3.12-alpine@sha256:b658b05ce9c4eb97ec6fc19424818a1f31993659c2b505a532f470e83807815d", file: "main.sql", run: "sqlplus -s", size: "~755 MB", label: "PL/SQL" },
  });
  const { topic, view } = await setup({ runnersFile: builtinFile, env: {} });
  codeExercise(topic, "plsql");
  const pageResult = await view({ topic: TOPIC, part: "codigo/bloque" });
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  await page.goto(pageResult.structuredContent.url);
  const strip = page.locator(".runners-strip");
  const summary = strip.locator("summary");
  await summary.waitFor();
  // El resumen debe coincidir con lo que el servidor considera ejecutable ahora mismo: si en esta
  // máquina Docker no responde, la lista vacía es la respuesta correcta, no un fallo.
  const listed = JSON.parse((await http(`${base(pageResult)}api/runners?topic=${encodeURIComponent(TOPIC)}`)).body);
  const expected = listed.runnable.length ? listed.runnable.join(", ") : "ninguno";
  await page.waitForFunction((want) => new RegExp(`^Ejecutables aquí: ${want} · ver lenguajes$`).test(document.querySelector(".runners-strip summary")?.textContent ?? ""), expected, { timeout: 30_000 });
  assert.match(await summary.textContent(), /^Ejecutables aquí: .+ · ver lenguajes$/);
  assert.equal(await strip.locator("details").evaluate((node) => node.open), false, "the list starts collapsed");
  await summary.click();
  assert.equal(await strip.locator("details").evaluate((node) => node.open), true);
  const missing = listed.languages.find((l) => !l.present);
  const present = listed.languages.find((l) => l.present);
  const text = await strip.textContent();
  if (present) assert.match(text, new RegExp(`${present.label ?? present.language} · ${present.size} · disponible`), "a language that runs says so");
  // Qué imágenes hay instaladas es asunto de la máquina, no de la página: una sonda que no responde
  // deja el lenguaje como «no se pudo comprobar» (#350), cubierto por su propia prueba de lector.
  if (missing) {
    const short = `docker pull ${missing.image.replace(/@sha256:[0-9a-f]+/i, "")}`;
    assert.match(text, new RegExp(`${missing.label ?? missing.language} · ${missing.size}`));
    assert.ok(text.includes(short), `the install line is short: ${short}`);
    assert.ok(text.includes(`referencia fijada: ${missing.image}`), "the pinned reference stays available beside it");
    assert.equal(await strip.locator("code").first().textContent(), short);
    const copy = strip.getByRole("button", { name: /Copiar/ }).first();
    await copy.click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), short);
  }
  assert.doesNotMatch(await strip.textContent(), /ENOENT/, "an optional overlay that does not exist is not a learner-facing warning");
  await page.reload();
  assert.equal(await strip.locator("details").evaluate((node) => node.open), true, "the learner's choice survives a reload in this session");
  await context.close();
  const other = await browser.newContext();
  const fresh = await other.newPage();
  await fresh.goto(pageResult.structuredContent.url);
  assert.equal(await fresh.locator(".runners-strip details").evaluate((node) => node.open), false, "another session starts collapsed");
  await other.close();
});

// #350: when the probe cannot answer, neither the page nor the API claims the image is there.
const DAEMON_DOWN_STUB = '#!/bin/sh\necho "Cannot connect to the Docker daemon at unix:///var/run/docker.sock" >&2\nexit 1\n';

test("an unchecked image keeps the honest run and reports a pull state without an error dump (#350)", async (t) => {
  t.after(dockerStub(DAEMON_DOWN_STUB));
  const runnersFile = codeRunnerFile("plsql", "fake-oracle-unknown:350");
  const { topic, host, view } = await setup({ runnersFile });
  const dir = codeExercise(topic, "plsql");
  const result = await view({ topic: TOPIC, part: "codigo/bloque" });
  const url = base(result);
  const listed = JSON.parse((await http(`${url}api/runners?topic=${encodeURIComponent(TOPIC)}`)).body);
  const item = listed.languages.find((l) => l.language === "plsql");
  assert.equal(item.state, "unknown");
  assert.equal(item.present, false);
  assert.deepEqual(listed.runnable, []);
  const page = codeViewData((await http(result.structuredContent.url)).body);
  assert.deepEqual(page.runnable, [], "the reader never lists an unchecked language as runnable");

  const code = "BEGIN NULL; END;\n/";
  const run = await codePost(url, "api/code/run", { topic: TOPIC, exercise: "bloque", code });
  assert.equal(run.status, 200);
  const ran = JSON.parse(run.body);
  assert.match(ran.aviso, /No se puede ejecutar aquí/);
  assert.equal(ran.total, 0, "no test was graded");
  const submitted = await codePost(url, "submit", { topic: TOPIC, exercise: "bloque", code, kind: "code" });
  assert.equal(JSON.parse(submitted.body).score, "sin ejecución");
  const saved = JSON.parse(readFileSync(join(dir, "entregas", "001.json"), "utf8"));
  assert.equal(saved.codigo, code);
  assert.match(saved.aviso, /No se puede ejecutar aquí/);
  assert.equal(host.sent.length, 1);
  assert.match(host.sent[0].content, /Resultado: sin ejecución/);
  assert.match(host.sent[0].content, /No se puede ejecutar aquí/);

  const pulled = await codePost(url, "api/code/pull", { language: "plsql", topic: TOPIC });
  assert.equal(pulled.status, 200);
  const state = JSON.parse(pulled.body);
  assert.equal(state.state, "unknown", "an attempted pull reports the same state");
  assert.match(state.message, /no se pudo comprobar/i);
  assert.doesNotMatch(state.message, /ENOENT|spawn|daemon at/i, "no error dump reaches the learner");
});

test("the reader says «no se pudo comprobar» and lists only what runs (#350)", { skip: !playwright && "playwright not installed" }, async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "probe-reader-")));
  t.after(dockerStub([
    "#!/bin/sh",
    `printf '%s\\n' "$*" >> ${JSON.stringify(join(dir, "calls.log"))}`,
    'if [ "$1" = "image" ] && [ "$2" = "inspect" ]; then',
    '  case "$3" in',
    "    *present*) printf '12345\\n'; exit 0 ;;",
    '    *) echo "Cannot connect to the Docker daemon at unix:///var/run/docker.sock" >&2; exit 1 ;;',
    "  esac",
    "fi",
    "exit 1",
    "",
  ].join("\n")));
  const runnersFile = catalogueFile({
    rust: { image: "rust-unknown:350", file: "main.rs", run: "cat main.rs", size: "~20 MB", label: "Rust" },
    python: { image: "python-present:350", file: "main.py", run: "python3 main.py", size: "~18 MB", label: "Python 3.12" },
  });
  const { topic, view } = await setup({ runnersFile, env: {} });
  codeExercise(topic, "rust");
  const pageResult = await view({ topic: TOPIC, part: "codigo/bloque" });
  const listed = JSON.parse((await http(`${base(pageResult)}api/runners?topic=${encodeURIComponent(TOPIC)}`)).body);
  assert.deepEqual(listed.runnable, ["python"]);
  assert.equal(listed.languages.find((l) => l.language === "rust").state, "unknown");

  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(pageResult.structuredContent.url);
  const strip = page.locator(".runners-strip");
  await page.waitForFunction(() => document.querySelector(".runners-strip summary")?.textContent?.includes("python"), null, { timeout: 30_000 });
  assert.equal(await strip.locator("summary").textContent(), "Ejecutables aquí: python · ver lenguajes");
  await strip.locator("summary").click();
  const rust = strip.locator("li").filter({ hasText: "Rust" });
  const rustText = await rust.textContent();
  assert.match(rustText, /~20 MB/);
  assert.match(rustText, /no se pudo comprobar/);
  assert.doesNotMatch(rustText, /disponible/, "an unchecked language is never announced as available");
  assert.match(rustText, /docker pull rust-unknown:350/, "the install hint is still shown");
  assert.equal(await rust.getByRole("button", { name: "Pedir al estudio que lo descargue" }).count(), 0, "pulling would fail for the same reason");
  assert.match(await strip.locator("li").filter({ hasText: "Python 3.12" }).textContent(), /disponible/);
});

// --- #416: the answers belong to the quiz they answer -------------------------------------------
//
// The engine stays the authority on a pass, so these tests build a real run with the compiled engine
// (`go build -o bin/learning ./cmd/learning`) and ask it, after the bridge has written the answers,
// whether the part can advance. The owner's sequence is the one that broke: answer the mini-quiz while
// its part is being regenerated, and the part is left unanswerable and unadvanceable.

const ENGINE_BIN = join(import.meta.dirname, "..", "..", "bin", "learning");
const DEEP_RULES = join(import.meta.dirname, "..", "..", "rules", "deep.json");
const BENCH = join(import.meta.dirname, "..", "..", "tools", "register", "fixtures", "bench265");
const ENGINE_SKIP = existsSync(ENGINE_BIN) ? false : "engine binary bin/learning not built yet (go build -o bin/learning ./cmd/learning)";
const ENGINE_TOPIC = "tcp-demo";
// The fixture's own clean note: it passes the production explanation standard (#265), which is the stage
// the engine asks for before the quiz. The part keeps the fixture's plan, title and slug.
const CLEAN_NOTE = readFileSync(join(BENCH, "clean", "tcp-handshake.md"), "utf8");
const OPTIONS = { A: "El saludo inicial", B: "El número de secuencia", C: "La ventana de recepción", D: "El puerto efímero", E: "No sé" };

/** The engine's report as one JSON object, the way the adapter reads it. */
function engineRun(root, ...args) {
  const out = spawnSync(ENGINE_BIN, [...args, "--root", root, "--workspace", join(root, ENGINE_TOPIC), "--rules", DEEP_RULES, "--json"], {
    encoding: "utf8",
    timeout: 120_000,
  });
  assert.ok(out.stdout, `${args.join(" ")} wrote no report (stderr: ${out.stderr})`);
  return { report: JSON.parse(out.stdout), code: out.status };
}

/** Records the rubric verdicts the chat would record, then advances: the engine decides. */
function advanceStage(root, stage) {
  const checked = engineRun(root, "validate", "--stage", stage);
  for (const pending of checked.report.evidence?.pendingReviews ?? []) {
    const reviewed = engineRun(root, "review", "--stage", stage, "--rule", pending.rule,
      "--verdict", pending.kind === "assessment" ? "FAIL" : "PASS",
      "--reason", "chat review of the artifact against the rubric", "--reviewer", "chat");
    assert.equal(reviewed.code, 0, `${stage}/${pending.rule}: ${reviewed.report.detail ?? JSON.stringify(reviewed.report.checks)}`);
  }
  const advanced = engineRun(root, "advance", "--stage", stage);
  assert.equal(advanced.code, 0, `${stage}: ${JSON.stringify(advanced.report.checks.filter((c) => c.status !== "PASS"))}`);
  return advanced.report;
}

/** The mini-quiz of a part with varied keys: the production rules refuse a positional pattern (A, B, C). */
function engineQuestions(version) {
  const keys = version === 1 ? ["B", "D", "A"] : ["D", "A", "C"];
  const ask = version === 1
    ? ["¿Por qué el cliente elige un número inicial aleatorio?", "¿Qué confirma el servidor en el segundo segmento?", "¿Cómo termina el tercer paso del saludo?"]
    : ["¿Qué protege el número inicial aleatorio de una conexión?", "¿Qué anuncia el servidor al responder con SYN-ACK?", "¿Qué deja el tercer segmento en ambos extremos?"];
  return ask.map((enunciado, i) => ({
    id: `q${i + 1}`,
    central: i < 2,
    subtema: "syn-inicio-secuencias",
    nivel: "básico",
    conceptos: ["syn-inicio-secuencias", "P0.1"],
    enunciado,
    options: { ...OPTIONS },
    answer: keys[i],
  }));
}

/**
 * Writes one version of the part as a regeneration does: the note carries the mini-quiz section with the
 * enunciados of the quiz beside it, and the quiz keeps the ids `q1..q3` while asking and keying other things
 * — the case where equal ids alone would grade old letters against the new key (#416).
 */
function writePartVersion(topic, version) {
  const questions = engineQuestions(version);
  writeFileSync(join(topic, "mini-quiz", "p1.json"), JSON.stringify({ questions }, null, 2) + "\n");
  const head = CLEAN_NOTE.slice(0, CLEAN_NOTE.indexOf("## Mini-quiz"));
  const note = `${head}## Mini-quiz\n\n${questions.map((q) => q.enunciado).join("\n\n")}\n`;
  writeFileSync(join(topic, "explicaciones", "Parte 1 - El saludo inicial y los números de secuencia.md"), note);
}

/** A vault walked by the engine to the frontier of part p1's quiz, with its files on disk. */
function engineVault() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "learnings-416-")));
  const topic = join(root, ENGINE_TOPIC);
  for (const dir of ["explicaciones", "mini-quiz"]) mkdirSync(join(topic, dir), { recursive: true });
  const plan = JSON.parse(readFileSync(join(BENCH, "tcp-handshake", "plan.json"), "utf8"));
  plan.focusAreas = ["a1"];
  writeFileSync(join(topic, "plan.json"), JSON.stringify(plan, null, 2) + "\n");
  const write = (rel, body) => writeFileSync(join(topic, rel), body);
  // The diagnosis the production rules ask for: concept mode, one question with two verdicts quoted from
  // the learner's own reasoning.
  const diagnosis = {
    id: "a1", round: 1, type: "topic", level: 1, subtema: "syn-inicio-secuencias", nivel: "básico",
    enunciado: "¿Qué resultado produce el caso a1?",
    pieza: { tipo: "caso", contenido: "Caso concreto a1 con datos." },
    options: { ...OPTIONS }, answer: "B", conceptos: ["syn-inicio-secuencias", "P0.1"],
  };
  write("quiz.json", JSON.stringify({ questions: [diagnosis] }, null, 2) + "\n");
  write("quiz.answers.json", JSON.stringify({
    answers: { a1: "E" },
    razonamientos: { a1: { entendi: "entendí que a1 pide el caso", porque: "porque en a1 el valor existe" } },
  }, null, 2) + "\n");
  write("diagnostico-conceptos.json", JSON.stringify({ conceptos: [
    { codigo: "syn-inicio-secuencias", estado: "claro", pregunta: "a1", evidencia: "porque en a1 el valor existe" },
    { codigo: "P0.1", estado: "claro", pregunta: "a1", evidencia: "entendí que a1 pide el caso" },
  ] }, null, 2) + "\n");
  write("quiz.md", "---\ntipo: quiz-diagnostico\nestado: completado\npuntaje: 0/1\n---\n# Diagnóstico\n\n## a1\n"
    + `${diagnosis.enunciado}\n${diagnosis.pieza.contenido}\nsubtema: syn-inicio-secuencias\nnivel: básico\n`
    + "A. El saludo inicial\nB. El número de secuencia\nC. La ventana de recepción\nD. El puerto efímero\nE. No sé\n");
  const sections = ["pre-preguntas", "resultado", "tabla de plan", "mapa de dependencias", "ruta", "plan visual",
    "estructura", "vuelco", "bibliografía", "ejercicios", "post-preguntas", "bitácora"];
  let planner = "# Planificador\n";
  for (const section of sections) {
    planner += `\n## ${section}\nContenido verificado.\n`;
    if (section === "tabla de plan") {
      planner += "syn-inicio-secuencias · pregunta a1 · nivel básico\n";
      for (const part of plan.parts) planner += `T.${part.id} · ${part.subtema} · nivel básico\n`;
    }
    if (section === "mapa de dependencias") planner += "```mermaid\nflowchart LR\nA --> B\n```\n";
    if (section === "ruta") planner += plan.parts.map((p, i) => `${i + 1}. T.${p.id} — ${p.title}`).join("\n") + "\n";
    if (section === "plan visual") {
      planner += "| Parte | Nodo | Escalón | Tipo | Muestra |\n|---|---|---|---|---|\n";
      for (const part of plan.parts) planner += `| ${part.id} | T.${part.id} | básico | tabla | ejemplo |\n`;
    }
    if (section === "bibliografía") planner += "| Claim | Fuente | Verificado | ✅ verificado |\n";
    if (section === "ejercicios") planner += "| Ejercicio | Nodo | Formato | Mide |\n";
  }
  write("planificador.md", planner);
  write("mapa.mmd", "flowchart LR\n  A[Concepto] --> B[Aplicación]\n");
  write("explicacion.md", `---\ntipo: indice\n---\n# Índice\n\n- [[explicaciones/Parte 1 - ${plan.parts[0].slug}|Parte 1 — ${plan.parts[0].title}]] — 🔓 abierta\n`
    + plan.parts.slice(1).map((p, i) => `\n- Parte ${i + 2} — ${p.title} — ⬜ pendiente\n`).join(""));
  write("mis-palabras.md", `---\ntipo: mis-palabras\n---\n# Vuelcos\n`
    + plan.parts.map((p, i) => `\n## Parte ${i + 1} — ${p.title}\nVuelca aquí, con tus palabras, todo lo que entendiste y lo que no entendiste.\n\n`).join(""));
  writePartVersion(topic, 1);

  assert.equal(engineRun(root, "init").code, 0);
  advanceStage(root, "preparation");
  advanceStage(root, "diagnosis");
  const method = engineRun(root, "method", "--method", "preferencias");
  assert.equal(method.code, 0, JSON.stringify(method.report));
  advanceStage(root, "planning");
  advanceStage(root, "explanation");
  return { root, topic };
}

/** A bridge over the engine's vault: the same host the studio hands the reader. */
function engineBridge(root) {
  const host = makeHost();
  // #348: no test may inherit the operator's real machine overlay.
  registerBridge(host.api, { root, env: { HOME: root, XDG_CONFIG_HOME: join(root, ".config") } });
  const view = (params) => host.tools.get("learning_view").execute("call", params, undefined, undefined, { cwd: root });
  const shutdown = shutdownOf(host);
  openServers.push(shutdown);
  return { host, view, shutdown };
}

/**
 * What the learner answered, as stored, minus the quiz fingerprint #416 added: the fingerprint is
 * asserted here so a fixture cannot quietly store answers that answer nothing.
 */
const storedAnswers = (file) => {
  const data = JSON.parse(readFileSync(file, "utf8"));
  assert.match(data.quiz, /^sha256:[0-9a-f]{64}$/, "the answers name the quiz they answer");
  const rest = { ...data };
  delete rest.quiz;
  return rest;
};

/** The letter a learner sees for the option the tutor keyed: the bridge shuffles options per learner (#272). */
const letterShowing = (question, tutorText) => Object.keys(question.options).find((letter) => question.options[letter] === tutorText);
const pickAnswers = (questions, tutorKeys) => Object.fromEntries(questions.map((q, i) => [q.id, letterShowing(q, OPTIONS[tutorKeys[i]])]));
const answerFileOf = (topic) => join(topic, "mini-quiz", "p1.answers.json");

test("#416: answering while the part regenerates leaves it answerable and advanceable, and the engine passes it", { skip: ENGINE_SKIP }, async () => {
  const { root, topic } = engineVault();
  const { view, shutdown } = engineBridge(root);
  try {
    const part = await view({ topic: ENGINE_TOPIC, part: "p1" });
    const url = base(part);
    const first = await quizJson(`${url}api/quiz?topic=${ENGINE_TOPIC}&part=p1`);
    assert.equal(first.answered, null, "an unanswered part starts with no verdict");
    const submitted = await submit(url, { kind: "mini-quiz", topic: ENGINE_TOPIC, part: "p1", answers: pickAnswers(first.questions, ["B", "D", "A"]) });
    assert.equal(submitted.status, 200, submitted.body);
    const stored = JSON.parse(readFileSync(answerFileOf(topic), "utf8"));
    assert.match(stored.quiz, /^sha256:[0-9a-f]{64}$/, "the answers name the quiz they answer");

    // The regeneration: the studio backs the part up before the tutor writes, so the answers leave with
    // the quiz they answer and the new part starts unanswered (#416).
    const planned = regenerationTrash(root, { topic: ENGINE_TOPIC, part: "p1" });
    const backup = backupPartForRegeneration(root, { topic: ENGINE_TOPIC, part: "p1" }, new Date(), planned.trash);
    assert.ok(backup.moved.includes(`${ENGINE_TOPIC}/mini-quiz/p1.answers.json`), `the backup moved ${JSON.stringify(backup.moved)}`);
    assert.equal(existsSync(answerFileOf(topic)), false, "the old answers left mini-quiz/ with their quiz");
    const archived = JSON.parse(readFileSync(join(root, backup.trash, ENGINE_TOPIC, "mini-quiz", "p1.answers.json"), "utf8"));
    assert.deepEqual(archived, stored, "the archived answers are still readable, beside the quiz they answer");

    writePartVersion(topic, 2);
    // The reader is offered the regenerated quiz: stale answers are not a verdict on it, so the form is
    // answerable instead of a disabled «0/0» (#416).
    const regenerated = await quizJson(`${url}api/quiz?topic=${ENGINE_TOPIC}&part=p1`);
    assert.deepEqual(regenerated.questions.map((q) => q.id), ["q1", "q2", "q3"], "the new quiz reuses the ids");
    assert.equal(regenerated.answered, null, "the element must not paint a score for answers to another quiz");
    assert.equal(pageData((await http(part.structuredContent.url)).body).answered, null, "the page carries no answered document either");

    // The tutor's regeneration step: the rewritten part is what the engine now measures.
    advanceStage(root, "explanation");
    const waited = engineRun(root, "validate", "--stage", "quiz");
    const waitCheck = waited.report.checks.find((c) => c.id === "mini-quiz-answers");
    assert.match(waitCheck.reason, /waiting for learner input/, "an archived answers file leaves the stage waiting, never judging answers to another quiz");

    const second = await submit(url, { kind: "mini-quiz", topic: ENGINE_TOPIC, part: "p1", answers: pickAnswers(regenerated.questions, ["D", "A", "C"]) });
    assert.equal(second.status, 200, `answering the regenerated quiz must be accepted: ${second.body}`);
    const rewritten = JSON.parse(readFileSync(answerFileOf(topic), "utf8"));
    assert.notEqual(rewritten.quiz, stored.quiz, "the new answers name the new quiz");
    assert.deepEqual(rewritten.answers, { q1: "D", q2: "A", q3: "C" }, "the file keeps the tutor's letters");

    const validated = engineRun(root, "validate", "--stage", "quiz");
    assert.equal(validated.code, 0, JSON.stringify(validated.report.checks.filter((c) => c.status !== "PASS")));
    assert.equal(validated.report.status, "accepted");
    assert.equal(validated.report.checks.find((c) => c.id === "mini-quiz-answers").status, "PASS", "the engine derives a passing score from the new answers");
    advanceStage(root, "quiz");
    assert.equal(engineRun(root, "status").report.nextStage, "own_words", "the part moved on");
  } finally {
    await shutdown();
  }
});

test("#416: a stale or legacy answers file heals itself, and the manual recovery the issue promises works", { skip: ENGINE_SKIP }, async () => {
  const { root, topic } = engineVault();
  const { view, shutdown } = engineBridge(root);
  try {
    const part = await view({ topic: ENGINE_TOPIC, part: "p1" });
    const url = base(part);
    // A legacy answers file: no fingerprint, and answers for a question this quiz does not ask.
    writeFileSync(answerFileOf(topic), JSON.stringify({ answers: { viejo1: "B", viejo2: "D" } }));
    const failing = engineRun(root, "validate", "--stage", "quiz");
    assert.equal(failing.report.status, "blocked");
    // #416: a file with no fingerprint answers a quiz nobody can identify, so it is not graded at all;
    // the reason names that, instead of the coverage error the old letters would also produce.
    assert.match(failing.report.checks.find((c) => c.id === "mini-quiz-answers").reason, /another quiz|waiting for learner input/);
    // The page does not pretend the part is answered.
    const served = await quizJson(`${url}api/quiz?topic=${ENGINE_TOPIC}&part=p1`);
    assert.equal(served.answered, null, "a legacy answers file is not a verdict on this quiz");
    assert.equal(pageData((await http(part.structuredContent.url)).body).answered, null);

    // The recovery the owner was given: rename the answers aside.
    renameSync(answerFileOf(topic), join(topic, "mini-quiz", "p1.answers.json.viejo"));
    const waiting = engineRun(root, "validate", "--stage", "quiz");
    assert.equal(waiting.report.checks.find((c) => c.id === "mini-quiz-answers").status, "FAIL");
    assert.match(waiting.report.checks.find((c) => c.id === "mini-quiz-answers").reason, /waiting for learner input/);

    // And the learner can now answer: the healed file replaces the stale one in place.
    const submitted = await submit(url, { kind: "mini-quiz", topic: ENGINE_TOPIC, part: "p1", answers: pickAnswers(served.questions, ["B", "D", "A"]) });
    assert.equal(submitted.status, 200, submitted.body);
    assert.match(JSON.parse(readFileSync(answerFileOf(topic), "utf8")).quiz, /^sha256:/);
    const validated = engineRun(root, "validate", "--stage", "quiz");
    assert.equal(validated.report.checks.find((c) => c.id === "mini-quiz-answers").status, "PASS");
    assert.equal(validated.report.status, "accepted");

    // A stale file that is not renamed aside also heals: the submit accepts it and replaces it.
    writeFileSync(answerFileOf(topic), JSON.stringify({ answers: { q1: "A", q2: "A", q3: "A" } }));
    assert.equal((await quizJson(`${url}api/quiz?topic=${ENGINE_TOPIC}&part=p1`)).answered, null, "no fingerprint, no answered document");
    const healed = await submit(url, { kind: "mini-quiz", topic: ENGINE_TOPIC, part: "p1", answers: pickAnswers(served.questions, ["B", "D", "A"]) });
    assert.equal(healed.status, 200, healed.body);
    const healedFile = JSON.parse(readFileSync(answerFileOf(topic), "utf8"));
    assert.match(healedFile.quiz, /^sha256:[0-9a-f]{64}$/, "the healed file names the quiz it answers");
    assert.deepEqual(healedFile.answers, { q1: "B", q2: "D", q3: "A" }, "the new answers replaced the stale ones in place");
  } finally {
    await shutdown();
  }
});

test("#416: a quiz re-keyed in place is never graded against the letters the learner gave", { skip: ENGINE_SKIP }, async () => {
  // The worst case of this bug, and the one the fingerprint exists for: same ids, same statements, same
  // options, only the keyed letter changes. Nothing about the wording is stale, so a hash of the wording
  // alone would call the old answers fresh and score them 0/3 against a key the learner never saw.
  const { root, topic } = engineVault();
  const { view, shutdown } = engineBridge(root);
  try {
    const part = await view({ topic: ENGINE_TOPIC, part: "p1" });
    const url = base(part);
    const first = await quizJson(`${url}api/quiz?topic=${ENGINE_TOPIC}&part=p1`);
    assert.equal((await submit(url, { kind: "mini-quiz", topic: ENGINE_TOPIC, part: "p1", answers: pickAnswers(first.questions, ["B", "D", "A"]) })).status, 200);
    const answeredFile = JSON.parse(readFileSync(answerFileOf(topic), "utf8"));

    // Re-key the quiz in place: every id, statement and option stays; only `answer` moves.
    const quizFile = join(topic, "mini-quiz", "p1.json");
    const quiz = JSON.parse(readFileSync(quizFile, "utf8"));
    const letters = Object.keys(quiz.questions[0].options);
    for (const question of quiz.questions) {
      question.answer = letters.find((letter) => letter !== question.answer && letter !== "E") ?? question.answer;
    }
    writeFileSync(quizFile, JSON.stringify(quiz));

    assert.equal((await quizJson(`${url}api/quiz?topic=${ENGINE_TOPIC}&part=p1`)).answered, null, "answers to the old key are not a verdict on the new one");
    const notGraded = engineRun(root, "validate", "--stage", "quiz");
    const check = notGraded.report.checks.find((c) => c.id === "mini-quiz-answers");
    assert.notEqual(check.status, "PASS", "the engine must not grade letters given for another key");
    assert.match(check.reason, /another quiz|waiting for learner input/);
    assert.notEqual(notGraded.report.status, "accepted");

    // The learner answers the re-keyed quiz and the stage passes: the stale file was replaced, not trusted.
    const again = await quizJson(`${url}api/quiz?topic=${ENGINE_TOPIC}&part=p1`);
    assert.equal((await submit(url, { kind: "mini-quiz", topic: ENGINE_TOPIC, part: "p1", answers: pickAnswers(again.questions, ["D", "A", "C"]) })).status, 200);
    assert.notEqual(JSON.parse(readFileSync(answerFileOf(topic), "utf8")).quiz, answeredFile.quiz, "the new answers name the new quiz");
    assert.equal(engineRun(root, "validate", "--stage", "quiz").report.checks.find((c) => c.id === "mini-quiz-answers").status, "PASS");
  } finally {
    await shutdown();
  }
});

test("#416: answers given while the regeneration ran are kept in the trash, and the restore never follows a link", () => {
  const { root, topic } = makeRoot();
  const file = join(topic, "mini-quiz", "p1.answers.json");
  const preTurn = JSON.stringify({ quiz: "sha256:" + "a".repeat(64), answers: { q1: "B" }, razonamientos: {} });
  writeFileSync(file, preTurn);
  const planned = regenerationTrash(root, { topic: TOPIC, part: "p1" });
  const backup = backupPartForRegeneration(root, { topic: TOPIC, part: "p1" }, new Date(), planned.trash);

  // The learner answers while the tutor is regenerating.
  const duringTurn = JSON.stringify({ quiz: "sha256:" + "b".repeat(64), answers: { q1: "C" }, razonamientos: {} });
  writeFileSync(file, duringTurn);
  assert.equal(restoreRegeneration(root, backup), true);
  assert.equal(readFileSync(file, "utf8"), preTurn, "the answers of the version that comes back are back");
  assert.equal(
    readFileSync(join(root, backup.trash, "rechazada", TOPIC, "mini-quiz", "p1.answers.json"), "utf8"),
    duringTurn,
    "what the learner answered during the turn is not thrown away",
  );

  // A link where the file goes must not carry the restore outside the vault.
  writeFileSync(file, preTurn);
  const second = backupPartForRegeneration(root, { topic: TOPIC, part: "p1" }, new Date(), regenerationTrash(root, { topic: TOPIC, part: "p1" }).trash);
  const outside = mkdtempSync(join(tmpdir(), "fuera-"));
  const victim = join(outside, "victima.txt");
  writeFileSync(victim, "intacto");
  symlinkSync(victim, file);
  restoreRegeneration(root, second);
  assert.equal(readFileSync(victim, "utf8"), "intacto", "nothing is written outside the vault through a link");
});

test("#416: answering the same quiz twice is still refused with the same 409", { skip: ENGINE_SKIP }, async () => {
  const { root } = engineVault();
  const { view, shutdown } = engineBridge(root);
  try {
    const url = base(await view({ topic: ENGINE_TOPIC, part: "p1" }));
    const served = await quizJson(`${url}api/quiz?topic=${ENGINE_TOPIC}&part=p1`);
    const answers = pickAnswers(served.questions, ["B", "D", "A"]);
    assert.equal((await submit(url, { kind: "mini-quiz", topic: ENGINE_TOPIC, part: "p1", answers })).status, 200);
    const before = readFileSync(answerFileOf(join(root, ENGINE_TOPIC)), "utf8");
    const again = await submit(url, { kind: "mini-quiz", topic: ENGINE_TOPIC, part: "p1", answers });
    assert.equal(again.status, 409, again.body);
    assert.match(JSON.parse(again.body).error, /^Ya respondiste el mini-quiz de esta parte\. Recarga la página para ver las respuestas guardadas\.$/);
    assert.equal(readFileSync(answerFileOf(join(root, ENGINE_TOPIC)), "utf8"), before, "a refused second answer writes nothing");
  } finally {
    await shutdown();
  }
});

test("#416: a regeneration archives the learner's answers with the quiz, and a failed one restores both", () => {
  const { root, topic } = makeRoot();
  const answers = JSON.stringify({ quiz: "sha256:" + "a".repeat(64), answers: { q1: "B", q2: "C" }, razonamientos: {} }, null, 2) + "\n";
  writeFileSync(join(topic, "mini-quiz", "p1.answers.json"), answers);
  const quizBefore = readFileSync(join(topic, "mini-quiz", "p1.json"), "utf8");
  const planned = regenerationTrash(root, { topic: TOPIC, part: "p1" });
  const backup = backupPartForRegeneration(root, { topic: TOPIC, part: "p1" }, new Date(), planned.trash);
  assert.ok(backup.moved.includes(`${TOPIC}/mini-quiz/p1.answers.json`), `the answers are part of the backup: ${JSON.stringify(backup.moved)}`);
  assert.equal(existsSync(join(topic, "mini-quiz", "p1.answers.json")), false, "a regenerated part starts with no answers");
  // The tutor writes the regenerated quiz: no answers for it, so the part is answerable again.
  writeFileSync(join(topic, "mini-quiz", "p1.json"), JSON.stringify({ questions: [{ id: "q9", enunciado: "¿Otra?", options: { A: "a", B: "b", C: "c", D: "d", E: "No sé" }, answer: "A" }] }));
  assert.equal(JSON.parse(readFileSync(join(topic, "mini-quiz", "p1.json"), "utf8")).questions[0].id, "q9");
  // The regeneration did not pass: the studio puts the previous version back, answers included.
  assert.equal(restoreRegeneration(root, backup), true);
  assert.equal(readFileSync(join(topic, "mini-quiz", "p1.answers.json"), "utf8"), answers, "the learner's answers come back byte for byte");
  assert.equal(readFileSync(join(topic, "mini-quiz", "p1.json"), "utf8"), quizBefore, "the quiz they answer comes back with them");
  // Nothing was deleted: the old version is still readable in the trash.
  assert.equal(readFileSync(join(root, backup.trash, TOPIC, "mini-quiz", "p1.answers.json"), "utf8"), answers);
});

function audioBlock(id, code, question = `${id}-p1`) {
  return {
    id,
    titulo: `Bloque ${id}`,
    conceptos: [{ codigo: code, nombre: `Concepto ${code}` }],
    preguntas: [{ id: question, enunciado: `¿Qué sabes de ${code}?`, conceptos: [code] }],
    consigna: `Explica ${code}.`,
  };
}

function audioFixture(root, { session = "admin", voces, bloques = [audioBlock("b1", "c1")], answers, verdicts, capsules = [] } = {}) {
  const dir = join(root, "audios", session);
  mkdirSync(dir, { recursive: true });
  // `voces` absent is the session written before the learner's choice had a home in data.
  writeFileSync(join(dir, "sesion.json"), `${JSON.stringify({ titulo: "Administración de proyectos", ...(voces === undefined ? {} : { voces }), bloques }, null, 2)}\n`);
  if (answers) writeFileSync(join(dir, "respuestas.json"), `${JSON.stringify(answers, null, 2)}\n`);
  if (verdicts) writeFileSync(join(dir, "veredictos.json"), `${JSON.stringify(verdicts, null, 2)}\n`);
  for (const id of capsules) writeFileSync(join(dir, `${id}.m4a`), Buffer.from(`capsula-${id}`));
  return dir;
}

const audioData = (html) => JSON.parse(html.match(/<script type="application\/json" id="view-data">([\s\S]*?)<\/script>/)?.[1] ?? "null");
const audioStates = (data) => data.session.bloques.map((block) => block.estado);

test("T2 an invalid audio session is refused with the rule it broke", async () => {
  const { root, view, shutdown } = await setup();
  const site = base(await view({}));
  const tooMany = Array.from({ length: 7 }, (_, index) => audioBlock(`b${index + 1}`, `c${index + 1}`));
  const missingConcept = { ...audioBlock("b1", "c1"), conceptos: [{ codigo: "c1", nombre: "Uno" }, { codigo: "c2", nombre: "Dos" }] };
  const foreignConcept = { ...audioBlock("b1", "c1"), preguntas: [{ id: "b1-p1", enunciado: "¿Qué?", conceptos: ["otro"] }] };
  for (const [bloques, rule] of [
    [[{ ...audioBlock("b1", "c1"), id: "B1" }], /ids must match/],
    [tooMany, /1 to 6 blocks/],
    [[missingConcept], /every concept .* named by at least one question/],
    [[foreignConcept], /question .* concepts must be a non-empty subset/],
  ]) {
    audioFixture(root, { bloques });
    const response = await http(`${site}audios/admin`);
    assert.equal(response.status, 400, response.body);
    assert.match(JSON.parse(response.body).error, rule);
  }
  await shutdown();
});

test("T2 the sesion stores the two voices the learner chose, and an older session keeps working without them", async () => {
  const { root, view, shutdown } = await setup();
  const site = base(await view({}));
  // Sessions written before this change carry no voces, and an explicit null is no choice either.
  audioFixture(root);
  assert.equal((await http(`${site}audios/admin`)).status, 200, "a session without voces still serves");
  audioFixture(root, { voces: null });
  assert.equal((await http(`${site}audios/admin`)).status, 200, "null is no stored choice");
  audioFixture(root, { voces: { A: "Alex", B: "Dora" } });
  assert.equal((await http(`${site}audios/admin`)).status, 200, "the pair the learner chose is accepted");
  // Shape only: the bridge refuses a voces it cannot read, and the engine owns which names exist.
  for (const [voces, rule] of [
    ["Alex", /voces must be an object with the two speakers A and B/],
    [["Alex", "Dora"], /voces must be an object with the two speakers A and B/],
    [{}, /voces must name exactly the speakers A and B/],
    [{ A: "Alex" }, /voces must name exactly the speakers A and B/],
    [{ A: "Alex", B: "Dora", C: "Santa" }, /voces must name exactly the speakers A and B/],
    [{ A: "", B: "Dora" }, /voces A must be a non-empty string/],
    [{ A: "Alex", B: 7 }, /voces B must be a non-empty string/],
    [{ A: "Alex", B: "Alex" }, /voces must be two different voices/],
  ]) {
    audioFixture(root, { voces });
    const response = await http(`${site}audios/admin`);
    assert.equal(response.status, 400, response.body);
    assert.match(JSON.parse(response.body).error, rule);
  }
  await shutdown();
});

test("T2 every audio block derives its state in the contract order", async () => {
  const { root, view, shutdown } = await setup();
  const bloques = Array.from({ length: 6 }, (_, index) => audioBlock(`b${index + 1}`, `c-b${index + 1}`));
  const previas = Object.fromEntries(bloques.slice(1).map((block, index) => [block.preguntas[0].id, `respuesta ${index + 2}`]));
  const dir = audioFixture(root, {
    bloques,
    answers: { previas, explicaciones: { b6: "explicación seis" } },
    verdicts: {
      previas: [
        { bloque: "b3", codigo: "c-b3", estado: "claro", evidencia: "respuesta 3" },
        { bloque: "b4", codigo: "c-b4", estado: "dudoso", evidencia: "respuesta 4" },
        { bloque: "b5", codigo: "c-b5", estado: "dudoso", evidencia: "respuesta 5" },
        { bloque: "b6", codigo: "c-b6", estado: "dudoso", evidencia: "respuesta 6" },
      ],
      explicaciones: [{ bloque: "b6", codigo: "c-b6", estado: "claro", evidencia: "explicación seis", correccion: "Corrección breve." }],
    },
    capsules: ["b5", "b6"],
  });
  const site = base(await view({}));
  const first = audioData((await http(`${site}audios/admin`)).body);
  assert.deepEqual(audioStates(first), ["preguntas", "evaluando", "sabido", "capsula-pendiente", "escuchar", "completado"]);
  const answers = JSON.parse(readFileSync(join(dir, "respuestas.json"), "utf8"));
  answers.explicaciones.b5 = "explicación cinco";
  writeFileSync(join(dir, "respuestas.json"), JSON.stringify(answers));
  const correcting = audioData((await http(`${site}audios/admin`)).body);
  assert.equal(audioStates(correcting)[4], "corrigiendo");
  const verdicts = JSON.parse(readFileSync(join(dir, "veredictos.json"), "utf8"));
  verdicts.explicaciones.push({ bloque: "b5", codigo: "c-b5", estado: "claro", evidencia: "explicación cinco", correccion: "Corrección breve." });
  writeFileSync(join(dir, "veredictos.json"), JSON.stringify(verdicts));
  const served = audioData((await http(`${site}audios/admin`)).body);
  const state = JSON.parse((await http(`${site}audios/admin/estado`)).body);
  assert.deepEqual(audioStates({ session: state }), audioStates(served));
  assert.equal(audioStates(served)[4], "completado");
  await shutdown();
});

test("T2 a tutor verdict with a foreign quote is not served", async () => {
  const { root, view, shutdown } = await setup();
  audioFixture(root, {
    bloques: [audioBlock("b1", "c-b1"), audioBlock("b2", "c-b2"), audioBlock("b3", "c-b3")],
    answers: {
      previas: { "b1-p1": "dije esto uno", "b2-p1": "dije esto dos", "b3-p1": "dije esto tres" },
      explicaciones: { b2: "dije esto dos", b3: "palabras b3" },
    },
    verdicts: {
      previas: [
        { bloque: "b1", codigo: "c-b1", estado: "claro", evidencia: "otra frase" },
        { bloque: "b2", codigo: "c-b2", estado: "dudoso", evidencia: "dije esto dos" },
        { bloque: "b3", codigo: "c-b3", estado: "dudoso", evidencia: "dije esto tres" },
      ],
      explicaciones: [
        { bloque: "b2", codigo: "c-b2", estado: "claro", evidencia: "palabra ajena", correccion: "Corrección." },
        { bloque: "b3", codigo: "c-b3", estado: "claro", evidencia: "palabras b3", correccion: "" },
      ],
    },
    capsules: ["b2", "b3"],
  });
  const site = base(await view({}));
  const served = audioData((await http(`${site}audios/admin`)).body);
  assert.deepEqual(audioStates(served), ["evaluando", "corrigiendo", "corrigiendo"]);
  const json = JSON.stringify(served);
  for (const quote of ["otra frase", "palabra ajena", "palabras b3"]) assert.equal(json.includes(quote), false, `${quote} was never said`);
  await shutdown();
});

test("T2 a concept whose opening answers were all empty is a laguna without a tutor verdict", async () => {
  const { root, view, shutdown } = await setup();
  audioFixture(root, {
    bloques: [{ ...audioBlock("b1", "c-a", "b1-pa"), conceptos: [{ codigo: "c-a", nombre: "A" }, { codigo: "c-b", nombre: "B" }], preguntas: [
      { id: "b1-pa", enunciado: "¿A?", conceptos: ["c-a"] },
      { id: "b1-pb", enunciado: "¿B?", conceptos: ["c-b"] },
    ] }],
    answers: { previas: { "b1-pa": "", "b1-pb": "respuesta b" }, explicaciones: {} },
    verdicts: { previas: [{ bloque: "b1", codigo: "c-a", estado: "claro", evidencia: "" }, { bloque: "b1", codigo: "c-b", estado: "claro", evidencia: "respuesta b" }] },
  });
  const site = base(await view({}));
  const served = audioData((await http(`${site}audios/admin`)).body);
  const [a, b] = served.session.bloques[0].conceptos;
  assert.equal(a.previa.estado, "laguna");
  assert.equal(a.previa.tutor, false);
  assert.equal(a.previa.evidencia, "");
  assert.equal(b.previa.estado, "claro");
  assert.equal(b.previa.evidencia, "respuesta b");
  await shutdown();
});

test("T2 audio-previas stores every answer and delivers the opening instructions", async () => {
  const { root, view, host, shutdown } = await setup();
  const dir = audioFixture(root);
  const file = join(dir, "respuestas.json");
  const snapshot = () => existsSync(file) ? readFileSync(file, "utf8") : null;
  const before = snapshot();
  const bad = [
    [{ kind: "audio-previas", topic: "audios", note: "admin", answers: { "b1-p1": "x" }, extra: "nope" }, 400],
    [{ kind: "audio-previas", topic: "audios", note: "../x", answers: { "b1-p1": "x" } }, 400],
    [{ kind: "audio-previas", topic: "audios", note: "admin", answers: { "b1-p1": "x", otra: "y" } }, 400],
    [{ kind: "audio-previas", topic: "audios", note: "admin", answers: {} }, 400],
    [{ kind: "audio-previas", topic: "audios", note: "desconocida", answers: { "b1-p1": "x" } }, 404],
  ];
  const site = base(await view({}));
  for (const [payload, status] of bad) {
    const response = await submit(site, payload);
    assert.equal(response.status, status, response.body);
    assert.equal(snapshot(), before, "a refused answer leaves respuestas.json alone");
  }
  assert.equal(host.sent.length, 0);
  const good = await submit(site, { kind: "audio-previas", topic: "audios", note: "admin", answers: { "b1-p1": "La ruta crítica marca el plazo." } });
  assert.equal(good.status, 200, good.body);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
    previas: { "b1-p1": "La ruta crítica marca el plazo." },
    explicaciones: {},
  });
  assert.equal(host.sent[0].content, [
    "[Vista HTML · audios · admin · preguntas]",
    "Respuestas a las preguntas iniciales:",
    "- b1-p1:",
    '"""',
    "La ruta crítica marca el plazo.",
    '"""',
    "Escribe en audios/admin/veredictos.json los veredictos de las preguntas iniciales: un estado (claro, dudoso o laguna) y una evidencia citada literalmente de lo que dijiste para cada concepto. Produce también la cápsula de cada bloque que no quede con todos los conceptos claros (motor de audio: skill learnings-audio, perfil capsule):",
    "- b1: spec tools/audio/specs/audio-admin-b1.json; entrega audios/admin/b1.m4a con transcripción audios/admin/b1.srt",
  ].join("\n"));
  const saved = snapshot();
  const again = await submit(site, { kind: "audio-previas", topic: "audios", note: "admin", answers: { "b1-p1": "Otra respuesta." } });
  assert.equal(again.status, 409, again.body);
  assert.equal(snapshot(), saved);
  assert.equal(host.sent.length, 1);
  await shutdown();
});

test("T2 audio-explicacion stores the explanation and delivers the verdict instructions", async () => {
  const { root, view, host, shutdown } = await setup();
  const dir = audioFixture(root, {
    bloques: [audioBlock("b1", "c1"), audioBlock("b2", "c2")],
    answers: { previas: { "b1-p1": "Ruta crítica" }, explicaciones: {} },
    verdicts: { previas: [{ bloque: "b1", codigo: "c1", estado: "dudoso", evidencia: "Ruta crítica" }] },
    capsules: ["b1"],
  });
  const file = join(dir, "respuestas.json");
  const snapshot = () => existsSync(file) ? readFileSync(file, "utf8") : null;
  const before = snapshot();
  const site = base(await view({}));
  const bad = [
    [{ kind: "audio-explicacion", topic: "audios", note: "admin", block: "b1", text: "vale", extra: "nope" }, 400],
    [{ kind: "audio-explicacion", topic: "audios", note: "desconocida", block: "b1", text: "vale" }, 404],
    [{ kind: "audio-explicacion", topic: "audios", note: "admin", block: "b9", text: "vale" }, 400],
    [{ kind: "audio-explicacion", topic: "audios", note: "admin", block: "b1", text: "  " }, 400],
    [{ kind: "audio-explicacion", topic: "audios", note: "admin", block: "b2", text: "vale" }, 409],
  ];
  for (const [payload, status] of bad) {
    const response = await submit(site, payload);
    assert.equal(response.status, status, response.body);
    assert.equal(snapshot(), before, "a refused explanation leaves respuestas.json alone");
  }
  assert.equal(host.sent.length, 0);
  const text = "La ruta crítica concentra las tareas que fijan la fecha.";
  const good = await submit(site, { kind: "audio-explicacion", topic: "audios", note: "admin", block: "b1", text });
  assert.equal(good.status, 200, good.body);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
    previas: { "b1-p1": "Ruta crítica" },
    explicaciones: { b1: text },
  });
  assert.equal(host.sent[0].content, [
    "[Vista HTML · audios · admin · explicación · b1]",
    "Explicación de b1:",
    '"""',
    text,
    '"""',
    "Escribe en audios/admin/veredictos.json un veredicto por concepto de este bloque: estado (claro, dudoso o laguna), evidencia citada literalmente de lo que dijiste y corrección de dos o tres líneas.",
  ].join("\n"));
  const saved = snapshot();
  const again = await submit(site, { kind: "audio-explicacion", topic: "audios", note: "admin", block: "b1", text: "Otra explicación." });
  assert.equal(again.status, 409, again.body);
  assert.equal(snapshot(), saved);
  assert.equal(host.sent.length, 1);
  await shutdown();
});

test("T2 audios is not listed as a study topic", async () => {
  const { root, view, shutdown } = await setup();
  audioFixture(root);
  const served = await http(base(await view({})));
  assert.equal(served.status, 200, served.body);
  const topics = audioData(served.body).topics.map((topic) => topic.id);
  assert.ok(topics.includes(TOPIC), JSON.stringify(topics));
  assert.equal(topics.includes("audios"), false, JSON.stringify(topics));
  assert.equal(topics.includes("rapidos"), false, JSON.stringify(topics));
  await shutdown();
});

test("T2 the audio kind with a style keeps its message beside an audio session", async () => {
  const { root, view, host, shutdown } = await setup();
  audioFixture(root);
  const site = base(await view({}));
  const response = await submit(site, { kind: "audio", topic: TOPIC, part: "p1", style: "debate" });
  assert.equal(response.status, 200, response.body);
  assert.equal(host.sent[0].content, "[Vista HTML · sql-demo · p1 · audio · debate]\nLa persona pide el audio de esta parte en estilo debate: escríbelo y prodúcelo con el motor de audio (skill learnings-audio), con la spec en tools/audio/specs/sql-demo-p1-debate.json y la entrega en explicaciones/adjuntos/audio/Parte 1 - Claves - debate.m4a.");
  await shutdown();
});

async function audioPageIn(t, site) {
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  await page.goto(`${site}audios/admin`);
  await page.locator(".audio-block-card textarea").first().waitFor();
  return page;
}

test("T2 a dictated answer reaches the tutor: the page sends what the field holds", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { root, view, shutdown } = await setup();
  const dir = audioFixture(root);
  const page = await audioPageIn(t, base(await view({})));
  // Dictation writes the transcript into the field without an input event (kit/dictate.js).
  await page.locator(".audio-block-card textarea").first().evaluate((area) => { area.value = "La ruta crítica marca el plazo."; });
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/submit")),
    page.getByRole("button", { name: "Enviar respuestas al tutor" }).click(),
  ]);
  assert.equal(response.status(), 200);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "respuestas.json"), "utf8")).previas, { "b1-p1": "La ruta crítica marca el plazo." });
  await shutdown();
});

test("T2 the page moves on as soon as the answers are sent, without waiting for the next poll", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { root, view, shutdown } = await setup();
  audioFixture(root);
  const page = await audioPageIn(t, base(await view({})));
  await page.locator(".audio-block-card textarea").first().fill("La ruta crítica marca el plazo.");
  await page.getByRole("button", { name: "Enviar respuestas al tutor" }).click();
  await page.getByText("Evaluando tus respuestas iniciales").waitFor({ timeout: 5000 });
  assert.equal(await page.getByRole("button", { name: "Enviar respuestas al tutor" }).count(), 0, "the answered form is still offered");
  await shutdown();
});

test("T2 the capsule the page names is served, with seeking", async () => {
  const { root, view, shutdown } = await setup();
  audioFixture(root, { answers: { previas: { "b1-p1": "" }, explicaciones: {} }, capsules: ["b1"] });
  const site = base(await view({}));
  const data = audioData((await http(`${site}audios/admin`)).body);
  const capsule = new URL(data.topicBase + data.session.bloques[0].capsula.name, site).href;
  const whole = await http(capsule);
  assert.equal(whole.status, 200, whole.body);
  assert.equal(whole.body, "capsula-b1");
  const part = await http(capsule, { headers: { range: "bytes=0-3" } });
  assert.equal(part.status, 206);
  assert.equal(part.body, "caps");
  await shutdown();
});

test("T2 a session serves its capsules and nothing else", async () => {
  const { root, view, shutdown } = await setup();
  audioFixture(root, { answers: { previas: { "b1-p1": "x" }, explicaciones: {} }, verdicts: { previas: [], explicaciones: [] } });
  const site = base(await view({}));
  for (const name of ["sesion.json", "respuestas.json", "veredictos.json"]) {
    for (const path of [`audios/file/admin/${name}`, `audios/admin/${name}`]) {
      assert.equal((await http(site + path)).status, 404, path);
    }
  }
  await shutdown();
});

test("T2 a folder outside the id rule is not an audio session", async () => {
  const { root, view, shutdown } = await setup();
  audioFixture(root, { session: "Admin Proyectos" });
  const site = base(await view({}));
  assert.equal((await http(`${site}audios/${encodeURIComponent("Admin Proyectos")}`)).status, 400);
  const sent = await submit(site, { kind: "audio-previas", topic: "audios", note: "Admin Proyectos", answers: { "b1-p1": "x" } });
  assert.equal(sent.status, 400, sent.body);
  assert.equal(existsSync(join(root, "audios", "Admin Proyectos", "respuestas.json")), false);
  await shutdown();
});

test("T2 a session that was not answered yet judges nothing", async () => {
  const { root, view, shutdown } = await setup();
  audioFixture(root);
  const site = base(await view({}));
  const state = JSON.parse((await http(`${site}audios/admin/estado`)).body);
  assert.deepEqual(state.bloques[0].conceptos.map((concepto) => concepto.previa.estado), ["sin-veredicto"]);
  await shutdown();
});

test("T2 the page shows a verdict only where there is one", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { root, view, shutdown } = await setup();
  audioFixture(root);
  const page = await audioPageIn(t, base(await view({})));
  assert.equal(await page.getByText(/laguna|sin veredicto/i).count(), 0);
  assert.equal(await page.getByRole("heading", { name: "Veredictos" }).count(), 0);
  await shutdown();
});

test("T2 an opening verdict counts only words said to a question about that concept", async () => {
  const { root, view, shutdown } = await setup();
  const block = {
    ...audioBlock("b1", "c1"),
    conceptos: [{ codigo: "c1", nombre: "Uno" }, { codigo: "c2", nombre: "Dos" }],
    preguntas: [
      { id: "b1-p1", enunciado: "¿Uno?", conceptos: ["c1"] },
      { id: "b1-p2", enunciado: "¿Dos?", conceptos: ["c2"] },
    ],
  };
  audioFixture(root, {
    bloques: [block],
    answers: { previas: { "b1-p1": "La ruta crítica marca el plazo.", "b1-p2": "" }, explicaciones: {} },
    verdicts: { previas: [
      { bloque: "b1", codigo: "c1", estado: "claro", evidencia: "marca el plazo" },
      { bloque: "b1", codigo: "c2", estado: "claro", evidencia: "marca el plazo" },
    ], explicaciones: [] },
  });
  const site = base(await view({}));
  const [state] = JSON.parse((await http(`${site}audios/admin/estado`)).body).bloques;
  assert.deepEqual(state.conceptos.map((concepto) => concepto.previa.estado), ["claro", "laguna"]);
  assert.notEqual(state.estado, "sabido", "a concept left unanswered is not known");
  await shutdown();
});

/** A block whose explanation step is one open development question per concept. */
function audioDesarrolloBlock(id = "b1", codes = ["c1", "c2"]) {
  return {
    id,
    titulo: `Bloque ${id}`,
    conceptos: codes.map((code) => ({ codigo: code, nombre: `Concepto ${code}` })),
    preguntas: codes.map((code) => ({ id: `${id}-p-${code}`, enunciado: `¿Qué sabes de ${code}?`, conceptos: [code] })),
    desarrollo: codes.map((code) => ({ id: `${id}-d-${code}`, enunciado: `¿Por qué ${code} importa en un proyecto?`, conceptos: [code] })),
    consigna: `Explica el bloque ${id}.`,
  };
}

/** The same block already read: opening answers judged dudoso and its capsule delivered. */
function audioDesarrolloInEscuchar(root, block, desarrollo) {
  const previas = Object.fromEntries(block.preguntas.map((question) => [question.id, `dije ${question.conceptos[0]}`]));
  return audioFixture(root, {
    bloques: [block],
    answers: { previas, explicaciones: {}, ...(desarrollo ? { desarrollo: { [block.id]: desarrollo } } : {}) },
    verdicts: {
      previas: block.conceptos.map((concepto) => ({ bloque: block.id, codigo: concepto.codigo, estado: "dudoso", evidencia: `dije ${concepto.codigo}` })),
      explicaciones: [],
    },
    capsules: [block.id],
  });
}

test("T9 the desarrollo questions of a session obey the id and coverage rules", async () => {
  const { root, view, shutdown } = await setup();
  const site = base(await view({}));
  const block = audioDesarrolloBlock();
  const [first, second] = block.desarrollo;
  for (const [bloques, rule] of [
    [[{ ...block, desarrollo: [] }], /block b1 has 1 to 4 desarrollo questions/],
    [[{ ...block, desarrollo: [first, second, first, second, first] }], /block b1 has 1 to 4 desarrollo questions/],
    [[{ ...block, desarrollo: [first, first] }], /ids and codes must be unique in the session/],
    [[{ ...block, desarrollo: [{ ...first, id: "B1-D" }, second] }], /desarrollo question ids must match/],
    [[{ ...block, desarrollo: [{ ...first, conceptos: ["c9"] }, second] }], /desarrollo question b1-d-c1 concepts must be a non-empty subset/],
    [[{ ...block, desarrollo: [first] }], /every concept of block b1 must be named by at least one desarrollo question/],
  ]) {
    audioFixture(root, { bloques });
    const response = await http(`${site}audios/admin`);
    assert.equal(response.status, 400, response.body);
    assert.match(JSON.parse(response.body).error, rule);
  }
  audioFixture(root, { bloques: [block] });
  assert.equal((await http(`${site}audios/admin`)).status, 200, "a block with one question per concept is accepted");
  await shutdown();
});

test("T9 a block with desarrollo only completes when every concept has a desarrollo verdict", async () => {
  const { root, view, shutdown } = await setup();
  const block = audioDesarrolloBlock();
  const dir = audioDesarrolloInEscuchar(root, block);
  const site = base(await view({}));
  const estado = async () => audioData((await http(`${site}audios/admin`)).body).session.bloques[0].estado;
  assert.equal(await estado(), "escuchar", "no development answers yet");
  const file = join(dir, "respuestas.json");
  const answers = JSON.parse(readFileSync(file, "utf8"));
  answers.desarrollo = { b1: { "b1-d-c1": "cada casa tiene su terreno", "b1-d-c2": "cada cliente es distinto" } };
  writeFileSync(file, JSON.stringify(answers));
  assert.equal(await estado(), "corrigiendo", "the answers are stored and nothing is judged yet");
  const verdicts = JSON.parse(readFileSync(join(dir, "veredictos.json"), "utf8"));
  verdicts.desarrollo = [{ bloque: "b1", codigo: "c1", estado: "claro", evidencia: "cada casa tiene su terreno", correccion: "Bien dicho." }];
  writeFileSync(join(dir, "veredictos.json"), JSON.stringify(verdicts));
  assert.equal(await estado(), "corrigiendo", "one concept still lacks a verdict");
  verdicts.desarrollo.push({ bloque: "b1", codigo: "c2", estado: "dudoso", evidencia: "cada cliente es distinto", correccion: "Faltó el alcance." });
  writeFileSync(join(dir, "veredictos.json"), JSON.stringify(verdicts));
  assert.equal(await estado(), "completado");
  assert.equal(JSON.parse((await http(`${site}audios/admin/estado`)).body).bloques[0].estado, "completado");
  await shutdown();
});

test("T9 audio-desarrollo stores every answer and delivers the development instruction", async () => {
  const { root, view, host, shutdown } = await setup();
  const dir = audioDesarrolloInEscuchar(root, audioDesarrolloBlock());
  const site = base(await view({}));
  const response = await submit(site, { kind: "audio-desarrollo", topic: "audios", note: "admin", block: "b1", answers: {
    "b1-d-c1": "Una casa se construye igual, pero el terreno y los vecinos cambian.",
    "b1-d-c2": "El presupuesto se decide antes de empezar.",
  } });
  assert.equal(response.status, 200, response.body);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "respuestas.json"), "utf8")), {
    previas: { "b1-p-c1": "dije c1", "b1-p-c2": "dije c2" },
    explicaciones: {},
    desarrollo: { b1: {
      "b1-d-c1": "Una casa se construye igual, pero el terreno y los vecinos cambian.",
      "b1-d-c2": "El presupuesto se decide antes de empezar.",
    } },
  });
  assert.equal(host.sent.length, 1);
  assert.equal(host.sent[0].content, [
    "[Vista HTML · audios · admin · desarrollo · b1]",
    "Preguntas de desarrollo de b1:",
    "- b1-d-c1:",
    '"""',
    "Una casa se construye igual, pero el terreno y los vecinos cambian.",
    '"""',
    "- b1-d-c2:",
    '"""',
    "El presupuesto se decide antes de empezar.",
    '"""',
    "Escribe en audios/admin/veredictos.json los veredictos de desarrollo de este bloque en desarrollo: uno por concepto, con bloque, codigo, estado (claro, dudoso o laguna), evidencia citada literalmente de la respuesta a su pregunta y corrección de dos o tres líneas.",
  ].join("\n"));
  await shutdown();
});

test("T9 every refused audio-desarrollo leaves respuestas.json alone and sends nothing", async () => {
  const { root, view, host, shutdown } = await setup();
  const block = audioDesarrolloBlock();
  const dir = audioDesarrolloInEscuchar(root, block);
  const unanswered = audioDesarrolloBlock("b2", ["c3"]);
  const session = { titulo: "Administración de proyectos", bloques: [block, unanswered] };
  writeFileSync(join(dir, "sesion.json"), `${JSON.stringify(session, null, 2)}\n`);
  const file = join(dir, "respuestas.json");
  const before = readFileSync(file, "utf8");
  const site = base(await view({}));
  const good = { kind: "audio-desarrollo", topic: "audios", note: "admin", block: "b1", answers: { "b1-d-c1": "uno", "b1-d-c2": "dos" } };
  for (const [payload, status] of [
    [{ ...good, extra: "nope" }, 400],
    [{ ...good, note: "../x" }, 400],
    [{ ...good, note: "desconocida" }, 404],
    [{ ...good, block: "b9" }, 400],
    [{ ...good, answers: { "b1-d-c1": "uno", otra: "dos" } }, 400],
    [{ ...good, answers: { "b1-d-c1": "uno" } }, 400],
    [{ ...good, answers: { "b1-d-c1": "uno", "b1-d-c2": "   " } }, 400],
    [{ ...good, block: "b2", answers: { "b2-d-c3": "tres" } }, 409],
  ]) {
    const response = await submit(site, payload);
    assert.equal(response.status, status, response.body);
    assert.equal(readFileSync(file, "utf8"), before, `a refused ${JSON.stringify(payload)} writes nothing`);
  }
  assert.equal(host.sent.length, 0);
  await shutdown();
});

test("T9 a desarrollo verdict counts only words said to that concept's question", async () => {
  const { root, view, shutdown } = await setup();
  const block = audioDesarrolloBlock();
  const dir = audioDesarrolloInEscuchar(root, block, {
    "b1-d-c1": "La ruta crítica marca el plazo del proyecto.",
    "b1-d-c2": "El presupuesto se queda corto.",
  });
  const verdicts = { desarrollo: [
    { bloque: "b1", codigo: "c2", estado: "claro", evidencia: "marca el plazo", correccion: "Bien." },
  ], previas: [{ bloque: "b1", codigo: "c1", estado: "dudoso", evidencia: "dije c1" }, { bloque: "b1", codigo: "c2", estado: "dudoso", evidencia: "dije c2" }], explicaciones: [] };
  writeFileSync(join(dir, "veredictos.json"), JSON.stringify(verdicts));
  const site = base(await view({}));
  const served = audioData((await http(`${site}audios/admin`)).body);
  assert.deepEqual(served.session.bloques[0].conceptos.map((concepto) => concepto.explicacion.estado), ["sin-veredicto", "sin-veredicto"]);
  assert.equal(JSON.stringify(served).includes("marca el plazo"), false, "a quote taken from another concept's answer is no verdict");
  assert.equal(served.session.bloques[0].estado, "corrigiendo");
  verdicts.desarrollo.push({ bloque: "b1", codigo: "c1", estado: "claro", evidencia: "La ruta crítica marca el plazo", correccion: "Bien." });
  writeFileSync(join(dir, "veredictos.json"), JSON.stringify(verdicts));
  const judged = audioData((await http(`${site}audios/admin`)).body);
  assert.deepEqual(judged.session.bloques[0].conceptos.map((concepto) => concepto.explicacion.estado), ["claro", "sin-veredicto"]);
  await shutdown();
});

test("T9 a block with desarrollo draws one field per question and offers no option", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { root, view, shutdown } = await setup();
  const dir = audioDesarrolloInEscuchar(root, audioDesarrolloBlock());
  const page = await audioPageIn(t, base(await view({})));
  assert.equal(await page.locator(".audio-desarrollo-question").count(), 2, "one field per development question");
  assert.equal(await page.getByText("¿Por qué c1 importa en un proyecto?").count(), 1);
  assert.equal(await page.locator(".audio-block-card input[type=radio], .audio-block-card input[type=checkbox], .audio-block-card select").count(), 0, "no option control anywhere in the block");
  assert.equal(await page.getByRole("radio").count(), 0);
  assert.equal(await page.getByRole("checkbox").count(), 0);
  const areas = page.locator(".audio-desarrollo-question textarea");
  await areas.nth(0).fill("Cada casa tiene su terreno.");
  await areas.nth(1).fill("Cada cliente es distinto.");
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/submit")),
    page.getByRole("button", { name: "Enviar desarrollo al tutor" }).click(),
  ]);
  assert.equal(response.status(), 200);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "respuestas.json"), "utf8")).desarrollo, { b1: {
    "b1-d-c1": "Cada casa tiene su terreno.",
    "b1-d-c2": "Cada cliente es distinto.",
  } });
  await shutdown();
});

test("M1 an audio submission whose delivery fails restores respuestas.json so the retry works", async () => {
  const { root, view, host, shutdown } = await setup();
  const block = audioDesarrolloBlock("b1", ["c1", "c2"]);
  const plain = audioBlock("b2", "c3");
  const admin = audioFixture(root, {
    bloques: [block, plain],
    answers: { previas: { "b1-p-c1": "dije c1", "b1-p-c2": "dije c2", "b2-p1": "dije c3" }, explicaciones: {} },
    verdicts: {
      previas: [
        { bloque: "b1", codigo: "c1", estado: "dudoso", evidencia: "dije c1" },
        { bloque: "b1", codigo: "c2", estado: "dudoso", evidencia: "dije c2" },
        { bloque: "b2", codigo: "c3", estado: "dudoso", evidencia: "dije c3" },
      ],
      explicaciones: [],
    },
    capsules: ["b1", "b2"],
  });
  const inicial = audioFixture(root, { session: "inicial", bloques: [audioBlock("b1", "c1")] });
  const site = base(await view({}));
  // The host's chat is down until the test says otherwise: the same call must leave nothing behind.
  const send = host.api.sendUserMessage;
  let down = true;
  host.api.sendUserMessage = (content, options) => {
    if (down) throw new Error("tutor no disponible");
    send.call(host.api, content, options);
  };
  const file = join(admin, "respuestas.json");
  const snapshot = () => readFileSync(file);

  const previas = { kind: "audio-previas", topic: "audios", note: "inicial", answers: { "b1-p1": "La ruta crítica marca el plazo." } };
  const inicialFile = join(inicial, "respuestas.json");
  assert.equal(existsSync(inicialFile), false);
  const lost = await submit(site, previas);
  assert.equal(lost.status, 502, lost.body);
  assert.equal(existsSync(inicialFile), false, "a file that did not exist is not left behind");
  assert.equal(host.sent.length, 0);
  down = false;
  assert.equal((await submit(site, previas)).status, 200);
  assert.equal(JSON.parse(readFileSync(inicialFile, "utf8")).previas["b1-p1"], "La ruta crítica marca el plazo.");

  const before = snapshot();
  const explicacion = { kind: "audio-explicacion", topic: "audios", note: "admin", block: "b2", text: "El presupuesto se arma por partidas." };
  down = true;
  const refused = await submit(site, explicacion);
  assert.equal(refused.status, 502, refused.body);
  assert.deepEqual(snapshot(), before, "a failed delivery leaves respuestas.json byte for byte");
  down = false;
  assert.equal((await submit(site, explicacion)).status, 200);
  assert.equal(JSON.parse(snapshot()).explicaciones.b2, "El presupuesto se arma por partidas.");

  const afterExplicacion = snapshot();
  const desarrollo = { kind: "audio-desarrollo", topic: "audios", note: "admin", block: "b1", answers: { "b1-d-c1": "Porque el terreno cambia.", "b1-d-c2": "Porque el margen se recalcula." } };
  down = true;
  const lostDesarrollo = await submit(site, desarrollo);
  assert.equal(lostDesarrollo.status, 502, lostDesarrollo.body);
  assert.deepEqual(snapshot(), afterExplicacion, "a failed delivery leaves respuestas.json byte for byte");
  down = false;
  assert.equal((await submit(site, desarrollo)).status, 200);
  assert.deepEqual(JSON.parse(snapshot()).desarrollo, { b1: {
    "b1-d-c1": "Porque el terreno cambia.",
    "b1-d-c2": "Porque el margen se recalcula.",
  } });
  assert.equal(host.sent.length, 3, "the tutor hears about each accepted submission exactly once");
  await shutdown();
});

test("T2 the audio file route serves only a block's capsule in a real session", async () => {
  const { root, view, shutdown } = await setup();
  const dir = audioFixture(root, { answers: { previas: { "b1-p1": "x" }, explicaciones: {} }, capsules: ["b1"] });
  // Names and folders the contract does not call capsules: only <bloque>.m4a / .srt of a session is served.
  writeFileSync(join(dir, "extra.m4a"), "fuera de lo pactado");
  writeFileSync(join(dir, "b1 .m4a"), "con un espacio");
  writeFileSync(join(dir, "notas.srt"), "no es una transcripcion de bloque");
  const outside = join(root, "audios", "Admin Proyectos");
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, "leak.m4a"), "carpeta que no es sesion");
  const site = base(await view({}));
  assert.equal((await http(`${site}audios/file/admin/b1.m4a`)).status, 200, "the real capsule is served");
  for (const path of [
    "audios/file/admin/extra.m4a",
    "audios/file/admin/b1%20.m4a",
    "audios/file/admin/notas.srt",
    `audios/file/${encodeURIComponent("Admin Proyectos")}/leak.m4a`,
  ]) {
    assert.equal((await http(site + path)).status, 404, path);
  }
  await shutdown();
});

test("T2 a capsule name that points at another session file serves nothing", async () => {
  const { root, view, shutdown } = await setup();
  const dir = audioFixture(root, { answers: { previas: { "b1-p1": "respuesta privada" }, explicaciones: {} } });
  symlinkSync(join(dir, "respuestas.json"), join(dir, "b1.m4a"));
  const site = base(await view({}));
  const response = await http(`${site}audios/file/admin/b1.m4a`);
  assert.equal(response.status, 404, "a link named as a capsule is not the capsule");
  assert.equal(response.body.includes("respuesta privada"), false, "the answers are not served through a capsule name");
  await shutdown();
});

test("T2 a block id that shadows Object.prototype still serves its session", async () => {
  const { root, view, shutdown } = await setup();
  audioFixture(root, {
    session: "proto",
    bloques: [audioBlock("constructor", "c1", "p1")],
    answers: { previas: { p1: "algo" }, explicaciones: {} },
    verdicts: { previas: [{ bloque: "constructor", codigo: "c1", estado: "dudoso", evidencia: "algo" }], explicaciones: [] },
    capsules: ["constructor"],
  });
  const site = base(await view({}));
  const page = await http(`${site}audios/proto`);
  assert.equal(page.status, 200, page.body);
  const state = JSON.parse((await http(`${site}audios/proto/estado`)).body);
  assert.equal(state.bloques[0].conceptos[0].previa.estado, "dudoso");
  assert.equal(state.bloques[0].estado, "escuchar");
  await shutdown();
});

test("T2 a stale poll does not put back a form the tutor already answered", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { root, view, shutdown } = await setup();
  audioFixture(root);
  const site = base(await view({}));
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  // The 30 second poll fires on a page that already holds the answers form: capture its callback so the test decides when it runs.
  await page.addInitScript(() => {
    window.__polls = [];
    const real = window.setInterval.bind(window);
    window.setInterval = (fn, ms) => { window.__polls.push(fn); return real(fn, ms); };
  });
  let held;
  let release;
  const stale = new Promise((resolve) => { release = resolve; });
  let first = true;
  await page.route("**/audios/admin/estado", async (route) => {
    if (!first) return route.continue();
    first = false;
    const response = await route.fetch();
    held = { route, status: response.status(), body: await response.text() };
    release();
  });
  await page.goto(`${site}audios/admin`);
  await page.locator(".audio-block-card textarea").first().waitFor();
  // The poll reads the unanswered session and its answer is held in flight.
  await page.evaluate(() => window.__polls.forEach((fn) => fn()));
  await stale;
  // Meanwhile the learner submits the form.
  await page.locator(".audio-block-card textarea").first().fill("La ruta crítica marca el plazo.");
  await page.getByRole("button", { name: "Enviar respuestas al tutor" }).click();
  await page.getByText("Evaluando tus respuestas iniciales").waitFor({ timeout: 5000 });
  assert.equal(await page.getByRole("button", { name: "Enviar respuestas al tutor" }).count(), 0);
  // The older response lands after the submission moved the page on.
  await held.route.fulfill({ status: held.status, contentType: "application/json", body: held.body });
  await page.waitForTimeout(300);
  assert.equal(await page.getByRole("button", { name: "Enviar respuestas al tutor" }).count(), 0, "the stale poll put the answered form back");
  assert.equal(await page.getByText("Evaluando tus respuestas iniciales").count(), 1);
  await shutdown();
});

test("T9 a block with desarrollo refuses the single explanation it would never read", async () => {
  const { root, view, host, shutdown } = await setup();
  const block = audioDesarrolloBlock();
  const dir = audioDesarrolloInEscuchar(root, block);
  const file = join(dir, "respuestas.json");
  const before = readFileSync(file, "utf8");
  const site = base(await view({}));
  const response = await submit(site, { kind: "audio-explicacion", topic: "audios", note: "admin", block: "b1", text: "La ruta crítica fija la fecha." });
  assert.equal(response.status, 400, response.body);
  assert.match(JSON.parse(response.body).error, /desarrollo/);
  assert.equal(readFileSync(file, "utf8"), before, "a refused explanation leaves respuestas.json alone");
  assert.equal(host.sent.length, 0, "the tutor is told nothing");
  await shutdown();
});

// T2 open responses: the browser sees the question and its metadata, never the rubric. The
// answer file, the private tutor turn and the derived verdict stay on the server side of that line.
const openItem = (id, kind, extra = {}) => ({
  id, enunciado: `Desarrolla ${id} con tus palabras`,
  open: { version: 1, kind, operation: "explain", depth: "core", centrality: "central", concepts: ["P0.1", "T.p1"], criteria: [{ id: "c1", rubric: "SECRETO_RUBRICA_DEL_TUTOR" }] },
  ...extra,
});

const openVerdict = (id, verdict, evidence, extra = {}) => ({ version: 1, verdicts: { [id]: { verdict, evidence, criteria: { c1: { id: "c1", met: verdict === "correct", evidence } }, concepts: { "T.p1": verdict === "correct" ? "claro" : "laguna" }, ...extra } } });

const writeExercise = (topic, id) => {
  const dir = join(topic, "codigo", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "ejercicio.json"), JSON.stringify({ titulo: id, enunciado: "Devuelve uno", lenguaje: "python", tests: [{ nombre: "caso", entrada: "", salida: "1" }] }));
};

test("T2 open mini quiz: no options or rubric in the page, exact openAnswers on disk, verdict read after submission", async () => {
  const { topic, view, host, shutdown } = await setup();
  const quizFile = join(topic, "mini-quiz", "p1.json");
  writeFileSync(quizFile, JSON.stringify({ questions: [openItem("q1", "text")] }));
  const url = base(await view({ topic: TOPIC, part: "p1" }));
  const api = JSON.parse((await http(`${url}api/quiz?topic=${TOPIC}&part=p1`)).body);
  assert.deepEqual(Object.keys(api.questions[0].open).sort(), ["centrality", "concepts", "depth", "kind", "operation", "version"]);
  assert.equal(api.questions[0].options, undefined, "an open item offers no A–E choices");
  assert.equal(api.questions[0].open.operation, "explain", "the seven operations travel as metadata");
  for (const body of [(await http(`${url}api/quiz?topic=${TOPIC}&part=p1`)).body, (await http(url + `${TOPIC}/p1`)).body]) {
    assert.equal(body.includes("SECRETO_RUBRICA_DEL_TUTOR"), false, "no criteria reach the browser");
    assert.equal(body.includes('"criteria"'), false);
    assert.equal(body.includes('"answer"'), false);
  }
  assert.equal(api.openFeedback, undefined, "no verdict exists before an answer");
  const sent = await submit(url, { kind: "mini-quiz", topic: TOPIC, part: "p1", openAnswers: { q1: { kind: "text", text: "La clave primaria identifica cada fila", confidence: "dudo" } } });
  assert.equal(sent.status, 200, sent.body);
  const response = JSON.parse(sent.body);
  assert.equal(response.score, undefined, "no immediate numeric score");
  assert.equal(response.results[0].verdict, "pending");
  const answers = JSON.parse(readFileSync(join(topic, "mini-quiz", "p1.answers.json"), "utf8"));
  assert.deepEqual(answers.openAnswers, { q1: { kind: "text", text: "La clave primaria identifica cada fila", confidence: "dudo" } });
  assert.equal(answers.answers, undefined, "never fall back to answer-key equality");
  assert.ok(answers.quiz.startsWith("sha256:"), "the answer file names the quiz it answers");
  assert.equal(host.sent.length, 1);
  const prompt = host.sent[0].content;
  assert.deepEqual(host.sent[0].options, { deliverAs: "followUp" }, "the private tutor channel gets the turn");
  for (const part of ["Desarrolla q1 con tus palabras", "explain", "P0.1", "SECRETO_RUBRICA_DEL_TUTOR", "La clave primaria identifica cada fila", "dudo", "mini-quiz/p1.verdicts.json"]) {
    assert.ok(prompt.includes(part), `the tutor turn is missing ${part}`);
  }
  assert.equal((await submit(url, { kind: "mini-quiz", topic: TOPIC, part: "p1", openAnswers: { q1: { kind: "text", text: "otra" } } })).status, 409, "one answer per quiz");
  writeFileSync(join(topic, "mini-quiz", "p1.verdicts.json"), JSON.stringify(openVerdict("q1", "correct", "La clave primaria identifica cada fila")));
  const graded = JSON.parse((await http(`${url}api/quiz?topic=${TOPIC}&part=p1`)).body);
  assert.equal(graded.openFeedback[0].verdict, "correct");
  assert.equal(graded.openFeedback[0].evidence, "La clave primaria identifica cada fila");
  assert.deepEqual(graded.openFeedback[0].criteria, [{ id: "c1", met: true, evidence: "La clave primaria identifica cada fila" }]);
  assert.equal(graded.openFeedback[0].concepts["T.p1"], "claro");
  assert.ok(graded.openFeedback[0].next.length > 0, "a targeted next step accompanies the verdict");
  writeFileSync(quizFile, JSON.stringify({ questions: [openItem("q1", "text", { enunciado: "Otra pregunta" })] }));
  const fresh = JSON.parse((await http(`${url}api/quiz?topic=${TOPIC}&part=p1`)).body);
  assert.equal(fresh.answered, null, "an answer to the old quiz does not grade the regenerated one");
  assert.equal(fresh.openFeedback, undefined);
  assert.equal((await submit(url, { kind: "mini-quiz", topic: TOPIC, part: "p1", openAnswers: { q1: { kind: "text", text: "nueva" } } })).status, 409, "stale answers are never overwritten");
  await shutdown();
});

test("T3 open feedback carries states, error classification, calibration and action without the rubric", async () => {
  const { topic, view, shutdown } = await setup();
  const rubric = "SECRETO_RUBRICA_T3";
  const question = {
    ...openItem("q1", "text"),
    open: { ...openItem("q1", "text").open, operation: "apply", depth: "core", criteria: [{ id: "c1", rubric }] },
  };
  writeFileSync(join(topic, "mini-quiz", "p1.json"), JSON.stringify({ questions: [question], teaching: { version: 1, operations: ["explain", "apply"] } }));
  const url = base(await view({ topic: TOPIC, part: "p1" }));
  const answer = "Aplico la regla al caso con otro ejemplo";
  await submit(url, { kind: "mini-quiz", topic: TOPIC, part: "p1", openAnswers: { q1: { kind: "text", text: answer, confidence: "adivine" } } });
  writeFileSync(join(topic, "mini-quiz", "p1.verdicts.json"), JSON.stringify({
    version: 1,
    verdicts: {
      q1: {
        verdict: "partial", evidence: "Aplico la regla",
        criteria: { c1: { id: "c1", met: false, evidence: "Aplico la regla" } },
        concepts: { "T.p1": "dudoso", "P0.1": "laguna" },
        teaching: { errorType: "application-failure", evidence: "Aplico la regla", action: "guided-practice", rationale: `Seguir ${rubric} en privado`, next: "Practica con otro caso y explica el paso que falta." },
      },
    },
  }));
  const api = JSON.parse((await http(`${url}api/quiz?topic=${TOPIC}&part=p1`)).body);
  const feedback = api.openFeedback[0];
  assert.deepEqual(feedback.concepts, { "T.p1": "dudoso", "P0.1": "laguna" });
  assert.equal(feedback.teaching.errorType, "application-failure");
  assert.equal(feedback.teaching.evidence, "Aplico la regla");
  assert.equal(feedback.teaching.action, "guided-practice");
  assert.equal(feedback.confidence, "adivine");
  assert.equal(feedback.calibration, "underconfident");
  assert.match(feedback.next, /Practica con otro caso/);
  const body = JSON.stringify(api);
  assert.equal(body.includes(rubric), false, "a rationale never leaks a private rubric");
  assert.equal(body.includes(answer), false, "the whole answer is not echoed back");
  await shutdown();
});

test("T3 a diagnosis round stays hidden until the previous answers and verdicts exist", async () => {
  const { topic, view, shutdown } = await setup();
  const item = (id, round) => ({ ...openItem(id, "text"), round, subtema: "T.p1" });
  const questions = [item("d1", 1), item("d2", 2)];
  writeFileSync(join(topic, "quiz.json"), JSON.stringify({ questions, teaching: { version: 1, areas: ["T.p1"] } }));
  writeFileSync(join(topic, "quiz.answers.json"), JSON.stringify({ answers: {}, razonamientos: {} }));
  const url = base(await view({ topic: TOPIC, part: "quiz" }));
  const visible = async () => JSON.parse((await http(`${url}api/quiz?topic=${TOPIC}&part=quiz`)).body).questions.map((q) => q.id);
  assert.deepEqual(await visible(), ["d1"], "a future round is not offered early");
  const first = "La réplica conserva el orden";
  const sent = await submit(url, { kind: "diagnosis", topic: TOPIC, openAnswers: { d1: { kind: "text", text: first } } });
  assert.equal(sent.status, 200, sent.body);
  assert.deepEqual(await visible(), ["d1"], "answers alone do not open the next round");
  const early = await submit(url, { kind: "diagnosis", topic: TOPIC, openAnswers: { d2: { kind: "text", text: "Adelantado" } } });
  assert.equal(early.status, 400, "a hidden round cannot be answered");
  writeFileSync(join(topic, "quiz.verdicts.json"), JSON.stringify({
    version: 1, verdicts: { d1: { verdict: "partial", evidence: "conserva el orden", criteria: { c1: { id: "c1", met: false, evidence: "conserva el orden" } } } },
  }));
  assert.deepEqual(await visible(), ["d1", "d2"], "answers and the tutor verdict open the follow-up");
  await shutdown();
});

test("T3 the reader draws the knowledge state, teaching action and calibration", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { topic, view, shutdown } = await setup();
  const question = openItem("q1", "text");
  writeFileSync(join(topic, "mini-quiz", "p1.json"), JSON.stringify({ questions: [question] }));
  const result = await view({ topic: TOPIC, part: "p1" });
  await submit(base(result), { kind: "mini-quiz", topic: TOPIC, part: "p1", openAnswers: { q1: { kind: "text", text: "Aplico la regla", confidence: "seguro" } } });
  writeFileSync(join(topic, "mini-quiz", "p1.verdicts.json"), JSON.stringify({
    version: 1, verdicts: { q1: { verdict: "incorrect", evidence: "Aplico la regla", criteria: { c1: { id: "c1", met: false, evidence: "Aplico la regla" } }, concepts: { "T.p1": "laguna" }, teaching: { errorType: "misconception", evidence: "Aplico la regla", action: "corrective-explanation", rationale: "Razón breve", next: "Contrasta con un contraejemplo." } } },
  }));
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(result.structuredContent.url);
  await page.locator(".lk-open-knowledge").waitFor();
  const text = await page.locator(".lk-open-knowledge").innerText();
  assert.match(text, /laguna/);
  assert.match(text, /corrective-explanation/);
  assert.match(text, /misconception/);
  assert.match(text, /sobreconfiado/);
  assert.equal(text.includes("SECRETO_RUBRICA_DEL_TUTOR"), false);
  await shutdown();
});

const fakeCodeRunner = async ({ code }) => ({ compilacion: { ok: true, salida: "" }, resultados: [{ nombre: "caso", oculto: false, estado: "correcto", codigo: 0 }], aprobados: 1, total: 1, ...(code === "" ? { aviso: "sin código" } : {}) });

test("T2 open code answers use the code submission route, require an explanation, and accept noEvidence", async () => {
  const { root, topic, view, host, shutdown } = await setup({ codeRunner: fakeCodeRunner });
  writeExercise(topic, "q1");
  writeFileSync(join(topic, "quiz.json"), JSON.stringify({ questions: [openItem("q1", "code", { round: 1 })] }));
  writeFileSync(join(topic, "quiz.answers.json"), JSON.stringify({ answers: {}, razonamientos: {} }));
  const url = base(await view({ topic: TOPIC, part: "quiz" }));
  const good = { kind: "code", code: "print(1)", explanation: "Uso una salida fija porque el caso pide uno", confidence: "seguro" };
  const sent = await submit(url, { kind: "diagnosis", topic: TOPIC, openAnswers: { q1: good } });
  assert.equal(sent.status, 200, sent.body);
  assert.equal(JSON.parse(sent.body).score, undefined, "the verdict decides correctness, not the runner or the confidence");
  const answers = JSON.parse(readFileSync(join(topic, "quiz.answers.json"), "utf8"));
  assert.equal(answers.openAnswers.q1.submission, "codigo/q1/entregas/001.json");
  assert.equal(answers.openAnswers.q1.explanation, good.explanation);
  const record = JSON.parse(readFileSync(join(topic, answers.openAnswers.q1.submission), "utf8"));
  assert.equal(record.codigo, good.code);
  assert.equal(record.aprobados, 1);
  assert.equal(host.sent.length, 1);
  assert.match(host.sent[0].content, /codigo\/q1\/entregas\/001\.json/);
  assert.match(host.sent[0].content, /SECRETO_RUBRICA_DEL_TUTOR/);
  assert.match(host.sent[0].content, /Uso una salida fija/);
  writeFileSync(join(topic, "mini-quiz", "p1.json"), JSON.stringify({ questions: [openItem("q2", "code")] }));
  writeExercise(topic, "q2");
  const none = await submit(url, { kind: "mini-quiz", topic: TOPIC, part: "p1", openAnswers: { q2: { kind: "code", noEvidence: true, confidence: "dudo" } } });
  assert.equal(none.status, 200, none.body);
  const mini = JSON.parse(readFileSync(join(topic, "mini-quiz", "p1.answers.json"), "utf8"));
  assert.deepEqual(mini.openAnswers.q2, { kind: "code", noEvidence: true, confidence: "dudo" }, "no invented code or explanation");
  writeFileSync(join(topic, "quiz.verdicts.json"), JSON.stringify(openVerdict("q1", "partial", good.explanation, { explanation: { verdict: "partial", evidence: good.explanation } })));
  const seen = JSON.parse((await http(`${url}api/quiz?topic=${TOPIC}&part=quiz`)).body);
  assert.equal(seen.openFeedback[0].verdict, "partial");
  assert.equal(seen.openFeedback[0].explanation.verdict, "partial");
  assert.equal(seen.openFeedback[0].executable.saved, "codigo/q1/entregas/001.json");
  assert.equal(root.length > 0, true);
  await shutdown();
});

test("T2 malformed, oversized, wrong-kind and conflicting open answers write nothing and tell nobody", async () => {
  const { topic, view, host, shutdown } = await setup();
  const legacyShape = (item) => ({ ...item, options: { A: "a", B: "b", C: "c", D: "d", E: "No sé" }, answer: "B" });
  writeFileSync(join(topic, "mini-quiz", "p1.json"), JSON.stringify({ questions: [legacyShape(openItem("q1", "text")), legacyShape(openItem("q2", "code"))] }));
  const url = base(await view({ topic: TOPIC, part: "p1" }));
  const cases = [
    { q1: { kind: "code", code: "x", explanation: "y" } },
    { q1: { kind: "text", text: "x".repeat(8001) } },
    { q1: { kind: "text", text: "respuesta", noEvidence: true } },
    { q1: { kind: "text", text: "respuesta", submission: "codigo/q1/entregas/001.json" } },
    { q1: { kind: "text", text: "respuesta", confidence: " inventado " } },
    { q1: { kind: "text", text: "solo una respuesta" } },
    { q2: { kind: "code", code: "print(1)" } },
    { q3: { kind: "text", text: "respuesta" } },
  ];
  for (const openAnswers of cases) {
    const res = await submit(url, { kind: "mini-quiz", topic: TOPIC, part: "p1", openAnswers });
    assert.equal(res.status, 400, `${JSON.stringify(openAnswers)}: ${res.body}`);
  }
  const mixed = await submit(url, { kind: "mini-quiz", topic: TOPIC, part: "p1", answers: { q1: "B", q2: "B" }, openAnswers: { q1: { kind: "text", text: "buena" } } });
  assert.equal(mixed.status, 400, "a letter key cannot sit beside a developed answer");
  const keyOnly = await submit(url, { kind: "mini-quiz", topic: TOPIC, part: "p1", answers: { q1: "B", q2: "B" } });
  assert.equal(keyOnly.status, 400, "an open quiz cannot be graded by answer-key equality");
  assert.equal(existsSync(join(topic, "mini-quiz", "p1.answers.json")), false, "a refused answer writes no record");
  assert.equal(host.sent.length, 0, "a refused answer is not delivered to the tutor");
  await shutdown();
});

test("T2 the reader draws developed fields, no choices and no fake score for an open quiz", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { topic, view, shutdown } = await setup({ codeRunner: fakeCodeRunner });
  writeFileSync(join(topic, "mini-quiz", "p1.json"), JSON.stringify({ questions: [openItem("q1", "text"), openItem("q2", "code")] }));
  writeExercise(topic, "q2");
  const result = await view({ topic: TOPIC, part: "p1" });
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const bodies = [];
  page.on("request", (req) => { if (req.url().endsWith("/submit")) bodies.push(JSON.parse(req.postData())); });
  await page.goto(result.structuredContent.url);
  const fields = page.locator("fieldset.quiz-question");
  await fields.first().locator("textarea").waitFor();
  assert.equal(await page.locator("fieldset.quiz-question .option").count(), 0, "no A–E choices");
  assert.equal((await page.content()).includes("SECRETO_RUBRICA_DEL_TUTOR"), false);
  await fields.first().locator("textarea").fill("La clave identifica cada fila");
  await fields.first().locator("input[value=dudo]").check();
  await fields.nth(1).locator("textarea.lk-code").fill("print(1)");
  await fields.nth(1).locator("textarea:not(.lk-code)").fill("Una salida fija resuelve el caso");
  await page.getByRole("button", { name: "Enviar al tutor" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".lk-open-verdict").length === 2);
  assert.deepEqual(bodies[0].openAnswers, {
    q1: { kind: "text", text: "La clave identifica cada fila", confidence: "dudo" },
    q2: { kind: "code", code: "print(1)", explanation: "Una salida fija resuelve el caso" },
  });
  assert.equal(bodies[0].answers, undefined, "no letter key is sent");
  assert.equal((await page.content()).includes("Puntaje"), false, "a verdict has not been written yet");
  await shutdown();
});

const finalItem = (id, kind, extra = {}) => ({
  id,
  enunciado: `Desarrolla ${id} en el final`,
  formato: kind === "code" ? "build" : "explain",
  respuesta: "SECRETO_RESPUESTA_FINAL",
  open: {
    version: 1, kind, operation: kind === "code" ? "build" : "explain", depth: "core",
    centrality: "central", concepts: ["P0.1"], criteria: [{ id: "c1", rubric: "SECRETO_RUBRICA_FINAL" }],
  },
  ...extra,
});

const finalFingerprint = (questions) => quizFingerprint(
  questions.map(({ id, enunciado }) => ({ id, enunciado, options: {}, answer: "" })),
);

const finalQuestionFingerprint = (question) => finalFingerprint([question]);

test("T2 final all-open route reads final questions, submits T1 answers privately and shows derived verdicts", async () => {
  const { topic, view, host, shutdown } = await setup({ codeRunner: fakeCodeRunner });
  const questions = [
    finalItem("f1", "text"),
    finalItem("f2", "code"),
    finalItem("f3", "text"),
    finalItem("f4", "text"),
  ];
  writeFileSync(join(topic, "cuestionario-final.json"), JSON.stringify({ questions }));
  writeExercise(topic, "f2");
  const result = await view({ topic: TOPIC, part: "final_quiz" });
  assert.equal(Boolean(result.isError), false, `final_quiz must be a viewable part: ${JSON.stringify(result.structuredContent)}`);
  const pageUrl = result.structuredContent.url;
  const url = base(result);
  assert.match(pageUrl, /final_quiz\/?$/);
  const api = JSON.parse((await http(`${url}api/quiz?topic=${TOPIC}&part=final_quiz`)).body);
  assert.equal(api.questions.length, 4);
  for (const question of api.questions) {
    assert.deepEqual(Object.keys(question.open).sort(), ["centrality", "concepts", "depth", "kind", "operation", "version"]);
    assert.equal(question.options, undefined, "a final open item has no A–E choices");
    assert.equal(question.answer, undefined);
    assert.equal(question.respuesta, undefined);
  }
  assert.equal(api.openFeedback, undefined, "nothing is graded before an answer");
  for (const body of [(await http(`${url}api/quiz?topic=${TOPIC}&part=final_quiz`)).body, (await http(pageUrl)).body]) {
    assert.equal(body.includes("SECRETO_RUBRICA_FINAL"), false, "criteria stay out of the public final");
    assert.equal(body.includes("SECRETO_RESPUESTA_FINAL"), false, "an answer key stays out of the public final");
  }
  const text = "La regla compartida conserva el orden de las entradas";
  const wrong = "El orden no importa y la regla no aplica";
  const code = "print(1)";
  const explanation = "Uso una salida fija porque el caso pide uno";
  const sent = await submit(url, {
    kind: "final", part: "final_quiz", topic: TOPIC,
    openAnswers: {
      f1: { kind: "text", text, confidence: "seguro" },
      f2: { kind: "code", code, explanation, confidence: "dudo" },
      f3: { kind: "text", text: wrong },
      f4: { kind: "text", noEvidence: true },
    },
  });
  assert.equal(sent.status, 200, sent.body);
  const response = JSON.parse(sent.body);
  assert.equal(response.score, undefined, "no immediate fake score");
  assert.deepEqual(response.results.map((entry) => entry.verdict), ["pending", "pending", "pending", "pending"]);
  const stored = JSON.parse(readFileSync(join(topic, "cuestionario-final.answers.json"), "utf8"));
  assert.equal(stored.quiz, finalFingerprint(questions), "the answer file names the final it answers");
  assert.equal(stored.answers, undefined, "no letter key backfill");
  for (const question of questions) {
    assert.equal(stored.openQuiz[question.id], finalQuestionFingerprint(question), "each answer binds its own question");
  }
  assert.deepEqual(stored.openAnswers.f4, { kind: "text", noEvidence: true }, "no invented content for no-evidence");
  assert.equal(stored.openAnswers.f2.submission, "codigo/f2/entregas/001.json");
  assert.equal(host.sent.length, 1, "the private tutor channel receives one turn");
  assert.deepEqual(host.sent[0].options, { deliverAs: "followUp" });
  for (const part of ["final_quiz", "SECRETO_RUBRICA_FINAL", text, code, explanation, "cuestionario-final.verdicts.json"]) {
    assert.ok(host.sent[0].content.includes(part), `the tutor turn is missing ${part}`);
  }
  const pending = JSON.parse((await http(`${url}api/quiz?topic=${TOPIC}&part=final_quiz`)).body);
  assert.deepEqual(pending.openFeedback.map((item) => item.verdict), ["pending", "pending", "pending", "pending"]);
  const criterion = (evidence, met) => ({ c1: { id: "c1", met, evidence } });
  writeFileSync(join(topic, "cuestionario-final.verdicts.json"), JSON.stringify({
    version: 1,
    verdicts: {
      f1: { verdict: "correct", evidence: text, criteria: criterion(text, true), concepts: { "P0.1": "claro" } },
      f2: { verdict: "partial", evidence: explanation, criteria: criterion(explanation, false), explanation: { verdict: "partial", evidence: explanation } },
      f3: { verdict: "incorrect", evidence: wrong, criteria: criterion(wrong, false) },
      f4: { verdict: "no-evidence", evidence: "No sé todavía", criteria: criterion("No sé todavía", false) },
    },
  }));
  const graded = JSON.parse((await http(`${url}api/quiz?topic=${TOPIC}&part=final_quiz`)).body);
  assert.deepEqual(graded.openFeedback.map((item) => item.verdict), ["correct", "partial", "incorrect", "no-evidence"]);
  assert.equal(graded.openFeedback[0].evidence, text);
  assert.deepEqual(graded.openFeedback[0].criteria, [{ id: "c1", met: true, evidence: text }]);
  assert.equal(graded.openFeedback[0].concepts["P0.1"], "claro");
  assert.equal(graded.openFeedback[1].explanation.verdict, "partial");
  assert.equal(graded.openFeedback[1].executable.saved, "codigo/f2/entregas/001.json");
  assert.equal(graded.openFeedback[2].verdict, "incorrect");
  assert.equal(graded.openFeedback[3].verdict, "no-evidence");
  for (const item of graded.openFeedback) assert.ok(item.next.length > 0, `${item.id} has a next step`);
  assert.equal(JSON.stringify(graded).includes("SECRETO_RUBRICA_FINAL"), false, "a graded final still hides the rubric");
  await shutdown();
});

test("T2 final stale, malformed and legacy mixed artifacts are refused without a new public surface", async () => {
  const { topic, view, host, shutdown } = await setup();
  const question = finalItem("f1", "text");
  writeFileSync(join(topic, "cuestionario-final.json"), JSON.stringify({ questions: [question] }));
  const url = base(await view({ topic: TOPIC, part: "final_quiz" }));
  const stale = { ...question, enunciado: "Otro enunciado del final" };
  writeFileSync(join(topic, "cuestionario-final.answers.json"), JSON.stringify({
    openAnswers: { f1: { kind: "text", text: "respuesta anterior" } },
    openQuiz: { f1: finalQuestionFingerprint(stale) },
    quiz: finalFingerprint([stale]),
  }));
  const before = readFileSync(join(topic, "cuestionario-final.answers.json"), "utf8");
  const staleApi = JSON.parse((await http(`${url}api/quiz?topic=${TOPIC}&part=final_quiz`)).body);
  assert.equal(staleApi.openFeedback, undefined, "answers to another final are not shown as a verdict");
  assert.equal((await submit(url, { kind: "final", part: "final_quiz", topic: TOPIC, openAnswers: { f1: { kind: "text", text: "nueva" } } })).status, 409, "stale answers are never overwritten");
  assert.equal(readFileSync(join(topic, "cuestionario-final.answers.json"), "utf8"), before);
  const malformed = [
    { f1: { kind: "code", code: "print(1)", explanation: "y" } },
    { f1: { kind: "text", text: "respuesta", noEvidence: true } },
    { f1: { kind: "text", text: "respuesta", submission: "codigo/f1/entregas/001.json" } },
    { f2: { kind: "text", text: "respuesta" } },
  ];
  for (const openAnswers of malformed) {
    const res = await submit(url, { kind: "final", part: "final_quiz", topic: TOPIC, openAnswers });
    assert.equal(res.status, 400, `${JSON.stringify(openAnswers)}: ${res.body}`);
  }
  assert.equal((await submit(url, { kind: "final", part: "final_quiz", topic: TOPIC, answers: { f1: "B" } })).status, 400, "a final cannot be graded by a letter key");
  assert.equal(host.sent.length, 0, "a refused final tells nobody");
  await shutdown();

  const legacy = await setup();
  const legacyQuestions = [
    { id: "f1", enunciado: "Elige la capa", options: { A: "a", B: "b", C: "c", D: "d", E: "No sé" }, answer: "B", respuesta: "B" },
    { id: "f2", enunciado: "Desarrolla el transporte", open: { version: 1, kind: "text", operation: "explain", depth: "core", centrality: "central", concepts: ["P0.1"], criteria: [{ id: "c1", rubric: "SECRETO_LEGACY" }] } },
  ];
  writeFileSync(join(legacy.topic, "cuestionario-final.json"), JSON.stringify({ questions: legacyQuestions }));
  writeFileSync(join(legacy.topic, "cuestionario-final.md"), "---\ntipo: cuestionario-final\nestado: completado\npuntaje: 1/1\n---\n# Final\n");
  writeFileSync(join(legacy.topic, "cuestionario-final.answers.json"), JSON.stringify({ answers: { f1: "B", f2: "respuesta histórica" } }));
  const legacyBefore = readFileSync(join(legacy.topic, "cuestionario-final.answers.json"), "utf8");
  assert.equal(Boolean((await legacy.view({ topic: TOPIC, part: "final_quiz" })).isError), true, "a mixed final keeps its note/engine flow");
  const legacyUrl = base(await legacy.view({ topic: TOPIC, part: "p1" }));
  assert.equal((await http(`${legacyUrl}api/quiz?topic=${TOPIC}&part=final_quiz`)).status, 404, "the open final API does not read a mixed final");
  assert.equal((await submit(legacyUrl, { kind: "final", part: "final_quiz", topic: TOPIC, openAnswers: { f2: { kind: "text", text: "nueva" } } })).status, 404);
  assert.equal(readFileSync(join(legacy.topic, "cuestionario-final.answers.json"), "utf8"), legacyBefore, "no historical attempt is rewritten");
  assert.equal(legacy.host.sent.length, 0);
  await legacy.shutdown();
});

test("T2 final page draws developed fields, no choices, no key and no fake score", { skip: !playwright && "playwright not installed" }, async (t) => {
  const { topic, view, shutdown } = await setup({ codeRunner: fakeCodeRunner });
  writeFileSync(join(topic, "cuestionario-final.json"), JSON.stringify({ questions: [finalItem("f1", "text"), finalItem("f2", "code")] }));
  writeExercise(topic, "f2");
  const result = await view({ topic: TOPIC, part: "final_quiz" });
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const bodies = [];
  page.on("request", (req) => { if (req.url().endsWith("/submit")) bodies.push(JSON.parse(req.postData())); });
  await page.goto(result.structuredContent.url);
  const fields = page.locator("fieldset.quiz-question");
  await fields.first().locator("textarea").waitFor();
  await page.getByRole("heading", { name: "Cuestionario final" }).waitFor();
  assert.equal(await page.locator("fieldset.quiz-question .option").count(), 0, "no A–E choices in a final");
  const body = await page.content();
  assert.equal(body.includes("SECRETO_RUBRICA_FINAL"), false);
  assert.equal(body.includes("SECRETO_RESPUESTA_FINAL"), false);
  await fields.first().locator("textarea").fill("La regla compartida conserva el orden");
  await fields.nth(1).locator("textarea.lk-code").fill("print(1)");
  await fields.nth(1).locator("textarea:not(.lk-code)").fill("Una salida fija resuelve el caso");
  await page.getByRole("button", { name: "Enviar al tutor" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".lk-open-verdict").length === 2);
  assert.equal(bodies[0].kind, "final");
  assert.equal(bodies[0].part, "final_quiz");
  assert.equal(bodies[0].answers, undefined, "no letter key is sent");
  assert.deepEqual(bodies[0].openAnswers, {
    f1: { kind: "text", text: "La regla compartida conserva el orden" },
    f2: { kind: "code", code: "print(1)", explanation: "Una salida fija resuelve el caso" },
  });
  assert.equal((await page.content()).includes("Puntaje"), false, "a verdict has not been written yet");
  await shutdown();
});
