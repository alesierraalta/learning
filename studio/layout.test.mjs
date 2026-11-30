// Layout tests in a real browser: the studio is a living page, and defects such
// as a sticky card covered by its own actions only exist once CSS, DOM and
// scrolling compose. Geometry is asserted, not eyeballed.
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { startStudio as startStudioChecked } from "./server.ts";
import { defaultGlobalTelemetry, saveGlobalTelemetry } from "../integrations/pi/telemetry.ts";
import { readPreferences } from "./preferences.ts";
import { makeRoot } from "./testdata/root.mjs";
import { stored } from "./testdata/stored.mjs";

/**
 * These tests read the page, not the tutor's instructions: the context check is
 * off so the links a machine happens to have cannot decide a layout assertion.
 * `studio/server.test.mjs` exercises the check itself.
 */
const startStudio = (options) => startStudioChecked({ skipContextCheck: true, ...options });

const CANDIDATES = [
  process.env.PLAYWRIGHT_MODULE,
  "playwright",
  "/home/alesierraalta/.npm-global/lib/node_modules/playwright/index.mjs",
].filter(Boolean);

async function playwright() {
  for (const id of CANDIDATES) {
    try {
      return await import(id.startsWith("/") ? pathToFileURL(id).href : id);
    } catch {
      // try the next candidate: a machine without Playwright skips these tests
    }
  }
  return null;
}

const browser = await playwright();
const open = [];
// A tutor's page beside a note is served only when it passes the gates (#265). The bench's clean TCP page
// passes them: each test about a page starts from it and adds only what that test is about.
const QUALIFYING_PAGE = readFileSync(new URL("../tools/register/fixtures/bench265/clean/tcp-handshake.html", import.meta.url), "utf8");
// A part with a page has its mini-quiz file, as the tutor writes both. lk-quiz does not read the body of a
// failed quiz request, so a page whose part has no quiz file leaves that request open and never settles.
const writeMiniQuiz = (root) => {
  mkdirSync(join(root, "redes", "mini-quiz"), { recursive: true });
  writeFileSync(join(root, "redes", "mini-quiz", "p1.json"), JSON.stringify({ questions: [{ id: "q1", enunciado: "¿Qué hace una capa?", options: { A: "Nada.", B: "Encapsula los datos.", C: "Cifra el enlace.", D: "Mide el tiempo.", E: "No sé" }, answer: "B" }] }));
};
// A studio is this file's handle: `after` alone does not close it on a filtered run,
// where the harness posts its root hooks before the matched test creates anything.
// `afterEach` belongs to the test that opened the studio, so it always runs (#231).
afterEach(async () => {
  for (const studio of open.splice(0)) await studio.close();
});
after(async () => {
  for (const studio of open.splice(0)) await studio.close();
});

test("chat drawer creates and opens conversations and reuses the part chat", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  // Its own conversation index: the shared one would carry chats from another test.
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine, chatsFile: join(root, ".chats.json") });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 390, height: 844 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.locator(".tutor-pill").click();
  // T2: on a phone group 3 is behind «Más»; the same rows keep their handlers and their place.
  await page.locator(".drawer-more > summary").click();
  await page.locator("#tutor-conversaciones > summary").click();
  const rows = page.locator(".chat-open");
  await rows.first().waitFor();
  const original = await rows.first().locator(".chat-name").innerText();
  assert.equal(await rows.first().getAttribute("aria-current"), "true");
  page.once("dialog", (dialog) => dialog.accept("Repaso"));
  await page.getByRole("button", { name: "＋ Chat" }).click();
  const created = page.locator(".chat-open", { hasText: "Repaso" });
  await created.waitFor();
  await page.waitForFunction(() => document.querySelector('.chat-open[aria-current="true"] .chat-name')?.textContent === "Repaso");
  const first = page.locator(".chat-open", { hasText: original });
  await first.click();
  await page.waitForFunction((name) => document.querySelector('.chat-open[aria-current="true"] .chat-name')?.textContent === name, original);
  await page.locator(".thread").getByText("¡Hola!", { exact: true }).waitFor();
  await page.locator('.chat-open[aria-current="true"] [role="progressbar"][aria-valuenow="30"]').waitFor();
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelector('.chat-open[aria-current="true"] .chat-name')?.textContent.startsWith("Parte 1 ·"));
  const count = await rows.count();
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelector('.chat-open[aria-current="true"] .chat-name')?.textContent.startsWith("Parte 1 ·"));
  assert.equal(await rows.count(), count);
});

test("home editorial layout preserves real progress and next action on desktop and mobile", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot({ status: { status: "waiting", stage: "explanation", nextStage: "explanation", part: "p2" } });
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
    const hero = page.locator(".home-page .hero");
    const card = hero.locator("article.continue");
    await card.waitFor();
    const geometry = await hero.evaluate((el) => {
      const [intro, card] = [...el.children].map((child) => child.getBoundingClientRect());
      return { intro: { right: intro.right, bottom: intro.bottom }, card: { left: card.left, top: card.top }, overflow: document.documentElement.scrollWidth - innerWidth };
    });
    assert.ok(geometry.overflow <= 0);
    if (width > 850) assert.ok(geometry.intro.right < geometry.card.left, "desktop columns");
    else assert.ok(geometry.intro.bottom <= geometry.card.top, "mobile stack");
    assert.equal(await card.locator('[role="progressbar"]').getAttribute("aria-valuenow"), "1");
    assert.equal(await card.locator('[role="progressbar"]').getAttribute("aria-valuemax"), "2");
    assert.match(await card.innerText(), /1 de 2 partes escritas/);
    assert.match(await card.innerText(), /La Parte 2 todavía no está escrita/);
  }
  await page.locator(".topbar .header-action").click();
  assert.match((await sentPrompts(log))[0], /Parte 2/);
});

test("home library uses editorial cards and retains tutorial and quick note actions", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1280, height: 800 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  const card = page.locator(".home-page .cards .card").first();
  await card.waitFor();
  assert.equal(await card.evaluate((el) => getComputedStyle(el).borderRadius), "0px");
  assert.equal(await page.locator(".home-page .topic-card").first().getByRole("button", { name: "Panorama del tema" }).count(), 1, "panorama action remains inside its library card");
  // T5 / dirección 02: the library row and the continuation are ruled blocks on the paper,
  // not boxes. Both keep one solid filete under them and give up the frame, the fill and the
  // radius that used to make them cards; the pin is the edge plus the box they no longer have.
  const row = await page.locator(".home-page .topic-card").first().evaluate((el) => {
    const style = getComputedStyle(el);
    return { under: style.borderBottomStyle, top: style.borderTopStyle, side: style.borderLeftStyle, background: style.backgroundColor, radius: style.borderRadius };
  });
  assert.deepEqual(row, { under: "solid", top: "none", side: "none", background: "rgba(0, 0, 0, 0)", radius: "0px" }, "a library topic is a ruled row, not a card");
  const continuation = await page.locator(".home-page .hero .continue").evaluate((el) => {
    const style = getComputedStyle(el);
    return { under: style.borderBottomStyle, top: style.borderTopStyle, side: style.borderLeftStyle, radius: style.borderRadius };
  });
  assert.deepEqual(continuation, { under: "solid", top: "none", side: "none", radius: "0px" }, "the continuation is a ruled block, not a box");
  await page.getByRole("button", { name: "Ver el tutorial" }).click();
  assert.equal(await page.locator(".deck").count(), 1);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Nueva nota" }).click();
  assert.match(page.url(), /#\/editar/);
});

test("home artboard heading cards form and tutorial stay compact and usable", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
    await page.locator(".home-page .topic-card").first().waitFor();
    const actual = await page.evaluate(() => {
      const get = (s) => document.querySelector(s);
      const rect = (el) => el.getBoundingClientRect();
      const input = rect(get(".ask-big textarea")), button = rect(get(".ask-big button"));
      return {
        headingBreak: !!get(".hero h1 br"),
        titleStyles: [getComputedStyle(get(".hero .continue h3")).fontStyle, getComputedStyle(get(".topic-card h3")).fontStyle],
        cardHeight: rect(get(".topic-card")).height,
        inlineForm: input.right <= button.left && input.top < button.bottom && button.top < input.bottom,
        compactTutorial: !get(".how .preview") && !get(".how ol") && rect(get(".how")).height < 220,
      };
    });
    assert.deepEqual(actual, { headingBreak: true, titleStyles: ["normal", "normal"], cardHeight: actual.cardHeight, inlineForm: true, compactTutorial: true });
    assert.ok(actual.cardHeight <= 310, `card height ${actual.cardHeight} at ${width}px`);
    for (const name of ["Ver el tutorial", "Abrir el tutorial"]) {
      await page.getByRole("button", { name }).click();
      assert.equal(await page.locator(".deck").count(), 1);
      await page.keyboard.press("Escape");
    }
  }
});

test("home asks for exam format and practice, sends the choice, and clears it on mode changes", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1280, height: 844 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });

  const entry = page.locator(".home-page .new-learning");
  const modes = await entry.locator(".mode-pick[data-modo]").evaluateAll((buttons) => buttons.map((button) => ({
    id: button.dataset.modo,
    title: button.querySelector("b").textContent,
    description: button.querySelector("span").textContent,
  })));
  assert.deepEqual(modes, [
    { id: "universitario", title: "Universitario", description: "plan, diagnóstico y partes con quiz" },
    { id: "rapido", title: "Rápido", description: "una nota breve para entenderlo hoy" },
    { id: "examen", title: "Examen", description: "lo vital del temario, el formato de tu examen (oral, escrito o práctico) y un simulacro final" },
    { id: "audio", title: "Audio", description: "preguntas en voz y cápsulas de 5 a 8 minutos, sin texto que leer" },
  ]);
  const field = entry.locator(".ask-big textarea");
  const submit = entry.locator('button[type="submit"]');
  const formatRow = entry.locator('[aria-label="Formato del examen"]');
  const practiceRow = entry.locator('[aria-label="Tipo de práctica"]');
  await field.fill("redes neuronales");
  assert.equal(await formatRow.isVisible(), false, "the format choices are hidden before Examen");
  assert.equal(await practiceRow.isVisible(), false, "practice choices are hidden before Examen");

  const exam = entry.locator('.mode-pick[data-modo="examen"]');
  await exam.click();
  assert.equal(await exam.getAttribute("aria-pressed"), "true");
  assert.equal(await formatRow.isVisible(), true);
  assert.equal(await formatRow.getAttribute("role"), "group");
  assert.equal(await formatRow.getAttribute("aria-label"), "Formato del examen");
  assert.deepEqual(await formatRow.locator("button").allTextContents(), ["Oral", "Escrito", "Práctico"]);
  assert.deepEqual(await formatRow.locator("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-pressed"))), ["false", "false", "false"]);
  assert.equal(await submit.isDisabled(), true, "the exam format is required");
  await formatRow.getByRole("button", { name: "Práctico" }).click();
  assert.deepEqual(await formatRow.locator("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-pressed"))), ["false", "false", "true"]);
  assert.equal(await practiceRow.isVisible(), true, "practice choices appear only for Práctico");
  assert.equal(await practiceRow.getAttribute("role"), "group");
  assert.equal(await practiceRow.getAttribute("aria-label"), "Tipo de práctica");
  assert.deepEqual(await practiceRow.locator("button").allTextContents(), ["Laboratorios", "Construir una aplicación", "Ejercicios", "Otro"]);
  assert.equal(await submit.isDisabled(), true, "the practice kind is required");
  await practiceRow.getByRole("button", { name: "Otro" }).click();
  const customPractice = practiceRow.getByRole("textbox", { name: "Describe el tipo de práctica" });
  assert.equal(await customPractice.isVisible(), true, "Otro reveals its text field");
  await customPractice.fill("API REST");
  assert.equal(await submit.isDisabled(), false);
  await practiceRow.getByRole("button", { name: "Laboratorios" }).click();
  assert.equal(await practiceRow.locator(".exam-practice-other").inputValue(), "", "a fixed practice choice clears Otro's text");

  await entry.locator('.mode-pick[data-modo="universitario"]').click();
  assert.equal(await formatRow.isVisible(), false);
  assert.equal(await practiceRow.isVisible(), false);
  assert.equal(await formatRow.locator('button[aria-pressed="true"]').count(), 0, "switching modes clears the selected format");
  assert.equal(await practiceRow.locator('button[aria-pressed="true"]').count(), 0, "switching modes clears the selected practice");
  assert.equal(await practiceRow.locator(".exam-practice-other").inputValue(), "", "switching modes clears custom practice text");
  await exam.click();
  assert.equal(await submit.isDisabled(), true, "reselecting Examen requires a fresh format choice");
  await formatRow.getByRole("button", { name: "Práctico" }).click();
  await practiceRow.getByRole("button", { name: "Otro" }).click();
  await customPractice.fill("API REST");
  assert.equal(await submit.isDisabled(), false);

  const requests = [];
  page.on("request", (request) => { if (request.url().includes("/api/aprender")) requests.push(request.postDataJSON()); });
  await submit.click();
  await page.waitForFunction(() => document.querySelector('.mode-pick[data-modo="examen"]')?.getAttribute("aria-pressed") === "false");
  assert.deepEqual(requests, [{ text: "redes neuronales", modo: "examen", examen: { formato: "practical", practica: "API REST" } }]);
  const prompts = await sentPrompts(log);
  assert.ok(prompts.some((message) => message.includes('(exam: "practical")') && message.includes('(practice: "API REST")')), `the exam choice travels in the prompt: ${prompts.join(" | ")}`);
  assert.equal(await field.inputValue(), "", "a sent request clears the text as before");
  assert.equal(await formatRow.isVisible(), false, "a successful send hides the format row");
  assert.equal(await practiceRow.isVisible(), false, "a successful send hides the practice row");
  assert.equal(await practiceRow.locator(".exam-practice-other").inputValue(), "", "a successful send clears custom practice text");
  assert.equal(await submit.isDisabled(), true, "the next request still needs a mode");
});

test("the learning entry uploads up to five sources, reports failures inline, and offers deduced exam format", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1280, height: 844 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });

  const entry = page.locator(".home-page .new-learning");
  const fileInput = entry.getByLabel("Adjuntar examen o documento");
  assert.equal(await fileInput.getAttribute("accept"), ".pdf,image/png,image/jpeg,image/webp");
  assert.notEqual(await fileInput.getAttribute("multiple"), null, "the picker accepts several files");
  const errors = entry.locator(".learning-source-errors");
  await fileInput.setInputFiles(Array.from({ length: 6 }, (_, index) => ({
    name: `examen-${index + 1}.png`,
    mimeType: "image/png",
    buffer: Buffer.from("imagen"),
  })));
  await page.waitForFunction(() => document.querySelectorAll(".learning-source-item").length === 5);
  assert.match(await errors.innerText(), /máximo de 5/);
  const first = entry.locator(".learning-source-item").first();
  await first.getByRole("button", { name: /Quitar/ }).click();
  assert.equal(await entry.locator(".learning-source-item").count(), 4, "a remove button detaches a source from the request");

  await fileInput.setInputFiles({ name: "notas.txt", mimeType: "text/plain", buffer: Buffer.from("texto") });
  await page.waitForFunction(() => document.querySelector(".learning-source-errors")?.textContent.includes("notas.txt"));
  assert.match(await errors.innerText(), /Tipo de archivo no permitido/);
  const exam = entry.locator('.mode-pick[data-modo="examen"]');
  await exam.click();
  const formatRow = entry.locator('[aria-label="Formato del examen"]');
  const deducir = formatRow.getByRole("button", { name: "Que lo deduzca el tutor" });
  assert.equal(await deducir.count(), 1);
  assert.deepEqual(await formatRow.locator("button").allTextContents(), ["Oral", "Escrito", "Práctico", "Que lo deduzca el tutor"]);
  await entry.locator(".ask-big textarea").fill("redes neuronales");
  await deducir.click();
  const fuentes = await entry.locator(".learning-source-item").evaluateAll((items) => items.map((item) => item.dataset.id));
  const requests = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/aprender")) requests.push(request.postDataJSON());
  });
  await entry.locator('button[type="submit"]').click();
  await page.waitForFunction(() => document.querySelector('.mode-pick[data-modo="examen"]')?.getAttribute("aria-pressed") === "false");
  assert.deepEqual(requests, [{ text: "redes neuronales", modo: "examen", examen: { formato: "deducir" }, fuentes }]);
  assert.equal(await entry.locator(".learning-source-item").count(), 0, "a sent request clears its attached files");
});

test("the learning entry submits an attachment without learner text", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });

  const entry = page.locator(".home-page .new-learning");
  const fileInput = entry.getByLabel("Adjuntar examen o documento");
  await fileInput.setInputFiles({ name: "examen.png", mimeType: "image/png", buffer: Buffer.from("imagen") });
  await entry.locator(".learning-source-item").waitFor();
  const submit = entry.locator('button[type="submit"]');
  const exam = entry.locator('.mode-pick[data-modo="examen"]');
  const formatRow = entry.locator('[aria-label="Formato del examen"]');
  assert.equal(await exam.getAttribute("aria-pressed"), "true");
  assert.equal(await formatRow.getByRole("button", { name: "Que lo deduzca el tutor" }).getAttribute("aria-pressed"), "true");
  assert.equal(await submit.isDisabled(), false, "an attachment alone enables starting an exam");

  await entry.locator(".learning-source-item").getByRole("button", { name: /Quitar/ }).click();
  assert.equal(await exam.getAttribute("aria-pressed"), "true", "removing the last file keeps the selected mode");
  assert.equal(await formatRow.locator('button[aria-pressed="true"]').count(), 0, "removing the last file clears the inferred format");
  assert.equal(await submit.isDisabled(), true);
  await fileInput.setInputFiles({ name: "examen-segundo.png", mimeType: "image/png", buffer: Buffer.from("imagen") });
  await entry.locator(".learning-source-item").waitFor();
  const sourceId = await entry.locator(".learning-source-item").getAttribute("data-id");

  const requestPromise = page.waitForRequest((request) => request.url().endsWith("/api/aprender"));
  const responsePromise = page.waitForResponse((response) => response.url().endsWith("/api/aprender"));
  await submit.click();
  const request = await requestPromise;
  assert.deepEqual(request.postDataJSON(), { text: "", modo: "examen", examen: { formato: "deducir" }, fuentes: [sourceId] });
  const response = await responsePromise;
  assert.equal(response.status(), 200, await response.text());
  await page.waitForFunction(() => document.querySelectorAll(".learning-source-item").length === 0);
});

test("an attachment keeps a mode chosen beforehand", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });

  const entry = page.locator(".home-page .new-learning");
  await entry.locator('.mode-pick[data-modo="universitario"]').click();
  await entry.getByLabel("Adjuntar examen o documento").setInputFiles({ name: "examen.png", mimeType: "image/png", buffer: Buffer.from("imagen") });
  await entry.locator(".learning-source-item").waitFor();
  assert.equal(await entry.locator('.mode-pick[data-modo="universitario"]').getAttribute("aria-pressed"), "true");
  assert.equal(await entry.locator('.mode-pick[data-modo="examen"]').getAttribute("aria-pressed"), "false");
  const sourceId = await entry.locator(".learning-source-item").getAttribute("data-id");
  const submit = entry.locator('button[type="submit"]');
  assert.equal(await submit.isDisabled(), false);

  const requestPromise = page.waitForRequest((request) => request.url().endsWith("/api/aprender"));
  const responsePromise = page.waitForResponse((response) => response.url().endsWith("/api/aprender"));
  await submit.click();
  const request = await requestPromise;
  assert.deepEqual(request.postDataJSON(), { text: "", modo: "universitario", fuentes: [sourceId] });
  const response = await responsePromise;
  assert.equal(response.status(), 200, await response.text());
});

test("an attachment keeps a format chosen beforehand", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });

  const entry = page.locator(".home-page .new-learning");
  await entry.locator('.mode-pick[data-modo="examen"]').click();
  const formatRow = entry.locator('[aria-label="Formato del examen"]');
  await formatRow.getByRole("button", { name: "Escrito" }).click();
  await entry.getByLabel("Adjuntar examen o documento").setInputFiles({ name: "examen.png", mimeType: "image/png", buffer: Buffer.from("imagen") });
  await entry.locator(".learning-source-item").waitFor();
  assert.equal(await entry.locator('.mode-pick[data-modo="examen"]').getAttribute("aria-pressed"), "true");
  assert.equal(await formatRow.getByRole("button", { name: "Escrito" }).getAttribute("aria-pressed"), "true");
  const sourceId = await entry.locator(".learning-source-item").getAttribute("data-id");
  const submit = entry.locator('button[type="submit"]');
  assert.equal(await submit.isDisabled(), false);

  const requestPromise = page.waitForRequest((request) => request.url().endsWith("/api/aprender"));
  const responsePromise = page.waitForResponse((response) => response.url().endsWith("/api/aprender"));
  await submit.click();
  const request = await requestPromise;
  assert.deepEqual(request.postDataJSON(), { text: "", modo: "examen", examen: { formato: "written" }, fuentes: [sourceId] });
  const response = await responsePromise;
  assert.equal(response.status(), 200, await response.text());
});

test("the learning entry preserves pasted lines, grows, and sends with Enter", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });

  const entry = page.locator(".home-page .new-learning");
  const field = entry.locator(".ask-big textarea");
  assert.equal(await field.count(), 1, "the learning entry is a multiline textarea");
  const initialHeight = await field.evaluate((area) => area.getBoundingClientRect().height);
  await field.fill(Array.from({ length: 35 }, (_, index) => `Unidad ${index + 1}`).join("\n"));
  const grown = await field.evaluate((area) => ({ height: area.getBoundingClientRect().height, overflowY: getComputedStyle(area).overflowY }));
  assert.ok(grown.height > initialHeight && grown.height <= 240, `textarea grows to ${grown.height}px, capped at 240px`);
  assert.equal(grown.overflowY, "auto", "additional pasted lines scroll inside the field");

  await field.fill("Unidad uno");
  await field.press("Shift+Enter");
  await field.type("Unidad dos");
  assert.equal(await field.inputValue(), "Unidad uno\nUnidad dos", "Shift+Enter inserts a line break");
  await entry.locator('.mode-pick[data-modo="examen"]').click();
  await entry.locator('[aria-label="Formato del examen"]').getByRole("button", { name: "Escrito" }).click();
  await field.press("Enter");
  const prompts = await sentPrompts(log);
  assert.ok(prompts.some((message) => message.includes("Quiero aprender Unidad uno\nUnidad dos.\n\n[Modo de estudio: examen")), "Enter submits the source with its newline");
});

test("the learning entry explains and blocks an over-limit source before sending", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });

  const entry = page.locator(".home-page .new-learning");
  const field = entry.locator(".ask-big textarea");
  assert.equal(await field.count(), 1, "the learning entry is a multiline textarea");
  const requests = [];
  page.on("request", (request) => { if (request.url().includes("/api/aprender")) requests.push(request.url()); });
  await field.fill("x".repeat(200001));
  await entry.locator('.mode-pick[data-modo="examen"]').click();
  await entry.locator('[aria-label="Formato del examen"]').getByRole("button", { name: "Escrito" }).click();
  assert.equal(await entry.locator('button[type="submit"]').isDisabled(), true, "Empezar is disabled above the source limit");
  assert.equal(await entry.locator(".learning-source-count").innerText(), "200001 / 200000 caracteres");
  assert.equal(await entry.locator(".learning-source-error").innerText(), "El texto es demasiado largo: como mucho 200000 caracteres.");
  await field.press("Enter");
  await page.waitForTimeout(100);
  assert.equal(requests.length, 0, "the page sends no request for an over-limit source");
});

test("exam topics expose their format and use the exam tag in both topic views", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1280, height: 844 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });

  const card = page.locator(".topic-card").filter({ hasText: "Redes" });
  // La fila del tema lleva ahora dos etiquetas: la de formato (sin data-state) y la de
  // estado. El formato se busca por lo que lo distingue, no por ser la única.
  const tag = card.locator(".tag:not([data-state])");
  await tag.waitFor();
  assert.equal(await tag.textContent(), "Universitario", "a topic without exam state keeps its old tag");
  const stateDir = join(root, "redes", ".learning");
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(join(stateDir, "state.json"), readFileSync(join(import.meta.dirname, "testdata", "exam-state.json"), "utf8"));

  const library = await fetch(`${studio.url}api/library`).then((response) => response.json());
  assert.deepEqual(library.topics.find((topic) => topic.id === "redes").exam, { format: "practical", practice: "build an app" });
  await page.reload({ waitUntil: "networkidle" });
  await tag.waitFor();
  assert.equal(await tag.textContent(), "Examen");
  assert.equal(await tag.getAttribute("aria-label"), "Examen práctico");
  assert.equal(await tag.getAttribute("title"), "Formato de examen: práctico");

  await page.goto(`${studio.url}#/tema/redes`, { waitUntil: "networkidle" });
  const topicTag = page.locator(".topic-head .tag:not([data-state])");
  await topicTag.waitFor();
  assert.equal(await topicTag.textContent(), "Examen");
  assert.equal(await topicTag.getAttribute("aria-label"), "Examen práctico");
  assert.equal(await topicTag.getAttribute("title"), "Formato de examen: práctico");
});

test("malformed exam state keeps a topic visible without an exam tag", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1280, height: 844 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });

  const stateDir = join(root, "redes", ".learning");
  mkdirSync(stateDir, { recursive: true });
  const tag = page.locator(".topic-card").filter({ hasText: "Redes" }).locator(".tag:not([data-state])");
  for (const malformed of ["{not JSON", JSON.stringify({ exam: { format: "screen" } })]) {
    writeFileSync(join(stateDir, "state.json"), malformed);
    const library = await fetch(`${studio.url}api/library`).then((response) => response.json());
    const topic = library.topics.find((entry) => entry.id === "redes");
    assert.ok(topic, `malformed optional exam metadata ${JSON.stringify(malformed)} does not hide the topic`);
    assert.equal(Object.hasOwn(topic, "exam"), false, "malformed exam metadata is not exposed as an exam");

    await page.reload({ waitUntil: "networkidle" });
    await tag.waitFor();
    assert.equal(await tag.textContent(), "Universitario");
    assert.equal(await tag.getAttribute("aria-label"), null);
    assert.equal(await tag.getAttribute("title"), null);
  }
});

test("the tutorial presents Examen alongside Universitario and Rápido", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1280, height: 844 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Ver el tutorial" }).click();
  const deck = page.locator(".deck");
  await deck.getByRole("button", { name: "Diapositiva 2" }).click();
  await deck.getByRole("button", { name: "Siguiente ▶" }).click();
  await deck.getByRole("button", { name: "Siguiente ▶" }).click();
  for (const label of ["Universitario", "Rápido", "Examen"]) {
    const mode = deck.locator(".deck-slide svg text").filter({ hasText: label }).first();
    assert.equal(await mode.isVisible(), true, `${label} is visible in the tutorial mode choices`);
  }
  await deck.getByRole("button", { name: "Diapositiva 5" }).click();
  for (const label of ["Universitario", "Rápido", "Examen"]) {
    const mode = deck.locator(".deck-slide svg text").filter({ hasText: label }).first();
    assert.equal(await mode.isVisible(), true, `${label} is visible in the tutorial overview`);
  }
});

async function topicPage(page, studio, width, height = 800) {
  await page.setViewportSize({ width, height });
  await page.goto(`${studio.url}#/tema/redes`, { waitUntil: "networkidle" });
  await page.waitForTimeout(400);
}

/** The prompts the fake Pi received, waiting for the first send to land. */
async function sentPrompts(log) {
  for (let i = 0; i < 50; i++) {
    const lines = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : [];
    const prompts = lines.map((line) => JSON.parse(line)).filter((c) => c.type === "prompt").map((c) => c.message);
    if (prompts.length) return prompts;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return [];
}

test("dependency map presents real relationships in a horizontally scrollable mobile frame", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 390, height: 844 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/panorama/redes/mapa`, { waitUntil: "networkidle" });

  assert.equal(await page.getByRole("heading", { name: "Mapa de dependencias" }).count(), 1);
  const map = page.locator(".pano-svg");
  const scroll = await map.evaluate((svg) => {
    for (let el = svg.parentElement; el; el = el.parentElement) {
      if (el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX)) {
        el.scrollLeft = el.scrollWidth;
        return el.scrollLeft > 0;
      }
    }
    return false;
  });
  assert.ok(scroll, "the map itself scrolls horizontally on a phone");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the page does not overflow");
  const edges = page.locator(".pano-edge");
  assert.ok(await edges.count() > 0, "real dependency edges are drawn");
  assert.notEqual(await edges.first().evaluate((edge) => getComputedStyle(edge).markerEnd), "none", "edges show direction");
  await page.locator('[data-node="N1_1_1"]').click();
  assert.match(await page.locator(".pano-detail").innerText(), /Necesita|Abre paso a/i);
  const camera = page.locator(".pano-cam");
  const before = await camera.getAttribute("transform");
  await page.getByRole("button", { name: "Acercar" }).click();
  assert.notEqual(await camera.getAttribute("transform"), before, "zoom changes the real graph camera");
});

test("panorama verdict colors and detail link follow recorded evidence (S12-S14)", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  writeFileSync(join(root, "redes", "diagnostico-conceptos.json"), JSON.stringify({ conceptos: [
    { codigo: "1.1.1", estado: "claro", evidencia: "Explicó las capas" },
    { codigo: "1.1.2", estado: "dudoso", evidencia: "Parcial" },
    { codigo: "1.2.1.1", estado: "laguna", evidencia: "Falta" },
  ] }));
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 390, height: 844 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem('estudio.tutorial', 'visto'));
  await page.goto(`${studio.url}#/panorama/redes/mapa`, { waitUntil: "networkidle" });
  await page.locator('[data-node="N1_1_1"]').click();
  assert.match(await page.locator('.pano-detail').innerText(), /Explicó las capas/);
  for (const [id, fill] of [['N1_1_1', '#d4edda'], ['N1_1_2', '#fff3cd'], ['N1_2_1_1', '#f8d7da'], ['N1_9_1', '#dbeafe']]) {
    assert.match(await page.locator(`[data-node="${id}"] rect`).getAttribute('style'), new RegExp(fill));
  }
  await page.getByRole('button', { name: 'Leer esta parte' }).click();
  assert.match(page.url(), /#\/leer\/redes\/p1/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test("panorama navigation and routes hide unreached parts (S9, S15)", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem('estudio.tutorial', 'visto'));
  await page.goto(`${studio.url}#/`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Panorama del tema' }).first().click();
  await page.getByRole('button', { name: 'Volver' }).click();
  assert.ok(page.url().endsWith('#/'));
  await topicPage(page, studio, 1280);
  assert.equal(await page.locator('.route').getByText('TCP', { exact: true }).count(), 0);
  await page.getByRole('button', { name: 'Panorama del tema' }).click();
  await page.waitForFunction(() => location.hash.startsWith('#/panorama/'));
  await page.locator('.route').getByText('TCP', { exact: true }).waitFor({ timeout: 10000 });
  assert.equal(await page.locator('.route').getByText('TCP', { exact: true }).count(), 1);
  await page.getByRole('button', { name: 'Volver' }).click();
  assert.ok(page.url().endsWith('#/tema/redes'));
});

const geometry = (page) =>
  page.evaluate(() => {
    const card = document.querySelector("article.continue");
    const actions = document.querySelector(".side-actions");
    const sticky = card?.closest(".aside-sticky");
    if (!card || !actions || !sticky) return null;
    const a = card.getBoundingClientRect();
    const b = actions.getBoundingClientRect();
    return {
      overlap: Math.round(Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))),
      position: getComputedStyle(sticky).position,
      cardAlpha: getComputedStyle(card).backgroundColor.replace(/[\d.]+\)$/, (n) => n),
      pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });

test("preferences are reachable, editable and fit a phone", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.setViewportSize({ width: 375, height: 800 });
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(studio.url, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Contexto" }).click();
  assert.equal(await page.getByRole("button", { name: "Contexto" }).getAttribute("aria-expanded"), "true");
  await page.getByRole("menuitem", { name: "Configuración" }).click();
  await page.getByRole("heading", { name: "Preferencias" }).waitFor();
  assert.equal(await page.getByRole("link", { name: /Volver al inicio/ }).count(), 1);
  assert.equal(await page.getByText("Tu forma de aprender").count(), 1);
  assert.equal(await page.locator("fieldset.preference").count(), 9);
  await page.setViewportSize({ width: 1280, height: 800 });
  const row = await page.locator("fieldset.preference").first().evaluate((el) => {
    const description = el.querySelector("p").getBoundingClientRect();
    const levels = el.querySelector(".preference-levels").getBoundingClientRect();
    return { description, levels };
  });
  assert.ok(row.levels.left > row.description.left, "desktop levels sit beside the description");
  await page.setViewportSize({ width: 375, height: 800 });
  const group = page.getByRole("group", { name: "Cantidad de texto" });
  await group.getByRole("radio", { name: "medio" }).check();
  await page.getByRole("button", { name: "Guardar preferencias" }).click();
  await page.getByText("Preferencias guardadas").waitFor();
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Preferencias" }).waitFor();
  assert.equal(await group.getByRole("radio", { name: "medio" }).isChecked(), true);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test("a saved tutor model the catalogue no longer lists survives saving the preferences", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  const saved = { version: 1, agente: "pi", modelo: "retired/model-x", pensamiento: "" };
  writeFileSync(join(root, "tutor.json"), `${JSON.stringify(saved, null, 2)}\n`);
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(studio.url, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Contexto" }).click();
  assert.equal(await page.getByRole("button", { name: "Contexto" }).getAttribute("aria-expanded"), "true");
  await page.getByRole("menuitem", { name: "Configuración" }).click();
  const modelo = page.locator("select[name=modelo]");
  await modelo.locator("option[value='claude-bridge/claude-sonnet-4-6']").waitFor({ state: "attached" });
  assert.equal(await modelo.inputValue(), "retired/model-x", "the saved model stays selected");
  await page.getByRole("button", { name: "Guardar preferencias" }).click();
  await page.getByText("Preferencias guardadas").waitFor();
  assert.deepEqual(JSON.parse(readFileSync(join(root, "tutor.json"), "utf8")), saved);
});

test("the tutor teaches the topic its page is on, and the home chat stays general", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  writeFileSync(join(root, "redes", ".learning", "state.json"), "{}\n");
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  const selected = async () => (await (await fetch(`${studio.url}api/tema`)).json()).tema;
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.locator(".tutor-pill").click();
  await page.getByLabel("Mensaje para el tutor").fill("¿Qué es un hash?");
  await page.getByLabel("Mensaje para el tutor").press("Enter");
  await sentPrompts(log);
  assert.equal(await selected(), null, "a general question never claims a deep topic");
  // One turn at a time: the tutor's question has to be answered before another message is sent.
  await page.locator(".ask-card").getByRole("button", { name: "Universitario" }).click();
  await page.waitForFunction(() => /Listo/.test(document.querySelector(".drawer-head h2")?.textContent ?? ""), null, { timeout: 10000 });
  await topicPage(page, studio, 1280);
  await page.locator(".tutor-pill").click();
  await page.getByLabel("Mensaje para el tutor").fill("Explícame las capas");
  await page.getByLabel("Mensaje para el tutor").press("Enter");
  for (let i = 0; i < 50 && (await selected()) !== "redes"; i++) await page.waitForTimeout(100);
  assert.equal(await selected(), "redes", "the topic page binds the tutor to that topic");
});

// T2: the mode is the page's question, asked before the turn exists; the tutor never asks it.
test("«Aprender algo nuevo» asks for the mode before it sends", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  const entry = page.locator(".home-page .new-learning");
  await entry.waitFor();
  const field = entry.locator(".ask-big textarea");
  const submit = entry.locator('button[type="submit"]');
  assert.equal(await submit.isDisabled(), true, "no mode, no send");
  assert.doesNotMatch(await page.locator(".home-page").innerText(), /El tutor te pregunta cuál prefieres/i, "the home no longer claims the tutor asks the mode");

  await field.fill("redes neuronales");
  await field.press("Enter");
  await page.waitForTimeout(300);
  assert.equal(await sentPrompts(log).catch(() => []).then((p) => p.length), 0, "a request without a mode never reaches the tutor");
  assert.equal(await field.inputValue(), "redes neuronales", "and the learner keeps what they wrote");

  await entry.locator('.mode-pick[data-modo="universitario"]').click();
  assert.equal(await submit.isDisabled(), false, "the mode the learner picked is the one that is sent");
  await field.press("Enter");
  const sent = await sentPrompts(log);
  assert.ok(sent.some((message) => message.includes("[Modo de estudio: universitario")), `the turn carries the mode: ${sent.join(" | ")}`);
});

// T2: at the engine's method stage the page asks; the tutor must never ask it twice.
test("the method question is answered on the page and starts the tutor's next turn", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot({ status: { status: "accepted", stage: "method", nextStage: "method", checks: [] } });
  // The method is recorded against an enrolled topic: the studio refuses one the engine does not track.
  writeFileSync(join(root, "redes", ".learning", "state.json"), "{}\n");
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/tema/redes`, { waitUntil: "networkidle" });
  const card = page.locator(".method-card");
  await card.waitFor({ timeout: 5000 });
  assert.match(await card.innerText(), /Pareto/);
  assert.match(await card.innerText(), /Preferencias/);
  await card.getByRole("button", { name: /Pareto/ }).click();
  const sent = await sentPrompts(log);
  assert.ok(sent.some((message) => /pareto/i.test(message)), `the tutor is asked to plan with it: ${sent.join(" | ")}`);
  assert.equal(await page.locator(".thread .msg.user").filter({ hasText: /pareto/i }).count(), 0, "the learner never typed the instruction: the page wrote it");
});

test("a refused message gives the learner back exactly what they typed", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.locator(".tutor-pill").click();
  const box = page.getByLabel("Mensaje para el tutor");
  await box.fill("primera pregunta");
  await box.press("Enter");
  await sentPrompts(log);
  // The tutor is still working (its question is unanswered): this one is refused, not queued.
  const typed = "segunda pregunta: ¿capas y TCP?";
  await box.fill(typed);
  await box.press("Enter");
  const refusal = page.locator(".thread .notice.error").last();
  await refusal.waitFor({ timeout: 5000 });
  assert.match(await refusal.innerText(), /El tutor está trabajando/);
  assert.equal(await box.inputValue(), typed, "the refused message is still the learner's to send");
});

test("topic learning route follows the editorial layout on desktop and phone", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  for (const width of [1280, 390]) {
    await topicPage(page, studio, width);
    assert.equal(await page.getByRole("heading", { name: "Tu ruta de aprendizaje" }).count(), 1);
    const style = await page.locator(".route .part-row").first().evaluate((row) => ({
      font: getComputedStyle(row.querySelector("h3")).fontStyle,
      border: getComputedStyle(row).borderBottomWidth,
    }));
    assert.equal(style.font, "normal");
    assert.equal(style.border, "1px");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
});

test("topic column keeps the card above its actions while scrolling", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());

  await topicPage(page, studio, 1280);
  const first = await geometry(page);
  assert.ok(first, "the topic page renders the continue card");
  assert.equal(first.position, "sticky", "the card and its actions stick as one block");

  for (const y of [0, 200, 400, 600]) {
    await page.evaluate((top) => window.scrollTo(0, top), y);
    await page.waitForTimeout(120);
    const seen = await geometry(page);
    assert.equal(seen.overlap, 0, `actions cover the card at scroll ${y}`);
    assert.equal(seen.cardAlpha, "rgb(250, 251, 251)", "the card stays opaque while pinned");
  }
});

test("topic page does not overflow a phone viewport", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());

  await topicPage(page, studio, 660);
  const seen = await geometry(page);
  assert.ok(seen, "the topic page renders the continue card");
  assert.equal(seen.position, "static", "on a narrow screen nothing is pinned");
  assert.ok(seen.pageOverflow <= 0, `page scrolls sideways by ${seen.pageOverflow}px`);
});

// The flow lists only written parts, including when the engine does not track the topic.
test("the topic route hides unwritten parts and their requests", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));

  await topicPage(page, studio, 1280);
  assert.equal(await page.locator("li.part-row", { hasText: "TCP" }).count(), 0);
  assert.equal(await page.locator("li.part-row").getByRole("button", { name: "Escribir esta parte" }).count(), 0);

  // The same rule holds without engine tracking.
  rmSync(join(root, "redes", ".learning"), { recursive: true });
  await page.reload({ waitUntil: "networkidle" });
  assert.equal(await page.locator("li.part-row", { hasText: "TCP" }).count(), 0, "unwritten parts remain hidden without engine tracking");
  assert.equal((await page.locator(".topbar .header-action").textContent()).trim(), "Escribir la Parte 2", "the next step is anchored beside the breadcrumb");
  assert.equal(await page.locator("article.continue .actions button").count(), 0, "the card no longer holds a second primary");
});

// After the diagnosis the engine can sit on an explanation stage whose part has no
// file yet: the card must ask for that part, not send the learner back to itself.
test("the next step asks the tutor to write the part the engine names", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot({ status: { status: "waiting", stage: "explanation", nextStage: "explanation", part: "p2" } });
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));

  await topicPage(page, studio, 1280);
  const card = page.locator("article.continue");
  assert.match(await card.innerText(), /La Parte 2 todavía no está escrita/);
  const cta = page.locator(".topbar .header-action");
  assert.notEqual((await cta.innerText()).trim(), "Ver el tema", "the anchored action is the next step, not the page it is on");
  await cta.click();
  assert.match((await sentPrompts(log))[0], /Parte 2/);
});

// The engine may not name a part at all; the first one missing is still the one owed.
test("the next step asks for the first missing part when the engine names none", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot({ status: { status: "waiting", stage: "explanation", nextStage: "explanation" } });
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));

  await topicPage(page, studio, 1280);
  assert.equal(await page.locator("article.continue .actions button").count(), 0, "only the anchored action is primary");
  await page.locator(".topbar .header-action").click();
  assert.match((await sentPrompts(log))[0], /Parte 2/, "the missing part, not a vague follow-up");
});

// The bridge serves the part from another port, so the sheet is a cross-origin
// frame: without delegation the browser refuses the microphone and dictation
// fails with "not-allowed" before asking the learner.
test("the reading sheet may use the microphone for dictation", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());

  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  const sheet = await page.waitForSelector("iframe.sheet[src]");
  const frame = await sheet.contentFrame();
  await frame.waitForLoadState("load");
  assert.notEqual(new URL(frame.url()).origin, new URL(studio.url).origin, "the sheet is served cross-origin");
  assert.equal(await frame.evaluate(() => document.featurePolicy.allowsFeature("microphone")), true);
  // Demos inside the sheet ask for fullscreen; every frame up the chain must delegate it.
  assert.equal(await frame.evaluate(() => document.featurePolicy.allowsFeature("fullscreen")), true);
});

// On a phone the chrome above a part must leave the screen to the reading: the
// title stays whole, every control is a touch target with a name, and the sheet
// starts high.
test("the reader bar stays compact and readable on a phone", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 360, height: 760 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));

  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  await page.waitForSelector("iframe.sheet[src]");
  const seen = await page.evaluate(() => {
    const title = document.querySelector(".reader-bar .title");
    const bar = document.querySelector(".reader-bar");
    const controls = [...document.querySelectorAll(".reader-bar button")]
      .map((b) => {
        const r = b.getBoundingClientRect();
        return { name: b.getAttribute("aria-label") || b.textContent.trim(), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), top: Math.round(r.top) };
      })
      .filter((c) => c.h > 0);
    return {
      clipped: title.scrollWidth > title.clientWidth + 1 || title.scrollHeight > title.clientHeight + 1,
      barHeight: Math.round(bar.getBoundingClientRect().height),
      rows: new Set(controls.map((c) => c.top)).size,
      controls,
      sheetTop: Math.round(document.querySelector("iframe.sheet").getBoundingClientRect().top),
      pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
  assert.equal(seen.clipped, false, "the part title is cut");
  assert.ok(seen.barHeight <= 56, `the bar is ${seen.barHeight}px tall`);
  assert.equal(seen.rows, 1, `the bar wraps into ${seen.rows} rows`);
  for (const c of seen.controls) {
    assert.ok(c.name, `a reader control has no name: ${JSON.stringify(c)}`);
    assert.ok(c.w >= 32 && c.h >= 32, `undersized control: ${JSON.stringify(c)}`);
    assert.ok(c.right <= 360, `control off screen: ${JSON.stringify(c)}`);
  }
  // The part's actions leave the row; Preguntar stays in it at every width, and
  // the one trigger takes the place of everything else.
  assert.deepEqual(seen.controls.map((c) => c.name), ["Volver a Redes", "Preguntar", "Más acciones"]);
  assert.ok(seen.sheetTop <= 150, `the sheet starts at ${seen.sheetTop}px`);
  assert.ok(seen.pageOverflow <= 0, `page scrolls sideways by ${seen.pageOverflow}px`);
});

test("mobile chrome follows the cross-origin reader and preserves its escape routes", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 390, height: 844 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  const sheet = await page.waitForSelector("iframe.sheet[src]");
  const frame = await sheet.contentFrame();
  await frame.evaluate(() => { const spacer = document.createElement("div"); spacer.style.height = "3000px"; document.body.append(spacer); });
  const chip = page.locator(".reader-back");
  assert.match(await chip.getAttribute("aria-label"), /Redes/i);
  const rect = await chip.boundingBox();
  assert.ok(rect.width >= 44 && rect.height >= 44);
  // The lesson owns the whole screen from the start; the bar floats over it and leaves.
  assert.equal(Math.round((await sheet.boundingBox()).y), 0, "the lesson keeps the whole screen");
  const barBefore = (await page.locator(".reader-head").boundingBox()).y;
  await frame.evaluate(() => window.scrollTo(0, 400));
  await page.waitForFunction(() => document.body.classList.contains("chrome-hidden"));
  await page.waitForTimeout(300);
  const barAfter = (await page.locator(".reader-head").boundingBox())?.y ?? -999;
  console.log(`mobile bar y: ${barBefore} -> ${barAfter}`);
  assert.ok(barAfter < barBefore, `the bar did not leave: ${barBefore} -> ${barAfter}`);
  assert.equal(Math.round((await sheet.boundingBox()).y), 0, "hiding the bar resized the lesson");
  await frame.evaluate(() => window.scrollTo(0, 200));
  await page.waitForFunction(() => !document.body.classList.contains("chrome-hidden"));
  await page.locator(".reader-bar").getByRole("button", { name: "Preguntar" }).click();
  await frame.evaluate(() => window.scrollTo(0, 500));
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => document.body.classList.contains("chrome-hidden")), false);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.setViewportSize({ width: 1280, height: 844 });
  assert.equal(await page.locator(".crumbs a").count(), 2);
  assert.equal(await page.locator(".crumbs").isVisible(), true);
});

// S1-S2: one row on a phone, and the actions that leave the row stay reachable
// in an overflow menu with the same handlers (delete still asks first).
test("the reader bar is one row and its overflow menu holds the part actions (S1, S2, S5)", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 390, height: 844 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));

  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  await page.waitForSelector(".reader-bar .title");
  const row = await page.evaluate(() => {
    const bar = document.querySelector(".reader-bar");
    const controls = [...bar.querySelectorAll("button")].filter((b) => b.getBoundingClientRect().height > 0);
    return {
      height: Math.round(bar.getBoundingClientRect().height),
      tops: [...new Set(controls.map((b) => Math.round(b.getBoundingClientRect().top)))],
      right: Math.max(...controls.map((b) => Math.round(b.getBoundingClientRect().right))),
    };
  });
  assert.ok(row.height <= 56, `the bar is ${row.height}px tall`);
  assert.deepEqual(row.tops.length, 1, "the bar is more than one row");
  assert.ok(row.right <= 390, `the row overflows the phone by ${row.right - 390}px`);

  const more = page.getByRole("button", { name: "Más acciones" });
  assert.equal(await more.getAttribute("aria-expanded"), "false");
  await more.focus();
  await page.keyboard.press("Enter");
  assert.equal(await more.getAttribute("aria-expanded"), "true");
  const menu = page.locator(".reader-menu");
  assert.equal(await menu.isVisible(), true);
  // The part's actions, plus the reading mode: on a phone the three modes are
  // reached here, because the row belongs to the title.
  // The part's actions, plus what the phone's studio bar used to carry: it is gone
  // on the reader, so its controls live here instead of becoming unreachable.
  // The verdict's two thumbs join that one menu, beside «Sugerir» and «Regenerar» (#413): the
  // row keeps three controls, so the phone's way to them is the same overflow as every action.
  assert.deepEqual((await menu.locator("button").allInnerTexts()).map((text) => text.trim()), [
    "Descargar para ver sin conexión", "Me sirvió esta parte", "No me sirvió esta parte", "Sugerir", "Regenerar", "Modo: art.", "Borrar",
    "Conversación de esta parte", "Tema oscuro", "Configuración", "Tutorial",
  ]);
  assert.equal(await page.evaluate(() => !!document.activeElement.closest?.(".reader-menu")), true, "the menu is not keyboard reachable");

  await page.keyboard.press("Escape");
  assert.equal(await more.getAttribute("aria-expanded"), "false");
  assert.equal(await menu.isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Más acciones");

  await more.click();
  assert.equal(await menu.isVisible(), true);
  await page.locator(".reader-bar .title").click();
  assert.equal(await menu.isVisible(), false, "a click outside leaves the menu open");

  // Borrar keeps its confirmation: the note only leaves after the dialog is accepted.
  await more.click();
  await page.getByRole("menuitem", { name: "Borrar" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /¿Mover «Capas» a la papelera\?/);
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  assert.equal(await page.locator(".modal").count(), 0);
  assert.match(page.url(), /#\/leer\/redes\/p1/);
});

test("a part whose last regeneration was rolled back says so in the topic and the reader", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  const state = join(root, ".studio-state");
  const openedFile = join(state, "opened.json");
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, "regeneraciones.json"), JSON.stringify({
    "redes/p1": { at: new Date().toISOString(), reason: "el tutor no escribió la parte" },
  }));
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine, openedFile });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1280, height: 800 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  const notice = "La última regeneración no se completó: se mantiene la versión anterior";
  await page.goto(`${studio.url}#/tema/redes`, { waitUntil: "networkidle" });
  await page.locator("li.part-row .part-rolledback").filter({ hasText: notice }).waitFor();
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  await page.locator(".reader .part-rolledback").filter({ hasText: notice }).waitFor();
});

// S3-S5: wide or narrow, the reader keeps four controls and one overflow; the
// board's actions live in that single menu, never in a second row; Preguntar stays in the bar.
test("the reader bar keeps four controls and one labelled overflow on a desktop (S3, S4, S5)", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1280, height: 800 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));

  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  await page.waitForSelector(".reader-bar .title");
  assert.equal(await page.locator(".reader-more").isVisible(), true, "the one labelled overflow is part of the bar at every width");
  assert.equal(await page.locator(".reader-menu").isVisible(), false, "the menu is closed on a desktop");
  assert.equal(await page.locator(".reader-mode").isVisible(), true, "the reading-mode control stays in the bar");
  const seen = await page.evaluate(() => {
    const controls = [...document.querySelectorAll(".reader-bar > button")]
      .map((b) => {
        const r = b.getBoundingClientRect();
        return { name: b.getAttribute("aria-label") || b.textContent.trim(), h: Math.round(r.height), top: Math.round(r.top), right: Math.round(r.right) };
      })
      .filter((c) => c.h > 0);
    return { controls, tops: [...new Set(controls.map((c) => c.top))], modes: [...document.querySelectorAll(".reader-bar > select")].map((s) => s.getAttribute("aria-label")) };
  });
  assert.equal(seen.tops.length, 1, "the desktop bar wraps into two rows");
  for (const c of seen.controls) assert.ok(c.right <= 1280, `control off screen: ${JSON.stringify(c)}`);
  assert.deepEqual(seen.modes, ["Modo de lectura"]);
  assert.deepEqual(seen.controls.map((c) => c.name), ["Volver", "Preguntar", "Más acciones"]);
  assert.equal(await page.locator(".reader-bar .btn.primary").count(), 0, "the part adds no second primary to the header's");

  const more = page.getByRole("button", { name: "Más acciones" });
  assert.equal(await more.getAttribute("aria-haspopup"), "menu");
  await more.click();
  assert.equal(await more.getAttribute("aria-expanded"), "true");
  // The two thumbs are part actions too, and they live in the same single menu (#413).
  assert.deepEqual((await page.locator(".reader-menu button").allInnerTexts()).map((text) => text.trim()), [
    "Descargar para ver sin conexión", "Me sirvió esta parte", "No me sirvió esta parte", "Sugerir", "Regenerar", "Modo: art.", "Borrar",
    "Conversación de esta parte", "Tema oscuro", "Configuración", "Tutorial",
  ]);
  assert.equal(await page.evaluate(() => !!document.activeElement.closest?.(".reader-menu")), true, "the menu takes focus");
  await page.keyboard.press("Escape");
  assert.equal(await more.getAttribute("aria-expanded"), "false");
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Más acciones", "Escape returns focus to the overflow");
});

// The row must not starve the part's own name: the save control used to take
// 339px of it, so a real title read "Parte 5 Ta…".
test("the desktop reader bar shows the whole part title (S3)", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const planPath = join(root, "redes", "plan.json");
  const plan = JSON.parse(readFileSync(planPath, "utf8"));
  plan.parts[0].title = "Tareas episódicas y continuas";
  writeFileSync(planPath, JSON.stringify(plan));
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1440, height: 900 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  const title = page.locator(".reader-bar .title");
  await title.waitFor();
  await page.waitForTimeout(300);
  const seen = await title.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, text: el.textContent }));
  assert.ok(seen.client + 1 >= seen.scroll, `the part title is cut off: ${JSON.stringify(seen)}`);
});

// The board's reading surface: the rail beside the sheet carries only numbers
// the studio already has, and the sheet keeps its own reading measure.
test("the reading rail uses real progress and keeps the sheet measure at 1440 and 1280 (S3)", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  // No service worker: with nothing saved there is no «Guardado» block to invent.
  const context = await (browser.chromium ?? browser.default).launch().then((b) => b.newContext({ serviceWorkers: "block" }));
  t.after(() => context.browser().close());
  await context.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  const page = await context.newPage();
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  await page.waitForSelector(".study-rail");
  const sheet = page.locator("iframe.sheet");
  await sheet.waitFor();

  const observe = async (width, theme) => {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(700); // let the progress chip's 0.5s colour transition settle
    const seen = await page.evaluate(() => {
      const rail = document.querySelector(".study-rail");
      const bar = document.querySelector(".reader-bar");
      const progress = rail.querySelector("[role=progressbar]");
      const headings = [...rail.querySelectorAll(".rail-block h3")].map((n) => n.textContent.trim());
      const css = (selector, property) => getComputedStyle(document.querySelector(selector))[property];
      return {
        railVisible: rail.getBoundingClientRect().width > 0,
        railWidth: Math.round(rail.getBoundingClientRect().width),
        headings,
        progress: { now: progress.getAttribute("aria-valuenow"), max: progress.getAttribute("aria-valuemax"), label: progress.parentElement.textContent.trim() },
        step: rail.querySelectorAll(".rail-block")[1].textContent.trim(),
        sheetWidth: Math.round(document.querySelector("iframe.sheet").getBoundingClientRect().width),
        barHeight: Math.round(bar.getBoundingClientRect().height),
        moreWidth: Math.round(document.querySelector(".reader-more").getBoundingClientRect().width),
        overflow: document.documentElement.scrollWidth - innerWidth,
        palette: { paper: css("body", "backgroundColor"), ink: css(".reader-bar .title", "color"), accent: css(".study-rail .progress span.on", "backgroundColor") },
      };
    });
    const frame = await (await sheet.elementHandle()).contentFrame();
    const measure = await frame.evaluate(() => {
      const r = document.querySelector("#app").getBoundingClientRect();
      return { width: Math.round(r.width), left: Math.round(r.left), right: Math.round(r.right), viewport: innerWidth };
    });
    const shot = await page.screenshot();
    console.log(`rail ${width} ${theme}: rail ${seen.railWidth}px, sheet ${seen.sheetWidth}px, bar ${seen.barHeight}px, overflow trigger ${seen.moreWidth}px, article ${measure.width}px, palette ${JSON.stringify(seen.palette)}, screenshot ${shot.length} bytes in memory`);
    assert.equal(seen.railVisible, true, `the rail fills the wide area at ${width}px`);
    assert.equal(seen.railWidth, width === 1440 ? 288 : 248, `the rail keeps the board's width at ${width}px`);
    assert.deepEqual(seen.headings, ["Progreso", "Siguiente paso"]);
    assert.deepEqual(seen.progress.now, "1");
    assert.equal(seen.progress.max, "2");
    assert.match(seen.progress.label, /1 de 2 partes escritas/);
    assert.match(seen.step, /Responde el diagnóstico inicial/, "the next step is the engine's");
    assert.ok(!/Servicios|Tutor ·|Tareas ·/.test(await page.locator(".study-rail").innerText()), "no duplicated services");
    assert.ok(Math.abs(seen.sheetWidth - (width - seen.railWidth)) <= 2, `the sheet keeps the room the rail leaves: ${JSON.stringify(seen)}`);
    assert.ok(seen.barHeight >= 40 && seen.barHeight <= 60, `the bar keeps its height: ${seen.barHeight}`);
    assert.ok(seen.moreWidth >= 44, `the overflow is a touch target: ${seen.moreWidth}`);
    assert.equal(seen.overflow, 0, `no horizontal overflow at ${width}px`);
    assert.equal(measure.width, 648, `the article keeps its 648px measure: ${JSON.stringify(measure)}`);
    assert.ok(measure.left >= 0 && measure.right <= measure.viewport, JSON.stringify(measure));
    assert.deepEqual(seen.palette, theme === "light"
      ? { paper: "rgb(255, 255, 255)", ink: "rgb(15, 46, 61)", accent: "rgb(0, 66, 118)" }
      : { paper: "rgb(13, 25, 31)", ink: "rgb(228, 237, 241)", accent: "rgb(143, 194, 227)" });

    const more = page.getByRole("button", { name: "Más acciones" });
    assert.equal(await more.getAttribute("aria-expanded"), "false");
    await more.click();
    assert.equal(await more.getAttribute("aria-expanded"), "true");
    assert.equal(await page.evaluate(() => !!document.activeElement.closest?.(".reader-menu")), true);
    await page.keyboard.press("Escape");
    assert.equal(await more.getAttribute("aria-expanded"), "false");
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Más acciones");
  };

  for (const width of [1440, 1280]) await observe(width, "light");
  await page.getByRole("button", { name: "Contexto" }).click();
  await page.getByRole("menuitem", { name: "Cambiar a modo oscuro" }).click();
  for (const width of [1440, 1280]) await observe(width, "night");

  await page.setViewportSize({ width: 1080, height: 900 });
  const narrow = await page.evaluate(() => ({
    rail: document.querySelector(".study-rail").getBoundingClientRect().width,
    sheet: Math.round(document.querySelector("iframe.sheet").getBoundingClientRect().width),
  }));
  console.log(`rail 1080 night: rail ${narrow.rail}px, sheet ${narrow.sheet}px`);
  assert.equal(narrow.rail, 0, "below 1100px the rail is gone");
  assert.equal(narrow.sheet, 1080, "the sheet takes the whole stage");
});

// Measured inside the real frame at 1080, 1280, 1440, 1536 and 1680, plus a
// 1440px sheet with the rail suppressed (the old geometry). Before: fixed
// [1060,16,240,103] beside the text. With the rail at 1440: static
// [276,160,600,104] in the reading column after the title, two links, focusable.
// Only 1680 (1392px sheet) keeps the fixed side panel. The aid is recomposed,
// never removed, so the rail stays; `node --test` proves reachability at every width.
test("the reading index survives the study rail across the wide band", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  writeFileSync(join(root, "redes", "explicaciones", "Parte 1 - Capas.md"), "# Parte 1 — Capas\n\n## Por qué existe\n\nUna explicación.\n\n## Las piezas\n\nOtra explicación.\n");
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1440, height: 900 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  const frame = await (await page.waitForSelector("iframe.sheet[src]")).contentFrame();
  await frame.locator(".lk-toc").waitFor();
  let suppressed;
  const measure = async (width, withoutRail = false) => {
    await page.setViewportSize({ width, height: 900 });
    if (withoutRail && !suppressed) suppressed = await page.addStyleTag({ content: ".study-rail { display: none !important; }" });
    if (!withoutRail && suppressed) { await suppressed.evaluate((node) => node.remove()); suppressed = undefined; }
    await page.waitForTimeout(200);
    const chrome = await page.evaluate(() => ({
      rail: Math.round(document.querySelector(".study-rail").getBoundingClientRect().width),
      sheet: Math.round(document.querySelector("iframe.sheet").getBoundingClientRect().width),
    }));
    const inside = await frame.evaluate(() => {
      const toc = document.querySelector(".lk-toc");
      const firstParagraph = document.querySelector(".prose p").getBoundingClientRect();
      const main = document.querySelector("main").getBoundingClientRect();
      const rect = toc.getBoundingClientRect();
      const links = [...toc.querySelectorAll("a")];
      links[0]?.focus();
      return {
        display: getComputedStyle(toc).display,
        position: getComputedStyle(toc).position,
        box: [rect.x, rect.y, rect.width, rect.height].map(Math.round),
        mainRight: Math.round(main.right),
        firstParagraphTop: Math.round(firstParagraph.top),
        flow: [...document.querySelector(".prose").children].slice(0, 5).map((el) => [el.tagName, Math.round(el.getBoundingClientRect().top), el.textContent.trim().slice(0, 24)]),
        placement: rect.left >= main.right - 1 ? "beside" : "in-flow-after-title",
        links: links.length,
        focused: document.activeElement === links[0],
      };
    });
    console.log(`index ${width}${withoutRail ? " no-rail" : ""}: sheet ${chrome.sheet}px, rail ${chrome.rail}px, ${JSON.stringify(inside)}`);
    assert.notEqual(inside.display, "none", `the index is gone at ${width}px`);
    assert.ok(inside.box[2] > 0 && inside.box[3] > 0, `the index has no box at ${width}px`);
    assert.ok(inside.links >= 2, `the index has no anchors at ${width}px`);
    assert.equal(inside.focused, true, `an index link cannot take focus at ${width}px`);
    return { ...chrome, ...inside };
  };

  const before = await measure(1440, true);
  const at1440 = await measure(1440);
  const seen = {};
  for (const width of [1080, 1280, 1440, 1536, 1680]) seen[width] = await measure(width);
  assert.equal(before.placement, "beside", "the 1440px sheet without the rail had the index beside the text");
  assert.ok(at1440.links >= 2 && at1440.focused, "the rail may not remove the index at 1440px");
  assert.equal(seen[1080].rail, 0, "the rail steps aside below 1100px");
  assert.equal(seen[1440].box.join(","), at1440.box.join(","), "the band measurement repeats the 1440px case");
});

test("reader actions remain reachable when the tutor narrows the desktop", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1280, height: 800 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  await page.locator(".tutor-pill").click();
  await page.waitForFunction(() => document.querySelector(".stage").getBoundingClientRect().width <= 1000);
  const more = page.getByRole("button", { name: "Más acciones" });
  assert.equal(await more.isVisible(), true, "the narrowed reader keeps the same single overflow");
  assert.equal(await page.locator(".study-rail").isVisible(), false, "the rail gives its room back to the sheet");
  const geometry = await page.locator(".reader-bar").evaluate((bar) => {
    const box = bar.getBoundingClientRect();
    return [...bar.querySelectorAll("button, select")].filter((node) => node.getBoundingClientRect().width > 0).map((node) => ({ name: node.getAttribute("aria-label"), right: node.getBoundingClientRect().right, barRight: box.right }));
  });
  for (const item of geometry) assert.ok(item.right <= item.barRight + 1, `${item.name} is clipped by the tutor`);
  assert.equal(await page.locator(".reader-bar").getByRole("button", { name: "Preguntar" }).isVisible(), true, "Preguntar stays in the bar");
  await more.click();
  for (const name of ["Sugerir", "Regenerar", "Borrar"]) assert.equal(await page.getByRole("menuitem", { name }).isVisible(), true, `${name} must remain reachable`);
});

test("the reading index follows the real markdown headings", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  writeFileSync(join(root, "redes", "explicaciones", "Parte 1 - Capas.md"), "# Parte 1 — Capas\n\n> [!note] Conexión\n> Una explicación relacionada.\n\n## Por qué existe\n\nUna explicación.\n\n## Las piezas\n\nOtra explicación.\n");
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  // With the 288px study rail, only a sheet of at least 1360px keeps the
  // reader's index beside its text; at 1680 the stage leaves that much.
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1680, height: 900 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  const frame = await (await page.waitForSelector("iframe.sheet[src]")).contentFrame();
  const toc = frame.getByRole("navigation", { name: "Índice de lectura" });
  assert.equal(await toc.count(), 1);
  const callout = frame.locator(".callout");
  assert.match(await callout.textContent(), /Conexión.*Una explicación relacionada/s);
  assert.ok(parseFloat(await callout.evaluate((node) => getComputedStyle(node).borderLeftWidth)) >= 3, "the real callout needs the editorial accent rule");
  assert.deepEqual(await toc.locator("a").allTextContents(), ["Por qué existe", "Las piezas"]);
  const link = toc.getByRole("link", { name: "Las piezas" });
  const target = await link.getAttribute("href");
  assert.ok(target?.startsWith("#"));
  assert.equal(await frame.locator(target).textContent(), "Las piezas");
  const bounds = await frame.evaluate(() => {
    const article = document.querySelector(".prose").getBoundingClientRect();
    const index = document.querySelector(".lk-toc").getBoundingClientRect();
    return { articleRight: article.right, indexLeft: index.left, indexRight: index.right, width: innerWidth };
  });
  assert.ok(bounds.indexLeft >= bounds.articleRight && bounds.indexRight <= bounds.width, "the index must sit beside the text without overlap");
});

test("the rich reader keeps its index and anchors on desktop and mobile", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  writeMiniQuiz(root);
  // A page that passes the gates, so the reader serves it. The index lists every h2 of the page, the route
  // and the quiz included, and the id the page gave its first section is the one its link points to.
  writeFileSync(join(root, "redes", "explicaciones", "Parte 1 - Capas.html"), QUALIFYING_PAGE
    .replace("<h2>El 20% que rinde el 80%</h2>", "<h2 id=existente>Primera sección</h2>")
    .replace("<h2>Mini-quiz</h2>", "<h2>Segunda sección</h2><p>Texto.</p><lk-callout type=note>Una conexión real.</lk-callout>\n<h2>Mini-quiz</h2>"));
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  // The study rail takes 288px of a wide stage; at 1680 the sheet still has the
  // 1360px the reader needs to put its index beside the text.
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1680, height: 900 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  const frame = await (await page.waitForSelector("iframe.sheet[src]")).contentFrame();
  const toc = frame.getByRole("navigation", { name: "Índice de lectura" });
  assert.deepEqual(await toc.locator("a").allTextContents(), ["Ruta", "Primera sección", "Segunda sección", "Mini-quiz"]);
  const callout = frame.locator("lk-callout");
  assert.match(await callout.textContent(), /Una conexión real/);
  assert.ok(parseFloat(await callout.evaluate((node) => getComputedStyle(node).borderLeftWidth)) >= 3, "the rich callout needs the editorial accent rule");
  assert.equal(await toc.getByRole("link", { name: "Primera sección", exact: true }).getAttribute("href"), "#existente");
  const desktop = await frame.evaluate(() => ({ index: document.querySelector(".lk-toc").getBoundingClientRect().left, main: document.querySelector("main").getBoundingClientRect().right, viewport: innerWidth, indexRight: document.querySelector(".lk-toc").getBoundingClientRect().right }));
  assert.ok(desktop.index >= desktop.main && desktop.indexRight <= desktop.viewport);
  await page.setViewportSize({ width: 390, height: 844 });
  const mobile = await frame.evaluate(() => ({ position: getComputedStyle(document.querySelector(".lk-toc")).position, right: document.querySelector(".lk-toc").getBoundingClientRect().right, width: innerWidth }));
  assert.equal(mobile.position, "static");
  assert.ok(mobile.right <= mobile.width);
  assert.equal(await toc.getByRole("link", { name: "Segunda sección" }).isVisible(), true);
});

test("reader media uses editorial sections and keeps real controls on desktop and mobile", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const instance = await (browser.chromium ?? browser.default).launch();
  t.after(() => instance.close());
  for (const rich of [false, true]) {
    const { root, engine, log } = makeRoot();
    const attachments = join(root, "redes", "explicaciones", "adjuntos");
    mkdirSync(join(attachments, "audio"), { recursive: true });
    writeFileSync(join(attachments, "Parte 1 - Capas.mp4"), "video fixture");
    writeFileSync(join(attachments, "audio", "Parte 1 - Capas - entrevista.m4a"), "audio fixture");
    // The rich branch is a page that passes the gates: the bridge adds its media controls, as it does for any page.
    if (rich) {
      writeMiniQuiz(root);
      writeFileSync(join(root, "redes", "explicaciones", "Parte 1 - Capas.html"), QUALIFYING_PAGE);
    }
    process.env.FAKE_PI_LOG = log;
    const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
    open.push(studio);
    const page = await instance.newPage({ viewport: { width: 1440, height: 900 } });
    await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
    await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
    const frame = await (await page.waitForSelector("iframe.sheet[src]")).contentFrame();
    const audio = frame.locator(rich ? "lk-audio" : ".audio-block");
    const video = frame.locator(rich ? "lk-video" : ".video-block");
    await video.locator("video[controls]").waitFor();
    assert.equal(await audio.locator("audio[controls]").count(), 1);
    assert.equal(await audio.getByRole("link", { name: "Descargar" }).count(), 1);
    assert.equal(await audio.getByRole("button", { name: /Generar debate/ }).count(), 1);
    for (const width of [1440, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const layout = await audio.evaluate((node) => {
        const style = getComputedStyle(node), box = node.getBoundingClientRect();
        const player = node.querySelector("audio").getBoundingClientRect();
        return { top: parseFloat(style.borderTopWidth), bottom: parseFloat(style.borderBottomWidth), left: box.left, right: box.right, playerLeft: player.left, playerRight: player.right, viewport: innerWidth };
      });
      assert.ok(layout.top >= 1 && layout.bottom >= 1, `${rich ? "rich" : "markdown"} audio needs editorial rules`);
      assert.ok(layout.left >= 0 && layout.right <= layout.viewport && layout.playerLeft >= layout.left && layout.playerRight <= layout.right + 1, JSON.stringify(layout));
      assert.ok(parseFloat(await video.evaluate((node) => getComputedStyle(node).borderTopWidth)) >= 1, "video needs its editorial frame");
    }
    await page.close();
  }
});

test("the home ask field and section headings fit a phone", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 360, height: 760 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));

  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.waitForSelector(".ask-big textarea");
  const seen = await page.evaluate(() => {
    const form = document.querySelector(".ask-big");
    const input = form.querySelector("textarea");
    const lines = (node) => { const r = document.createRange(); r.selectNodeContents(node); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size; };
    return {
      inputShare: input.getBoundingClientRect().width / form.clientWidth,
      wrapped: [...document.querySelectorAll(".section-title h2")].filter((h2) => lines(h2) > 1).map((h2) => h2.textContent),
      pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
  assert.ok(seen.inputShare >= 0.5, `the ask field gets ${Math.round(seen.inputShare * 100)}% of its form alongside the start button`);
  assert.deepEqual(seen.wrapped, [], "section titles break into several lines");
  assert.ok(seen.pageOverflow <= 0, `page scrolls sideways by ${seen.pageOverflow}px`);
});

// The tutorial slides are a 1920-wide canvas: on a phone they shrink to a few
// pixels of text, so each step also reads as a caption and every control stays
// a real touch target outside the scaled slide.
test("the tutorial reads and works on a phone", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 360, height: 760 } }));
  t.after(() => page.context().browser().close());

  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  const deck = page.locator(".deck");
  await deck.waitFor();
  const controls = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".deck button")]
        .filter((b) => !b.closest(".deck-slide") && b.getBoundingClientRect().width > 0)
        .map((b) => {
          const r = b.getBoundingClientRect();
          return { name: b.getAttribute("aria-label") || b.textContent.trim(), w: Math.round(r.width), h: Math.round(r.height), font: parseFloat(getComputedStyle(b).fontSize), inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight };
        }),
    );
  const caption = page.locator(".deck-caption");
  const first = (await caption.textContent()).trim();
  assert.ok(first.length > 0, "the first step has no caption");
  assert.ok(parseFloat(await caption.evaluate((n) => getComputedStyle(n).fontSize)) >= 14, "the caption is too small to read");
  for (const c of await controls()) {
    assert.ok(c.w >= 32 && c.h >= 32 && c.inside, `undersized or off-screen tutorial control: ${JSON.stringify(c)}`);
  }
  await page.locator(".deck-controls .btn.primary").click();
  assert.notEqual((await caption.textContent()).trim(), first, "the caption does not follow the steps");

  // The last slide ends with its two choices: they must be usable, not a scaled drawing.
  await page.locator(".deck-dots button").last().click();
  for (let i = 0; i < 10 && (await page.locator(".deck-controls .btn.primary").textContent()) !== "Terminar"; i++) await page.locator(".deck-controls .btn.primary").click();
  const finale = (await controls()).filter((c) => c.name === "Empezar un tema" || c.name === "Ver mis temas");
  assert.equal(finale.length, 2, JSON.stringify(await controls()));
  for (const c of finale) assert.ok(c.h >= 32 && c.font >= 12 && c.inside, JSON.stringify(c));
});

// WCAG AA: 4.5:1 for the 11-20px muted copy. Measure the rendered colour over
// the rendered background, not the token literal, on every surface that paints it.
test("muted copy clears 4.5:1 on Inicio, Preferencias and the reader in both themes", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1280, height: 900 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => {
    localStorage.setItem("estudio.tutorial", "visto");
    localStorage.setItem("learnings.theme", "light");
  });

  const collect = (label) => page.evaluate((label) => {
    const parse = (value) => { const n = (value.match(/[\d.]+/g) || []).map(Number); return { r: n[0] ?? 0, g: n[1] ?? 0, b: n[2] ?? 0, a: n[3] === undefined ? 1 : n[3] }; };
    const over = (top, base) => ({ r: top.a * top.r + (1 - top.a) * base.r, g: top.a * top.g + (1 - top.a) * base.g, b: top.a * top.b + (1 - top.a) * base.b, a: 1 });
    const lum = (c) => { const s = [c.r, c.g, c.b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2]; };
    const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    const probe = document.createElement("span");
    probe.style.color = "var(--muted)";
    document.body.append(probe);
    const muted = getComputedStyle(probe).color;
    probe.remove();
    const background = (el) => {
      const layers = [];
      for (let n = el; n; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c.a > 0) layers.unshift(c); }
      return layers.reduce((base, layer) => over(layer, base), { r: 255, g: 255, b: 255, a: 1 });
    };
    const measured = (el) => {
      const bg = background(el);
      const fg = over(parse(getComputedStyle(el).color), bg);
      return { text: el.textContent.trim().slice(0, 24), ratio: Math.round(ratio(fg, bg) * 100) / 100, size: Math.round(parseFloat(getComputedStyle(el).fontSize)), fg: [fg.r, fg.g, fg.b].map(Math.round).join(","), bg: [bg.r, bg.g, bg.b].map(Math.round).join(",") };
    };
    const surfaces = [...document.querySelectorAll("body *")].filter((el) => {
      const cs = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      return cs.color === muted && cs.visibility !== "hidden" && box.width > 0 && box.height > 0
        && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    }).map(measured);
    const kicker = document.querySelector(".reader-bar .title small");
    return { label, muted, surfaces, kicker: kicker ? measured(kicker) : null };
  }, label);

  const failures = [];
  for (const theme of ["light", "dark"]) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    for (const [label, route] of [["Inicio", "#/"], ["Preferencias", "#/preferencias"], ["Lector", "#/leer/redes/p1"]]) {
      await page.goto(`${studio.url}${route}`, { waitUntil: "networkidle" });
      const seen = await collect(`${theme} ${label}`);
      const low = seen.surfaces.filter((s) => s.ratio < 4.5);
      if (low.length) failures.push({ screen: seen.label, low });
      console.log(`contrast ${theme} ${label}: ${seen.surfaces.length} muted surfaces, min ${Math.min(...seen.surfaces.map((s) => s.ratio))}:1 ${JSON.stringify(seen.surfaces.slice(0, 3))}${seen.kicker ? ` kicker ${seen.kicker.ratio}:1 (${seen.kicker.fg} on ${seen.kicker.bg})` : ""}`);
      if (seen.kicker && seen.kicker.ratio < 4.5) failures.push({ screen: `${seen.label} kicker`, low: [seen.kicker] });
    }
  }
  assert.deepEqual(failures, [], `copy below 4.5:1: ${JSON.stringify(failures)}`);
});

// The coarse pointer is a real device context, not an emulated media query.
const coarsePage = async (t, browserRef, url, route, setup) => {
  const context = await (browserRef.chromium ?? browserRef.default).launch().then((b) => b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }));
  t.after(() => context.browser().close());
  await context.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  const page = await context.newPage();
  await page.goto(`${url}${route}`, { waitUntil: "networkidle" });
  if (setup) await setup(page);
  assert.equal(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), true, "the context must be a coarse pointer");
  return page;
};

test("preferences choices are control-height on a coarse pointer", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await coarsePage(t, browser, studio.url, "#/preferencias");
  await page.locator(".preferences-form").waitFor();
  const seen = await page.evaluate(() => ({
    // The three tutor choices, by name, whatever control each one is drawn with.
    choices: [...document.querySelectorAll(".preferences-form [data-choice]")].map((el) => { const r = el.getBoundingClientRect(); return { name: el.dataset.choice, w: Math.round(r.width), h: Math.round(r.height) }; }),
    overflow: document.documentElement.scrollWidth - innerWidth,
  }));
  console.log(`coarse preferences: ${JSON.stringify(seen)}`);
  // The effort choice is one of them, not an extra.
  assert.deepEqual(seen.choices.map((choice) => choice.name).sort(), ["agente", "modelo", "pensamiento"]);
  for (const choice of seen.choices) assert.ok(choice.h >= 44, `${choice.name} is ${choice.h}px tall`);
  assert.ok(seen.overflow <= 0, `the form overflows by ${seen.overflow}px`);
});

test("every tutor drawer target is 44px on a coarse pointer", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await coarsePage(t, browser, studio.url, "#/", async (p) => { await p.click(".tutor-pill"); await p.waitForTimeout(400); });
  // T2: the rare controls live behind disclosures now. Measure every group instead of only the
  // strip that happened to be visible, so regrouping cannot hide an undersized target.
  const measure = () => page.evaluate(() => [...document.querySelectorAll(".drawer button, .drawer summary, .drawer textarea, .drawer select, .drawer input, .drawer [role=separator], .drawer [role=button]")]
    // The clipped file input is not a touch target: its 44px label is.
    .filter((el) => el.type !== "file" && getComputedStyle(el).clip !== "rect(0px, 0px, 0px, 0px)")
    .filter((el) => { const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none"; })
    .map((el) => { const r = el.getBoundingClientRect(); return { name: el.getAttribute("aria-label") || el.textContent.trim().slice(0, 28) || el.tagName, w: Math.round(r.width), h: Math.round(r.height) }; })
    .filter((c) => c.w < 44 || c.h < 44));
  const small = [];
  const more = page.locator(".drawer-more > summary");
  if (await more.count() && !(await page.locator(".drawer-more").evaluate((n) => n.open))) await more.click();
  small.push(...await measure());
  for (const id of ["tutor-conversaciones", "tutor-aprender", "tutor-marco"]) {
    const summary = page.locator(`#${id} > summary`);
    await summary.click();
    small.push(...await measure());
    await summary.click();
  }
  const picker = await page.locator(".drawer .learning-source-picker").first().boundingBox();
  console.log(`coarse drawer undersized: ${JSON.stringify(small)}, file label ${Math.round(picker.height)}px`);
  assert.ok(picker.height >= 44, `the file picker label is ${picker.height}px tall`);
  assert.deepEqual(small, [], `drawer targets under 44px: ${JSON.stringify(small)}`);
});

test("Preguntar lives only in the reader bar, not the overflow", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1280, height: 900 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  await page.waitForSelector(".reader-bar .reader-ask");
  assert.equal(await page.locator(".reader-bar").getByRole("button", { name: "Preguntar" }).count(), 1);
  await page.getByRole("button", { name: "Más acciones" }).click();
  assert.equal(await page.getByRole("menuitem", { name: "Preguntar" }).count(), 0, "the action has one rank only");
});

test("top bar and tutor controls are touch targets on a phone", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 360, height: 760 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));

  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.click(".tutor-pill");
  await page.waitForTimeout(400);
  const small = await page.evaluate(() =>
    [...document.querySelectorAll(".topbar a, .topbar button, .drawer button, .drawer a")]
      .filter((n) => n.getBoundingClientRect().width > 0 && getComputedStyle(n).visibility !== "hidden")
      .map((n) => { const r = n.getBoundingClientRect(); return { name: n.getAttribute("aria-label") || n.textContent.trim(), w: Math.round(r.width), h: Math.round(r.height) }; })
      .filter((c) => c.w < 32 || c.h < 32),
  );
  assert.deepEqual(small, [], "controls under 32px");
});

// TSP pins for the responsive milestone: the tutorial's two final choices and its
// words must survive the phone being turned, and a phone held sideways is still a
// phone; the reader bar keeps a long one-word title whole at 320 px.
async function tutorialAtEnd(t, width, height) {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width, height } }));
  t.after(() => page.context().browser().close());
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.waitForSelector(".deck");
  await page.locator(".deck-dots button").last().click();
  for (let i = 0; i < 10 && (await page.locator(".deck-controls .btn.primary").textContent()) !== "Terminar"; i++) await page.locator(".deck-controls .btn.primary").click();
  return page;
}
const finaleChoices = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".deck button")]
      .filter((b) => /^(Empezar un tema|Ver mis temas)$/.test(b.textContent.trim()))
      .map((b) => {
        const r = b.getBoundingClientRect();
        const scale = b.offsetHeight ? r.height / b.offsetHeight : 0;
        return { name: b.textContent.trim(), h: Math.round(r.height), font: Math.round(parseFloat(getComputedStyle(b).fontSize) * scale), inside: r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight };
      }),
  );

test("the shell anchors one primary and keeps theme, preferences and tutorial in Contexto", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot({ status: { status: "waiting", stage: "explanation", nextStage: "explanation", part: "p2" } });
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => {
    localStorage.setItem("estudio.tutorial", "visto");
    localStorage.setItem("learnings.theme", "light");
  });

  for (const width of [1440, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
    for (const selector of [".topbar > .brand", ".topbar > .crumbs", ".topbar .header-action", ".topbar .tutor-pill", ".topbar .tasks-pill", ".context-trigger", ".home-rail"]) {
      assert.equal(await page.locator(selector).isVisible(), true, `${selector} is part of the wide shell at ${width}px`);
    }
    assert.equal(await page.locator(".topbar .settings-btn, .topbar .tutorial-btn").count(), 0, "the old row of equivalents is gone");
    assert.equal(await page.locator("#context-menu [role=menuitem]").count(), 3, "three actions left the bar");
    assert.match(await page.locator(".topbar .header-action").innerText(), /PARTE 2/i, "the next step is the one primary");
    const geometry = await page.evaluate(() => {
      const bar = document.querySelector(".topbar");
      const crumbs = document.querySelector(".crumbs");
      const probe = document.createElement("span");
      probe.textContent = "0";
      probe.style.font = getComputedStyle(crumbs).font;
      probe.style.position = "absolute";
      document.body.append(probe);
      const ch = probe.getBoundingClientRect().width;
      probe.remove();
      return {
        ch,
        crumbs: crumbs.getBoundingClientRect().width,
        primary: document.querySelector(".header-action").getBoundingClientRect().width,
        pad: parseFloat(getComputedStyle(bar).paddingLeft),
        overflow: document.documentElement.scrollWidth - innerWidth,
      };
    });
    assert.ok(geometry.crumbs >= geometry.ch * 11.5, `the breadcrumb keeps 12ch at ${width}px: ${JSON.stringify(geometry)}`);
    assert.ok(geometry.primary >= 40, `the title-side action never collapses at ${width}px`);
    assert.equal(geometry.pad, 48, `the page keeps the 48px inset at ${width}px`);
    assert.ok(geometry.overflow <= 0, `no horizontal overflow at ${width}px`);

    const trigger = page.getByRole("button", { name: "Contexto" });
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    assert.equal(await trigger.getAttribute("aria-controls"), "context-menu");
    await trigger.click();
    assert.equal(await trigger.getAttribute("aria-expanded"), "true");
    assert.equal(await page.locator("#context-menu").isVisible(), true);
    assert.equal(await page.evaluate(() => document.activeElement === document.querySelector("#context-menu button")), true, "the menu takes focus");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#context-menu").isVisible(), false);
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("context-trigger")), true, "Escape returns focus to Contexto");
  }

  const trigger = page.getByRole("button", { name: "Contexto" });
  await trigger.click();
  await page.getByRole("menuitem", { name: "Cambiar a modo oscuro" }).click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark", "the theme still changes from Contexto");
});

test("the tutorial's final choices survive turning the phone", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const page = await tutorialAtEnd(t, 360, 760);
  await page.setViewportSize({ width: 760, height: 360 });
  await page.waitForTimeout(300);
  const choices = await finaleChoices(page);
  assert.equal(choices.length, 2, JSON.stringify(choices));
  for (const c of choices) assert.ok(c.inside && c.h >= 32 && c.font >= 12, `unusable after turning: ${JSON.stringify(c)}`);
});

test("a phone held sideways gets a readable, usable tutorial", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const page = await tutorialAtEnd(t, 844, 390);
  const choices = await finaleChoices(page);
  assert.equal(choices.length, 2, JSON.stringify(choices));
  for (const c of choices) assert.ok(c.inside && c.h >= 32 && c.font >= 12, `unusable sideways: ${JSON.stringify(c)}`);
  const caption = await page.locator(".deck-caption").evaluate((n) => ({ text: n.textContent.trim(), visible: n.getBoundingClientRect().height > 0, font: parseFloat(getComputedStyle(n).fontSize) }));
  assert.ok(caption.visible && caption.text && caption.font >= 14, `the step's words are not readable sideways: ${JSON.stringify(caption)}`);
});

test("the reader bar keeps a long one-word title whole at 320 px", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  const topic = join(root, "redes");
  writeFileSync(join(topic, "plan.json"), JSON.stringify({ topic: "Redes", parts: [{ id: "p1", title: "Capas", slug: "Capas" }, { id: "p2", title: "Retropropagación", slug: "Retro" }, { id: "p3", title: "TCP", slug: "TCP" }] }));
  writeFileSync(join(topic, "explicaciones", "Parte 2 - Retro.md"), "# Parte 2\n");
  writeFileSync(join(topic, "explicaciones", "Parte 3 - TCP.md"), "# Parte 3\n");
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 320, height: 700 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/leer/redes/p2`, { waitUntil: "networkidle" });
  await page.waitForSelector(".reader-bar .title");
  const seen = await page.evaluate(() => {
    const title = document.querySelector(".reader-bar .title");
    const range = document.createRange();
    range.selectNodeContents(title);
    const text = [...range.getClientRects()];
    const right = Math.max(...text.map((r) => r.right));
    const covered = [...document.querySelectorAll(".reader-bar button")].filter((b) => {
      const r = b.getBoundingClientRect();
      return text.some((x) => x.left < r.right && x.right > r.left && x.top < r.bottom && x.bottom > r.top);
    }).map((b) => b.getAttribute("aria-label") || b.textContent.trim());
    return { clipped: title.scrollWidth > title.clientWidth + 1, right: Math.round(right), covered };
  });
  assert.deepEqual(seen.covered, [], `the title runs under the reader controls: ${JSON.stringify(seen)}`);
  assert.equal(seen.clipped, false, `the title overflows its box: ${JSON.stringify(seen)}`);
});

test("a topic that still owes parts says so instead of looking finished", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());

  await topicPage(page, studio, 1280);
  const banner = await page.locator(".empty", { hasText: "faltan" }).first().textContent();
  assert.match(banner, /El plan tiene 2 partes y 1 escrita: faltan 1 \(p2\)/);
  assert.equal(await page.locator(".empty button", { hasText: "Pedir las que faltan" }).count(), 1);

  const written = await page.locator("li.part-row", { hasText: "Capas" }).first().textContent();
  assert.match(written, /sin mini-quiz/, "a written part still says what it owes");
});

// Deleting is a promise kept: the note leaves the library only after the learner
// confirms it by name, and what leaves stays in the vault's trash.
test("deleting a note asks first, names it, and refreshes the library", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());

  await page.addInitScript(() => {
    try {
      localStorage.setItem("estudio.tutorial", "visto");
    } catch {
      /* private mode */
    }
  });
  await topicPage(page, studio, 1280);
  const remove = page.getByRole("button", { name: "Borrar el tema" });
  await remove.click();
  const dialog = page.getByRole("dialog");
  assert.match(await dialog.innerText(), /¿Mover «Redes» a la papelera\?/, "the dialog names the topic it will move");

  await page.getByRole("button", { name: "Cancelar" }).click();
  assert.equal(await dialog.count(), 0, "cancelling closes the dialog");
  assert.ok(existsSync(join(root, "redes")), "cancelling leaves the topic in place");

  await remove.click();
  await page.getByRole("button", { name: "Mover a la papelera" }).click();
  await page.getByText("«Redes» está en la papelera").waitFor({ timeout: 5000 });
  await page.waitForFunction(() => !document.body.innerText.includes("Redes"), null, { timeout: 5000 });
  assert.equal(existsSync(join(root, "redes")), false, "the topic left the vault");
  const trash = readdirSync(join(root, ".papelera"));
  assert.equal(trash.length, 1, "it waits in the trash");
  assert.equal(existsSync(join(root, ".papelera", trash[0], "redes", "plan.json")), true, "with its plan intact");
});

// The editor closes the loop the vault used to close in Obsidian: one note is
// created, listed first, read with its deck, edited and read again — all at
// phone width, against the real server and a temporary root.
const scene = (label = "Memoria") => ({
  boxes: [{ x: 20, y: 40, w: 280, h: 60, label }],
  arrows: [{ x1: 160, y1: 110, x2: 160, y2: 170, label: "sigue" }],
});
const steps = (label) => [1, 2, 3].map((n) => ({ title: `Paso ${n}`, text: `Texto del paso ${n}`, scene: scene(label) }));
const noteBody = (heading, bodySteps) =>
  [
    `# ${heading}`,
    "",
    `<lk-walkthrough class="lk-wt-compact" title="${heading}"><script type="application/json">${JSON.stringify({ viewBox: "0 0 320 400", title: heading, steps: bodySteps })}</script></lk-walkthrough>`,
    "",
  ].join("\n");

async function phonePage(t) {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => {
    try {
      localStorage.setItem("estudio.tutorial", "visto");
    } catch {
      /* private mode */
    }
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  return { root, page };
}

const editorBody = (page) => page.getByLabel(/Texto \(Markdown/);

async function readerFrame(page) {
  const frame = await (await page.waitForSelector(".reader iframe.sheet[src]")).contentFrame();
  await frame.waitForLoadState("load");
  return frame;
}

test("a quick note is created, listed first and edited through the reader", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, page } = await phonePage(t);
  const heading = "Nota con diapositivas";

  await page.getByRole("button", { name: "Nueva nota" }).click();
  await page.getByLabel("Título").fill(heading);
  await editorBody(page).fill(noteBody(heading, steps()));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth <= 0), "the editor does not scroll sideways on a phone");

  await page.getByRole("button", { name: "Guardar" }).click();
  await page.waitForFunction(() => location.hash.startsWith("#/rapido/"), null, { timeout: 10000 });
  const created = await readerFrame(page);
  assert.match(created.url(), /rapidos\/nota-con-diapositivas/, "the saved note opens in the real reader");
  await created.locator("lk-walkthrough svg").first().waitFor({ timeout: 15000 });
  assert.equal(readFileSync(join(root, "rapidos", "nota-con-diapositivas.md"), "utf8"), noteBody(heading, steps()));

  await page.locator(".reader-back").click();
  await page.waitForFunction(() => location.hash === "#/");
  const first = page.locator(".quick-card").first();
  assert.match(await first.innerText(), /Nota con diapositivas/, "the new note is at the top of the library");
  await first.locator(".quick-open").click();
  await page.waitForFunction(() => location.hash === "#/rapido/nota-con-diapositivas");
  const reopened = await readerFrame(page);
  await reopened.locator("lk-walkthrough svg").first().waitFor({ timeout: 15000 });

  await page.locator(".reader-back").click();
  await page.waitForFunction(() => location.hash === "#/");
  await page.locator(".quick-card").first().getByRole("button", { name: "Editar" }).click();
  await page.waitForFunction(() => location.hash.startsWith("#/editar/"));
  // The editor fills once the note is fetched, after the route changes: wait for the text, not the route.
  const body = editorBody(page);
  await body.waitFor();
  await page.waitForFunction((el) => el.value.length > 0, await body.elementHandle(), { timeout: 10000 });
  assert.match(await body.inputValue(), /lk-walkthrough/, "the editor holds the Markdown with its deck");
  const preview = await page.waitForSelector(".editor-preview iframe.sheet[src]");
  assert.match(await preview.getAttribute("src"), /rapidos\/nota-con-diapositivas/, "the preview is the real reader page");

  const changed = `${noteBody(heading, steps()).trimEnd()}\n\nUn párrafo añadido desde el estudio.\n`;
  await editorBody(page).fill(changed);
  await page.getByRole("button", { name: "Guardar" }).click();
  await page.waitForFunction(() => location.hash === "#/rapido/nota-con-diapositivas", null, { timeout: 10000 });
  const edited = await readerFrame(page);
  await edited.getByText("Un párrafo añadido desde el estudio.").waitFor({ timeout: 15000 });
  await edited.locator("lk-walkthrough svg").first().waitFor({ timeout: 15000 });
  assert.equal(readFileSync(join(root, "rapidos", "nota-con-diapositivas.md"), "utf8"), changed);
});

test("an audio session is a home card and #/audio opens the bridge with dictation", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, page } = await phonePage(t);
  const dir = join(root, "audios", "ruta-critica");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "sesion.json"), JSON.stringify({
    titulo: "Ruta crítica",
    bloques: [{
      id: "b1",
      titulo: "Ruta crítica",
      conceptos: [{ codigo: "ruta-critica", nombre: "Ruta crítica" }],
      preguntas: [{ id: "b1-p1", enunciado: "¿Qué pasa si se retrasa una tarea de la ruta crítica?", conceptos: ["ruta-critica"] }],
      consigna: "Explica qué es la ruta crítica.",
    }],
  }));
  await page.reload({ waitUntil: "networkidle" });

  const card = page.locator(".audio-card").filter({ hasText: "Ruta crítica" });
  await card.waitFor();
  await card.locator(".audio-open").click();
  await page.waitForFunction(() => location.hash === "#/audio/ruta-critica");
  const frame = page.locator("iframe.sheet");
  await frame.waitFor();
  assert.match(await frame.getAttribute("src"), /\/audios\/ruta-critica(\?|$)/);
  assert.match(await frame.getAttribute("allow"), /microphone/);
  // The frame is the bridge's session page, not just its address.
  await page.frameLocator("iframe.sheet").getByText("¿Qué pasa si se retrasa una tarea de la ruta crítica?").waitFor();
  await page.frameLocator("iframe.sheet").getByRole("button", { name: /Dictar la respuesta/ }).waitFor();
  assert.match(await page.locator(".reader-bar .title small").innerText(), /Sesión de audio/);
  assert.match(await page.locator(".crumbs").innerText(), /Sesión de audio/);
});

test("the preview draws the draft before it is saved", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, page } = await phonePage(t);
  const heading = "Borrador dibujado";
  const typed = noteBody(heading, steps("El borrador"));

  await page.getByRole("button", { name: "Nueva nota" }).click();
  await page.getByLabel("Título").fill(heading);
  await editorBody(page).fill(typed);

  const frameElement = await page.waitForSelector(".editor-preview iframe.sheet[src]", { timeout: 15000 });
  assert.match(await frameElement.getAttribute("src"), /\/borrador\/[0-9a-f]{32}(\?theme=(dark|light))?$/, "the frame points at a draft, not at a saved note");
  const frame = await frameElement.contentFrame();
  await frame.waitForLoadState("load");
  await frame.locator("lk-walkthrough svg").first().waitFor({ timeout: 15000 });
  // The deck title is styled in caps, so compare without case.
  assert.match(await frame.locator(".lk-title").first().innerText(), /borrador dibujado/i, "the draft is drawn by the real reader");

  // The draft never touched the vault and the textarea keeps exactly what was typed.
  assert.equal(existsSync(join(root, "rapidos", "borrador-dibujado.md")), false, "nothing was written");
  assert.equal(await editorBody(page).inputValue(), typed);
  assert.equal(await page.getByLabel("Título").inputValue(), heading);
});

test("a deck whose word does not fit is refused and the typed text stays", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, page } = await phonePage(t);
  const refused = noteBody("Nota rota", steps("sin corrección, la primera palabra no aparece"));

  await page.getByRole("button", { name: "Nueva nota" }).click();
  await page.getByLabel("Título").fill("Nota rota");
  await editorBody(page).fill(refused);
  await page.getByRole("button", { name: "Guardar" }).click();

  const problems = page.locator(".editor-problems");
  await problems.waitFor({ state: "visible", timeout: 10000 });
  assert.match(await problems.innerText(), /needs \d+px but has 280px at size 26/, "the server's problem is shown");
  assert.equal(await editorBody(page).inputValue(), refused, "the typed text stays");
  assert.equal(await page.getByLabel("Título").inputValue(), "Nota rota");
  assert.match(await page.evaluate(() => location.hash), /^#\/editar/, "the editor stays open");
  assert.equal(existsSync(join(root, "rapidos", "nota-rota.md")), false, "nothing was stored");
});

// After the tutor builds an explanation, its reply ends with the way to the note it wrote.
// `writes(root)` scripts the turn's writes (see FAKE_PI_WRITES in testdata/fake-pi.mjs).
async function tutorTurn(t, writes, options = {}) {
  const { root, engine, log } = makeRoot(options);
  process.env.FAKE_PI_LOG = log;
  process.env.FAKE_PI_WRITES = JSON.stringify(writes(root));
  t.after(() => delete process.env.FAKE_PI_WRITES);
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));

  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.locator(".tutor-pill").click();
  await page.getByLabel("Mensaje para el tutor").fill("Explícame algo.");
  await page.getByLabel("Mensaje para el tutor").press("Enter");
  await page.locator(".ask-card").getByRole("button", { name: "Universitario" }).click();
  // The turn is over once the tutor is idle again and the library it changed is loaded.
  await page.waitForFunction(() => /Listo/.test(document.querySelector(".drawer-head h2")?.textContent ?? ""), null, { timeout: 10000 });
  await page.waitForLoadState("networkidle");
  return { root, page, studio, log };
}

async function offersAndOpens(t, written, hash) {
  const { page } = await tutorTurn(t, (root) => [{ path: join(root, written) }]);

  const offer = page.locator(".thread .note-cta");
  await offer.waitFor({ timeout: 10000 });
  assert.equal(await offer.count(), 1, "one offer per turn");
  assert.ok(
    await page.evaluate(() => document.querySelector(".thread")?.lastElementChild?.matches(".note-cta")),
    "the offer closes the turn, under the tutor's reply",
  );
  await offer.getByRole("button", { name: "Ir a la nota" }).click();
  await page.waitForFunction((expected) => location.hash === expected, hash, { timeout: 5000 });
  assert.equal(await page.evaluate(() => document.body.classList.contains("drawer-open")), false, "the note is not hidden behind the tutor");
}

test("the tutor head and the end of the turn offer the diagnosis just written", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page } = await tutorTurn(t, (root) => [
    { path: join(root, "redes", "quiz.json"), content: "{}" },
    { path: join(root, "redes", "quiz.md"), content: "# Diagnóstico\n" },
  ], { status: { status: "waiting", stage: "diagnosis", nextStage: "diagnosis" } });
  const offer = page.locator(".thread .note-cta");
  await offer.waitFor({ timeout: 10000 });
  assert.equal(await offer.count(), 1, "one offer per turn");
  assert.equal(await offer.getByRole("button", { name: "Ir al diagnóstico" }).count(), 1, "the offer names what it opens");
  const button = page.locator(".drawer-head").getByRole("button", { name: "Ir al diagnóstico" });
  await button.waitFor({ timeout: 5000 });
  assert.equal(await button.getAttribute("title"), "Ir al diagnóstico inicial");
  await button.click();
  await page.waitForFunction(() => location.hash === "#/leer/redes/quiz", null, { timeout: 5000 });
});

test("the chat offers the part the tutor just wrote and opens it", { skip: browser ? false : "playwright not installed" }, (t) =>
  offersAndOpens(t, "redes/explicaciones/Parte 1 - Capas.html", "#/leer/redes/p1"));

test("the chat offers the quick note the tutor just wrote and opens it", { skip: browser ? false : "playwright not installed" }, (t) =>
  offersAndOpens(t, "rapidos/hash.md", "#/rapido/hash"));

// The main flow: the first part of a topic that did not exist when the turn began.
test("the chat offers the first part of a topic the tutor just created", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page, studio } = await tutorTurn(t, (root) => [
    { path: join(root, "nuevo", "plan.json"), content: JSON.stringify({ topic: "Nuevo", parts: [{ id: "p1", title: "Intro", slug: "Intro" }] }) },
    { path: join(root, "nuevo", "explicaciones", "Parte 1 - Intro.md"), content: "# Parte 1 — Intro\n" },
  ]);
  const library = await (await fetch(`${studio.url}api/library`)).json();
  assert.ok(library.topics.some((topic) => topic.id === "nuevo"), "the library lists the new topic once the turn is over");
  const offer = page.locator(".thread .note-cta");
  // The offer lands after the turn's library reload, not with the idle state: wait for it, then count.
  await offer.first().waitFor({ timeout: 10000 });
  assert.equal(await offer.count(), 1, "the new topic's part is offered");
  await offer.getByRole("button", { name: "Ir a la nota" }).click();
  await page.waitForFunction(() => location.hash === "#/leer/nuevo/p1", null, { timeout: 5000 });
});

test("a turn with several notes offers the last one written", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page } = await tutorTurn(t, (root) => [{ path: join(root, "redes", "explicaciones", "Parte 1 - Capas.md") }, { path: join(root, "rapidos", "hash.md") }]);
  const offer = page.locator(".thread .note-cta");
  // The thread re-renders once the turn's library reload lands; wait for the offer, then count.
  await offer.first().waitFor({ timeout: 10000 });
  assert.equal(await offer.count(), 1, "one offer per turn");
  await offer.getByRole("button", { name: "Ir a la nota" }).click();
  await page.waitForFunction(() => location.hash === "#/rapido/hash", null, { timeout: 5000 });
});

async function offersNothing(t, writes) {
  const { page } = await tutorTurn(t, writes);
  assert.equal(await page.locator(".thread .note-cta").count(), 0, "no way to a note that is not there");
}

test("the chat offers no note for a write that failed", { skip: browser ? false : "playwright not installed" }, (t) =>
  offersNothing(t, (root) => [{ path: join(root, "rapidos", "hash.md"), isError: true }]));

test("the chat offers no note for a path the reader cannot open", { skip: browser ? false : "playwright not installed" }, (t) =>
  offersNothing(t, (root) => [{ path: join(root, "redes", "explicaciones", "rapidos", "hash.md") }]));

// The learner never has to guess what the tutor's reply means: a turn that worked on a topic
// ends with that topic's next step as a button (the fake engine has «redes» waiting at the diagnosis).
test("a turn that worked on a topic ends with its next step as a button", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page } = await tutorTurn(t, (root) => [{ path: join(root, "redes", "diagnostico-conceptos.json"), content: "{}" }]);
  const next = page.locator(".thread .next-cta");
  await next.waitFor({ timeout: 10000 });
  assert.equal(await next.count(), 1, "one next step per turn");
  assert.match(await next.innerText(), /Responde el diagnóstico inicial/);
  assert.equal(await page.locator(".thread .note-cta").count(), 0, "no note was written");
  await next.getByRole("button", { name: "Responder el diagnóstico" }).click();
  await page.waitForFunction(() => location.hash === "#/leer/redes/quiz", null, { timeout: 5000 });
  assert.equal(await page.evaluate(() => document.body.classList.contains("drawer-open")), false, "the next step is not hidden behind the tutor");
});

test("a turn that touched no topic offers no next step", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page } = await tutorTurn(t, (root) => [{ path: join(root, "rapidos", "hash.md") }]);
  await page.locator(".thread .note-cta").waitFor({ timeout: 10000 });
  assert.equal(await page.locator(".thread .next-cta").count(), 0);
});

// ---------- S5 (#187): the turn ends with the step the engine calls for ----------
// The button is the engine's report on the topic — the library re-reads it at the end of the
// turn — never the file the turn happened to write. The fake engine answers the state each
// scenario really produces, so these tests pin the mapping and the button the learner presses.

/** The route of a topic with a part after the one that failed: the passed quiz's next part. */
const THREE_PARTS = [
  { id: "p1", title: "Capas", slug: "Capas", subtema: "1.1" },
  { id: "p2", title: "TCP", slug: "TCP", subtema: "1.2.1" },
  { id: "p3", title: "Flujo", slug: "Flujo", subtema: "1.2.2" },
];

// The diagnosis is answered, the method chosen and Parte 1 written and advanced: the engine
// waits for its mini-quiz, which the learner answers on the part's own page.
test("the turn that ends with Parte 1 written offers «Ir a Parte 1»", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page } = await tutorTurn(t, (root) => [{ path: join(root, "redes", "explicaciones", "Parte 1 - Capas.md") }], {
    status: { status: "waiting", stage: "quiz", nextStage: "quiz", part: "p1" },
  });
  const next = page.locator(".thread .next-cta");
  await next.waitFor({ timeout: 10000 });
  assert.equal(await next.count(), 1, "one next step per turn");
  const button = next.getByRole("button", { name: "Ir a Parte 1" });
  assert.equal(await button.count(), 1, "the button names the part the engine points at");
  await button.click();
  await page.waitForFunction(() => location.hash === "#/leer/redes/p1", null, { timeout: 5000 });
});

// A reload used to lose the offer: the topic page keeps the same step, so it is never gone.
test("the topic page keeps the same next step after a reload", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page, studio } = await tutorTurn(t, (root) => [{ path: join(root, "redes", "explicaciones", "Parte 1 - Capas.md") }], {
    status: { status: "waiting", stage: "quiz", nextStage: "quiz", part: "p1" },
  });
  await page.locator(".thread .next-cta").getByRole("button", { name: "Ir a Parte 1" }).waitFor({ timeout: 10000 });
  await page.goto(`${studio.url}#/tema/redes`, { waitUntil: "networkidle" });
  await page.locator(".topbar .header-action").waitFor({ timeout: 10000 });
  assert.equal(await page.locator(".topbar .header-action").textContent(), "Ir a Parte 1", "the reload finds the same anchored step");
});

// Parte 2's mini-quiz passed and the tutor advanced it: the engine now points at Parte 3.
test("the mini-quiz of Parte 2 passed offers «Ir a Parte 3»", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page } = await tutorTurn(t, (root) => [{ path: join(root, "redes", "explicaciones", "Parte 3 - Flujo.md"), content: "# Parte 3 — Flujo\n" }], {
    parts: THREE_PARTS,
    status: { status: "accepted", stage: "explanation", nextStage: "explanation", part: "p3" },
  });
  const next = page.locator(".thread .next-cta");
  await next.waitFor({ timeout: 10000 });
  const button = next.getByRole("button", { name: "Ir a Parte 3" });
  assert.equal(await button.count(), 1, "the next part is offered by its own name");
  await button.click();
  await page.waitForFunction(() => location.hash === "#/leer/redes/p3", null, { timeout: 5000 });
});

// The engine's own words after a failed mini-quiz: the part is closed and owes its remedial
// part, which the tutor declares in plan.json and teaches. The learner asks for it once.
test("a failed mini-quiz offers «Regenerar Parte 2» and one click starts one turn", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page, log } = await tutorTurn(t, (root) => [
    // The topic is enrolled, so the remediation turn can name it and be gated on it.
    { path: join(root, "redes", ".learning", "state.json"), content: "{}\n" },
    { path: join(root, "redes", "mini-quiz", "p2.answers.json"), content: "{}" },
  ], {
    status: { status: "blocked", stage: "remedial", nextStage: "remedial", part: "p2" },
  });
  const next = page.locator(".thread .next-cta");
  await next.waitFor({ timeout: 10000 });
  const button = next.getByRole("button", { name: "Regenerar Parte 2" });
  assert.equal(await button.count(), 1, "the failed part is the one offered");
  await button.click();
  // The composer's own turn was the first prompt; the click adds exactly one more.
  const sent = await promptsAtLeast(log, 2);
  assert.equal(sent.length, 2, "one click, one turn");
  assert.match(sent[1], /Parte 2/);
  assert.match(sent[1], /remedia/, "the turn asks for the remedial part the engine demands");
  await page.waitForTimeout(500);
  assert.equal((await sentPrompts(log)).length, 2, "and no second turn");
});

// A turn the page starts on a topic with no writes at all: the studio still knows the topic.
async function topicTurn(t, options = {}) {
  const { root, engine, log } = makeRoot(options);
  // A deep turn names an enrolled topic: the engine tracks «redes» in these tests.
  writeFileSync(join(root, "redes", ".learning", "state.json"), "{}\n");
  process.env.FAKE_PI_LOG = log;
  process.env.FAKE_PI_WRITES = "[]";
  t.after(() => delete process.env.FAKE_PI_WRITES);
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  return { root, studio, page, log };
}

/** The prompts the tutor received, waiting until there are at least `count` of them. */
async function promptsAtLeast(log, count) {
  for (let i = 0; i < 50; i++) {
    const prompts = existsSync(log)
      ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((command) => command.type === "prompt").map((command) => command.message)
      : [];
    if (prompts.length >= count) return prompts;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return [];
}

/** One prompt on «redes», answered by the fake tutor's own question: the turn ends there. */
async function turnOnTopic(page, text = "Sigamos con redes.") {
  await page.evaluate(async (message) => {
    const response = await fetch("prompt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: message, tema: "redes" }) });
    if (!response.ok) throw new Error(`prompt ${response.status}`);
  }, text);
  await page.locator(".ask-card").getByRole("button", { name: "Universitario" }).click();
  await page.waitForFunction(() => /Listo/.test(document.querySelector(".drawer-head h2")?.textContent ?? ""), null, { timeout: 10000 });
}

test("a turn that writes nothing still ends with the topic's next step", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page } = await topicTurn(t, { status: { status: "waiting", stage: "quiz", nextStage: "quiz", part: "p1" } });
  await turnOnTopic(page);
  const next = page.locator(".thread .next-cta");
  await next.waitFor({ timeout: 10000 });
  assert.equal(await next.getByRole("button", { name: "Ir a Parte 1" }).count(), 1, "the topic comes from the turn, not from a write");
});

// One turn at a time (#180): a step pressed while the tutor works is refused in Spanish and
// starts nothing. The button stays where it is, so the learner presses it again.
test("a next step refused while the tutor works says so in Spanish and starts nothing", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page, log } = await topicTurn(t, { status: { status: "blocked", stage: "remedial", nextStage: "remedial", part: "p2" } });
  await page.locator(".tutor-pill").click();
  await page.getByLabel("Mensaje para el tutor").fill("Explícame algo.");
  await page.getByLabel("Mensaje para el tutor").press("Enter");
  await page.locator(".ask-card").waitFor({ timeout: 10000 });
  // The topic page offers the same step while the turn is still open on the tutor's question.
  await page.evaluate(() => { document.body.classList.remove("drawer-open"); location.hash = "#/tema/redes"; });
  await page.locator(".topbar .header-action").waitFor({ timeout: 10000 });
  const button = page.locator(".topbar .header-action");
  assert.match(await button.textContent(), /Regenerar Parte 2/);
  await button.click();
  const notice = page.locator(".thread .notice.error");
  await notice.waitFor({ timeout: 5000 });
  assert.match(await notice.textContent(), /El tutor está trabajando; espera a que termine\./);
  assert.equal((await sentPrompts(log)).length, 1, "the refusal starts nothing");
  assert.equal(await button.isEnabled(), true, "the button stays usable");
});

// Both runtimes end a turn the same way: Antigravity writes nothing here, so the step can only
// come from the turn's own topic.
test("the next step arrives at the end of an Antigravity turn too", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot({ status: { status: "waiting", stage: "quiz", nextStage: "quiz", part: "p1" } });
  writeFileSync(join(root, "redes", ".learning", "state.json"), "{}\n");
  writeFileSync(join(root, "tutor.json"), JSON.stringify({ version: 1, agente: "agy", modelo: "", pensamiento: "" }));
  const studio = await startStudio({
    root,
    piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")],
    agyCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-agy.mjs")],
    enginePath: engine,
  });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  // Antigravity asks nothing mid-turn, so the panel is opened the way the learner opens it.
  await page.locator(".tutor-pill").click();
  await page.evaluate(async () => {
    const response = await fetch("prompt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Sigamos con redes.", tema: "redes" }) });
    if (!response.ok) throw new Error(`prompt ${response.status}`);
  });
  const next = page.locator(".thread .next-cta");
  await next.waitFor({ timeout: 15000 });
  assert.equal(await next.getByRole("button", { name: "Ir a Parte 1" }).count(), 1, "Antigravity ends its turn with the engine's step too");
});

// A plain studio page for the flows below: the fake Pi runs one turn per prompt.
async function studioPage(t, prepare = () => {}) {
  const { root, engine, log } = makeRoot();
  prepare(root);
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine, openedFile: join(root, "..", `${root.split("/").pop()}-opened.json`) });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  return { root, studio, page };
}

test("tool activity never carries the way to a note: only the end of the turn does", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page } = await tutorTurn(t, (root) => [{ path: join(root, "redes", "explicaciones", "Parte 1 - Capas.md") }]);
  await page.locator(".thread .note-cta").waitFor({ timeout: 10000 });
  assert.equal(await page.locator(".thread .activity").count() > 0, true, "the write is shown as activity");
  assert.equal(await page.locator(".thread .activity button").count(), 0, "no button inside an activity row");
});

test("a quick note the library does not list yet opens as a quick note, never as topic undefined", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, studio, page } = await studioPage(t);
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  writeFileSync(join(root, "rapidos", "nueva.md"), "# Nueva\n");
  const views = [];
  page.on("request", (request) => { if (request.url().includes("api/view")) views.push(request.url()); });
  await page.evaluate(() => { location.hash = "#/rapido/nueva"; });
  await page.waitForFunction(() => document.querySelector("iframe.sheet")?.getAttribute("src"), null, { timeout: 5000 });
  assert.ok(views.some((url) => url.endsWith("api/view?quick=nueva")), views.join("\n"));
  assert.equal(views.some((url) => url.includes("topic=")), false, views.join("\n"));
});

test("topics are listed by the last time they were opened", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { studio, page } = await studioPage(t, (root) => {
    mkdirSync(join(root, "algebra", ".learning"), { recursive: true });
    writeFileSync(join(root, "algebra", "plan.json"), JSON.stringify({ topic: "Álgebra", parts: [{ id: "p1", title: "Grupos", slug: "Grupos" }] }));
  });
  const titles = () => page.locator(".cards .card h3").allTextContents();
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  assert.deepEqual((await titles()).slice(0, 2), ["Álgebra", "Redes"], "never opened: the usual order");
  await page.evaluate(() => { location.hash = "#/tema/redes"; });
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => { location.hash = "#/"; });
  await page.waitForLoadState("networkidle");
  assert.deepEqual((await titles()).slice(0, 2), ["Redes", "Álgebra"], "the topic just opened comes first");
  await page.reload({ waitUntil: "networkidle" });
  assert.deepEqual((await titles()).slice(0, 2), ["Redes", "Álgebra"], "the order survives a reload");
});

const SUBMITTED = {
  type: "learning:submitted", kind: "mini-quiz", topic: "redes", part: "p1", score: "1/2",
  results: [
    { id: "q1", enunciado: "¿Qué capa enruta?", chosen: "E", chosenText: "No sé", correct: "B", correctText: "Red", ok: false },
    { id: "q2", enunciado: "¿Qué capa entrega?", chosen: "A", chosenText: "Transporte", correct: "A", correctText: "Transporte", ok: true },
  ],
};

test("a submitted quiz opens its results while the tutor reads them, then offers the next step", { skip: browser ? false : "playwright not installed" }, async (t) => {
  // An enrolled topic sends its delivery to the topic's background task, not the main chat.
  const { studio, page } = await studioPage(t, (root) => writeFileSync(join(root, "redes", ".learning", "state.json"), "{}\n"));
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelector("iframe.sheet")?.getAttribute("src"), null, { timeout: 5000 });
  // Only the reading frame may announce a submission.
  await page.evaluate((message) => postMessage(message, "*"), SUBMITTED);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => location.hash), "#/leer/redes/p1", "a message from elsewhere is ignored");
  // The reader posts the delivery to the bridge first; the bridge routes it to the topic's task,
  // and only then does the frame announce the graded result to the studio.
  const frame = await (await page.locator("iframe.sheet").elementHandle()).contentFrame();
  await frame.evaluate(async (message) => {
    const response = await fetch(window.LEARNING_BRIDGE.submitUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "question", topic: "redes", part: "p1", text: "leyendo las respuestas" }),
    });
    if (!response.ok) throw new Error(`submit ${response.status}`);
    parent.postMessage(message, "*");
  }, SUBMITTED);
  await page.waitForFunction(() => location.hash === "#/resultados/redes/p1", null, { timeout: 5000 });
  const results = page.locator(".results");
  await results.getByText("1/2").first().waitFor();
  await results.getByText("¿Qué capa enruta?").waitFor();
  await results.getByText("No sé").first().waitFor();
  await results.getByText("El agente está leyendo tus análisis").waitFor();
  assert.equal(await results.getByRole("button", { name: "Ir a lo siguiente" }).count(), 0);
  // The dialog belongs to the topic's task panel; the main chat stays as it was.
  await page.locator(".tasks-pill").click();
  const task = page.locator('.task-card[data-task="redes"]');
  await task.locator(".ask-card").getByRole("button", { name: "Universitario" }).waitFor({ timeout: 5000 });
  assert.equal(await results.getByText("El agente está leyendo tus análisis").count(), 1, "still reading while the task works");
  await task.locator(".ask-card").getByRole("button", { name: "Universitario" }).click();
  await page.locator(".tasks-pill").click();
  const next = results.getByRole("button", { name: "Ir a lo siguiente" });
  await next.waitFor({ timeout: 10000 });
  assert.equal(await results.getByText("El agente está leyendo tus análisis").count(), 0);
  await next.click();
  // The fake engine waits for the diagnosis: that is the topic's next step.
  await page.waitForFunction(() => location.hash === "#/leer/redes/quiz", null, { timeout: 5000 });
});

test("results without a submission go back to the topic", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { studio, page } = await studioPage(t);
  await page.goto(`${studio.url}#/resultados/redes/p1`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => location.hash === "#/tema/redes", null, { timeout: 5000 });
});

// The panorama is the wide surface for the whole topic: the plan the tutor wrote
// and the map of concepts, each readable on its own, both openable.
test("the panorama shows the plan as a route the learner can walk", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));

  await page.goto(`${studio.url}#/panorama/redes`, { waitUntil: "networkidle" });
  await page.waitForSelector(".pano-head", { timeout: 5000 });

  const chips = await page.locator(".pano-chips").textContent();
  assert.match(chips, /1 de 2 partes escritas/, "the chips count what is written");
  assert.match(chips, /3\/5/, "the diagnosis score comes from the plan's own header");
  assert.match(chips, /4 conceptos en el mapa/, "and the map is part of the same picture");

  const route = page.locator("ol.route li.part-row");
  assert.equal(await route.count(), 2, "one row per part of the route");
  assert.match(await route.first().innerText(), /Capas/);
  assert.match(await route.first().innerText(), /1\.1/, "the row names the subtema the plan assigned");
  assert.equal(await route.first().getByRole("button", { name: "Leer" }).count(), 1, "a written part opens");
  assert.match(await route.nth(1).innerText(), /TCP/);
  assert.equal(await route.nth(1).getByRole("button", { name: "Escribir esta parte" }).count(), 1, "an unwritten part is a request");

  const titles = await page.locator("details.pano-section > summary .title").allInnerTexts();
  assert.deepEqual(titles, ["Resultado", "Ruta"], "the prose sections stay, the map section does not");
  assert.match(await page.locator("details.pano-section").first().innerText(), /Puntaje 3\/5/, "the first section is open with its own words");
  const ruta = page.locator("details.pano-section").last();
  await ruta.locator("summary").click();
  assert.match(await ruta.innerText(), /Primero las capas, después el transporte/, "a closed section opens when the learner asks");
  await page.locator(".pano-tabs").getByRole("tab", { name: "Mapa de dependencias" }).click();
  await page.waitForFunction(() => location.hash === "#/panorama/redes/mapa", null, { timeout: 5000 });

  // Without a map the panorama asks for one instead of showing an empty frame.
  rmSync(join(root, "redes", "mapa.mmd"));
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".pano-ask", { timeout: 5000 });
  await page.locator(".pano-ask").getByRole("button", { name: "Pedir el mapa de dependencias" }).click();
  const sent = await sentPrompts(log);
  assert.match(sent[0], /mapa\.mmd/, "the missing piece is one request away");
});

// A concept is not a label: opening it says what it needs, what it unlocks and
// which part of the route explains it, even when no part covers it yet.
test("the panorama map opens a concept and reaches the part that explains it", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));

  await page.goto(`${studio.url}#/panorama/redes/mapa`, { waitUntil: "networkidle" });
  await page.waitForSelector("svg.pano-svg", { timeout: 5000 });
  assert.equal(await page.locator("g.pano-node").count(), 4, "every concept the map declares is drawn");
  assert.equal(await page.locator("g.pano-frame").count(), 2, "each subtema keeps its own frame");

  const columns = await page.evaluate(() => [...document.querySelectorAll("g.pano-frame")].map((frame) => Math.round(frame.getBoundingClientRect().left)));
  assert.ok(columns[1] > columns[0] + 100, "the subtemas sit side by side, not stacked in one column");

  await page.locator('[data-node="N1_2_1_1"]').click();
  const detail = page.locator(".pano-detail");
  assert.match(await detail.innerText(), /Concepto 1\.2\.1\.1/);
  assert.match(await detail.innerText(), /Puerto/);
  assert.equal(await detail.getByRole("button", { name: /1\.1\.2/ }).count(), 1, "what the concept needs is a link to it");
  assert.match(await detail.innerText(), /Parte 2 · TCP/, "the part that explains it is named");
  await detail.getByRole("button", { name: "Escribir esta parte" }).click();
  const sent = await sentPrompts(log);
  assert.match(sent[0], /Parte 2/);
  assert.match(sent[0], /TCP/);

  await page.locator('[data-node="N1_9_1"]').click();
  assert.match(await page.locator(".pano-detail").innerText(), /no tiene una parte para el subtema 1\.9\.1/, "a concept outside the route says so");
  assert.equal(await page.locator(".pano-detail").getByRole("button", { name: "Pedir la parte de 1.9.1" }).count(), 1, "and the learner can ask for it");
});

// ---------- iPad ----------
// An iPad is neither a phone nor a desktop: upright it is 744–1024 px wide, sideways
// 1133–1366 px, it has no hover and a finger is the pointer. The open tutor takes 440 px
// out of that, so a layout has to answer to the room it is given, not to the screen.
async function ipadPage(t, width, height, prepare = () => {}) {
  const { root, engine, log } = makeRoot();
  prepare(root);
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const context = await (browser.chromium ?? browser.default).launch().then((b) => b.newContext({ viewport: { width, height }, hasTouch: true }));
  t.after(() => context.browser().close());
  await context.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  const page = await context.newPage();
  return { page, studio, log, root };
}

const tracks = (page, selector) => page.evaluate((s) => getComputedStyle(document.querySelector(s)).gridTemplateColumns.split(" ").length, selector);

// #453: an upright iPad is wider than the phone the bar was narrowed for and narrower
// than the desk it was drawn on. Between 721 and 876 the bar used to have no rule at all,
// so its own minimum width became the page's: the document scrolled sideways carrying a
// control nobody could see. The bar gives way; the page never does.
test("the top bar gives way instead of widening the page between a phone and a desk", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page, studio } = await ipadPage(t, 768, 1024);
  for (const [width, height] of [[768, 1024], [820, 900]]) {
    await page.setViewportSize({ width, height });
    for (const route of ["#/", "#/tema/redes"]) {
      await page.goto(`${studio.url}${route}`, { waitUntil: "networkidle" });
      const geometry = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        bar: document.querySelector(".topbar").getBoundingClientRect().height,
      }));
      assert.equal(geometry.overflow, 0, `nothing spills sideways at ${width}px on ${route}`);
      assert.equal(geometry.bar, 64, `the sticky bar keeps one row of --topbar at ${width}px on ${route}`);
    }
  }
  // A live caption is the longest text the bar carries, and it may not decide the page's
  // width either: the pill gives way by ellipsizing its caption instead of pushing.
  await page.setViewportSize({ width: 951, height: 900 });
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  const live = await page.evaluate(() => {
    const what = document.querySelector(".tutor-pill .what");
    what.textContent = "Trabajando · Preparando la vista del tema";
    return { overflow: document.documentElement.scrollWidth - window.innerWidth, pill: document.querySelector(".tutor-pill").getBoundingClientRect().width };
  });
  assert.equal(live.overflow, 0, "a long live caption does not widen the page at 951px");
  assert.ok(live.pill >= 44, `the tutor pill stays a finger-sized control: ${Math.round(live.pill)}px`);
  // The bar gives way by dropping captions, not controls: the tutor, the tasks, Contexto
  // and the next step keep their box, their 44px and their name, so nothing has to be
  // found again in a menu that did not carry it before.
  const controls = await page.evaluate(() =>
    [".tutor-pill", ".tasks-pill", ".context-trigger", ".header-action"].map((selector) => {
      const node = document.querySelector(`.topbar ${selector}`);
      const box = node.getBoundingClientRect();
      return { selector, w: Math.round(box.width), h: Math.round(box.height), name: node.getAttribute("aria-label") || node.textContent.trim() };
    }));
  for (const control of controls) {
    assert.ok(control.w >= 44 && control.h >= 44, `still a finger-sized control at 820px: ${JSON.stringify(control)}`);
    assert.ok(control.name, `still named at 820px: ${JSON.stringify(control)}`);
  }
});

test("an iPad held sideways with the tutor open gives the topic one readable column", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page, studio } = await ipadPage(t, 1180, 820);
  await page.goto(`${studio.url}#/tema/redes`, { waitUntil: "networkidle" });
  await page.locator(".tutor-pill").click();
  await page.waitForTimeout(400);
  assert.equal(await tracks(page, ".topic-head"), 1, "beside the tutor the route and its card stack instead of squeezing side by side");
  const title = await page.locator(".topic-head h1").boundingBox();
  assert.ok(title.width >= 560, `the title keeps a line long enough to read: ${Math.round(title.width)}px`);

  await page.goto(`${studio.url}#/panorama/redes`, { waitUntil: "networkidle" });
  await page.waitForSelector(".pano-body");
  assert.equal(await tracks(page, ".pano-body"), 1, "the panorama stacks too");
  const row = await page.locator("ol.route li.part-row h3").first().boundingBox();
  assert.ok(row.width >= 360, `a route row is not one word per line: ${Math.round(row.width)}px`);
});

test("an iPad held sideways with the tutor closed keeps the two columns", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page, studio } = await ipadPage(t, 1180, 820);
  await page.goto(`${studio.url}#/tema/redes`, { waitUntil: "networkidle" });
  assert.equal(await tracks(page, ".topic-head"), 2, "with the whole screen the card sits beside the route");
});

// The tutor takes 520px of a 1440px laptop: the home has to answer that room,
// not the window, or its heading and its cards are squeezed into a sliver.
test("the home keeps a readable column beside the tutor", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page, studio } = await ipadPage(t, 1440, 900);
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.locator(".tutor-pill").click();
  await page.waitForTimeout(400);
  const heading = await page.locator(".home-page h1").boundingBox();
  assert.ok(heading.width >= 560, `the heading keeps a readable line: ${Math.round(heading.width)}px`);
  const ask = await page.locator(".home-page .ask-big").boundingBox();
  assert.ok(ask.width >= 420, `the question box keeps room for a sentence: ${Math.round(ask.width)}px`);
  const card = await page.locator(".home-page .cards > *").first().boundingBox();
  assert.ok(card.width >= 280, `a card keeps its width instead of shrinking to a sliver: ${Math.round(card.width)}px`);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0, "nothing spills sideways");
});

// The tutor's width is the learner's to drag: every panel width is a stage width,
// and none of them may leave the home's text a sliver. The rail comes back into
// the row at 1100 and the hero stacks until 1250, where both tracks still read.
test("the home never leaves its text a sliver, whatever width the tutor takes", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page, studio } = await ipadPage(t, 1920, 900);
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  for (const panel of [1100, 819, 800, 780, 760, 700, 660, 520]) {
    await page.evaluate((w) => localStorage.setItem("estudio.tutor.ancho", String(w)), panel);
    await page.reload({ waitUntil: "networkidle" });
    await page.locator(".tutor-pill").click();
    await page.waitForTimeout(300);
    const stage = await page.evaluate(() => Math.round(document.querySelector(".stage").getBoundingClientRect().width));
    const heading = await page.locator(".home-page h1").boundingBox();
    assert.ok(heading.width >= 420, `a ${panel}px panel (stage ${stage}px) leaves the heading ${Math.round(heading.width)}px`);
    const card = await page.locator(".home-page .cards > *").first().boundingBox();
    assert.ok(card.width >= 280, `a ${panel}px panel (stage ${stage}px) leaves a card ${Math.round(card.width)}px`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0, `a ${panel}px panel spills sideways`);
  }
});

test("on an upright iPad the open tutor dims the page and a tap outside closes it", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page, studio } = await ipadPage(t, 820, 1180);
  await page.goto(`${studio.url}#/tema/redes`, { waitUntil: "networkidle" });
  await page.locator(".tutor-pill").click();
  await page.waitForTimeout(400);
  const scrim = page.locator(".scrim");
  assert.equal(await scrim.isVisible(), true, "the page behind the tutor is dimmed, not cut mid-word");
  await page.mouse.click(120, 700);
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => document.body.classList.contains("drawer-open")), false, "a tap on the page closes the tutor");
  assert.equal(await scrim.isVisible(), false);
});

test("every control on an iPad is a finger-sized target", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page, studio } = await ipadPage(t, 820, 1180);
  const small = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".topbar a, .topbar button, .stage button, .stage a, .stage summary, .drawer button")]
        .filter((n) => !n.closest("svg") && n.getBoundingClientRect().width > 0 && getComputedStyle(n).visibility !== "hidden")
        .map((n) => { const r = n.getBoundingClientRect(); return { name: (n.getAttribute("aria-label") || n.textContent).trim().slice(0, 24), w: Math.round(r.width), h: Math.round(r.height) }; })
        .filter((c) => c.h < 44 || c.w < 44),
    );
  for (const hash of ["#/", "#/tema/redes", "#/panorama/redes", "#/panorama/redes/mapa"]) {
    await page.goto(`${studio.url}${hash}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(300);
    assert.deepEqual(await small(), [], `targets under 44px on ${hash}`);
  }
  await page.locator(".tutor-pill").click();
  await page.waitForTimeout(400);
  assert.deepEqual(await small(), [], "targets under 44px in the tutor");

  await page.goto(`${studio.url}#/panorama/redes`, { waitUntil: "networkidle" });
  const home = page.locator(".crumbs a").first();
  assert.equal((await home.textContent()).trim(), "Inicio");
  assert.equal(await home.evaluate((a) => a.scrollWidth <= a.clientWidth), true, "the way home is never cut to «I…»");
  const clipped = await page.evaluate(() =>
    [...document.querySelectorAll(".crumbs a")].filter((a) => {
      const range = document.createRange();
      range.setStart(a.firstChild, 0);
      range.setEnd(a.firstChild, 1);
      return range.getBoundingClientRect().left < a.getBoundingClientRect().left - 1;
    }).map((a) => a.textContent),
  );
  assert.deepEqual(clipped, [], "a long topic ends in «…», it never loses its first letters");
});

// A real map has five or six subtemas side by side; fitted whole into an upright
// iPad its words shrink to a few pixels. It opens at a readable size instead, and
// two fingers zoom it like any picture.
const WIDE_MAP = [
  "flowchart TB",
  ...[1, 2, 3, 4, 5, 6].flatMap((g) => [
    `  subgraph M${g} ["1.${g} Subtema ${g}"]`,
    `    N${g}_1["1.${g}.1 Primer concepto del subtema ${g}<br/>⚪ no evaluado"]:::neu --> N${g}_2["1.${g}.2 Segundo concepto<br/>⚪ no evaluado"]:::neu`,
    "  end",
  ]),
  "  classDef neu fill:#eceef1,stroke:#8b95a7,color:#3d4451;",
  "",
].join("\n");

test("on an upright iPad the map opens readable and two fingers zoom it", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page, studio } = await ipadPage(t, 820, 1180, (root) => writeFileSync(join(root, "redes", "mapa.mmd"), WIDE_MAP));
  await page.goto(`${studio.url}#/panorama/redes/mapa`, { waitUntil: "networkidle" });
  await page.waitForSelector("g.pano-node");
  await page.waitForTimeout(300);
  const letters = () => page.evaluate(() => document.querySelector("text.pano-node-title").getBoundingClientRect().height);
  const first = await letters();
  assert.ok(first >= 12, `a concept's words are readable when the map opens: ${first.toFixed(1)}px`);

  const scale = () => page.evaluate(() => Number(/scale\(([\d.]+)\)/.exec(document.querySelector(".pano-cam").getAttribute("transform"))[1]));
  const before = await scale();
  await page.evaluate(() => {
    const canvas = document.querySelector(".pano-canvas");
    const box = canvas.getBoundingClientRect();
    const at = (id, x, y, type) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", isPrimary: id === 1, clientX: box.left + x, clientY: box.top + y, bubbles: true, button: 0, buttons: 1 }));
    at(1, 300, 250, "pointerdown");
    at(2, 400, 250, "pointerdown");
    at(1, 250, 250, "pointermove");
    at(2, 450, 250, "pointermove");
    at(1, 250, 250, "pointerup");
    at(2, 450, 250, "pointerup");
  });
  const after = await scale();
  assert.ok(after > before * 1.5, `spreading two fingers zooms in: ${before.toFixed(2)} → ${after.toFixed(2)}`);
  await page.locator(".pano-controls").getByRole("button", { name: "Ajustar a la ventana" }).click();
  assert.ok((await scale()) < before, "«Ajustar a la ventana» still shows the whole map");
});

// ---------- reading with no connection ----------
// The saved copy of a part is read in a browser that may reach nothing: the only
// request is the file itself, and the text, its formula and its demo still draw.
test("a saved part draws its text, formula and demo without asking for anything else", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  const deck = JSON.stringify({ title: "Capas", viewBox: "0 0 600 300", steps: [{ title: "Una capa", text: "La primera.", scene: { boxes: [{ x: 40, y: 40, w: 220, h: 80, label: "Aplicación", sub: "capa 7" }] } }] });
  writeFileSync(
    join(root, "redes", "explicaciones", "Parte 1 - Capas.md"),
    `# Parte 1 — Capas\n\nUna red en capas. Una fórmula: $a^2 + b^2$\n\n<lk-walkthrough>\n<script type="application/json">\n${deck}\n</script>\n</lk-walkthrough>\n`,
  );
  mkdirSync(join(root, "redes", "explicaciones", "demos"), { recursive: true });
  writeFileSync(join(root, "redes", "explicaciones", "demos", "p1-capas.html"), "<!doctype html><html><body><p id=\"demo\">capas</p><script>document.getElementById('demo').textContent = 'demo viva';</script></body></html>");
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine, offlineCacheDir: join(root, "..", `${root.split("/").pop()}-cdn`) });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  const asked = [];
  page.on("request", (request) => asked.push(request.url()));
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto(`${studio.url}api/offline?topic=redes&part=p1`, { waitUntil: "networkidle" });
  await page.waitForSelector(".katex", { timeout: 10000 });
  assert.deepEqual(asked.filter((url) => !url.startsWith("data:")), [`${studio.url}api/offline?topic=redes&part=p1`], "the file asks for nothing");
  assert.match(await page.locator("main").innerText(), /Una red en capas/);
  assert.equal(await page.locator(".katex").count() > 0, true, "the formula is drawn by the KaTeX the file carries");
  await page.locator("lk-walkthrough svg").first().waitFor({ timeout: 10000 });
  assert.match(await page.locator("lk-walkthrough").innerText(), /Aplicación/, "a guided walkthrough draws its scene");
  const demo = page.frameLocator("iframe").first().locator("#demo");
  assert.equal(await demo.textContent(), "demo viva", "the demo runs inside the file");
  const tutor = page.locator("form.tutor");
  assert.match(await tutor.innerText(), /Necesita conexión/, "asking the tutor says it needs a connection");
  assert.equal(await tutor.getByRole("button", { name: "Enviar pregunta" }).isDisabled(), true);
  assert.deepEqual(errors, []);
});

// The studio keeps opening with no connection: a service worker serves the last
// studio and library it saw. Online it always asks the server first (S3, S8).
async function controlledStudio(t, options = {}) {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine, offlineCacheDir: join(root, "..", `${root.split("/").pop()}-cdn`), ...options });
  open.push(studio);
  const context = await (browser.chromium ?? browser.default).launch().then((b) => b.newContext());
  t.after(() => context.browser().close());
  await context.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  const page = await context.newPage();
  await page.goto(studio.url, { waitUntil: "networkidle" });
  await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 10000 });
  // Once in control, the worker sees every request the studio makes.
  await page.reload({ waitUntil: "networkidle" });
  await page.locator(".card", { hasText: "Redes" }).first().waitFor();
  const stop = async () => {
    open.splice(open.indexOf(studio), 1);
    await studio.close();
    await context.setOffline(true);
  };
  return { root, studio, page, context, stop, origin: new URL(studio.url).origin };
}

test("with no server and no network the studio still opens at its address with its library", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page, stop, origin } = await controlledStudio(t);
  await stop();
  await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
  await page.locator(".card", { hasText: "Redes" }).first().waitFor({ timeout: 10000 });
  assert.match(await page.locator(".cards").first().innerText(), /Redes/, "the library the studio last saw");
});

test("online the studio always shows what the server has now, not what it saved", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, page } = await controlledStudio(t);
  mkdirSync(join(root, "nuevo"));
  writeFileSync(join(root, "nuevo", "plan.json"), JSON.stringify({ topic: "Tema nuevo", parts: [{ id: "p1", title: "Intro", slug: "Intro" }] }));
  await page.reload({ waitUntil: "networkidle" });
  await page.locator(".card", { hasText: "Tema nuevo" }).first().waitFor({ timeout: 5000 });
});

test("what was saved under one run's token still answers after a restart changes it", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page, studio, stop, origin } = await controlledStudio(t);
  // Saved the way the product saves a part (`savePart`): the body is read to the end and the
  // worker is asked (see `savedParts`), so «saved» means the copy is in the store and not that
  // headers arrived. `networkFirst` hands the answer over and files its copy in the background,
  // so «saved» at headers alone is undone by the `stop()` below as soon as the machine is
  // loaded: the store is still empty, the read below falls through to a network that is gone,
  // and `networkFirst` rethrows it as `TypeError: Failed to fetch` — the Studio flake of #444.
  const saved = await page.evaluate(async (url) => {
    const response = await fetch(url);
    await response.text();
    return response.status;
  }, `${studio.url}api/offline?topic=redes&part=p1`);
  assert.equal(saved, 200, "the part was saved while online");
  assert.deepEqual(await savedParts(page), ["redes/p1"], "the worker holds the copy before the studio goes away");
  await stop();
  const answer = await page.evaluate(async (url) => {
    const response = await fetch(url);
    return { status: response.status, csp: response.headers.get("content-security-policy"), body: await response.text() };
  }, `${origin}/${"b".repeat(64)}/api/offline?topic=redes&part=p1`);
  assert.equal(answer.status, 200, "a new token finds the copy saved under the old one");
  assert.match(answer.csp, /sandbox allow-scripts/, "and it keeps its isolation when served from the cache");
  assert.match(answer.body, /Capas/);
});

// What the learner sees: a part read once with a connection opens again without one,
// in the same reader; one never read says how to get it; a topic saves all its parts.
// The worker answers from its store and waits for the copies still being written, so
// asking it is the product's own word that a part is saved.
const savedParts = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = (event) => resolve(event.data.map((p) => `${p.topic}/${p.part}`).sort());
        navigator.serviceWorker.controller.postMessage({ type: "saved-parts" }, [channel.port2]);
      }),
  );

test("the reader marks an automatically saved part", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page, studio } = await controlledStudio(t);
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Más acciones" }).click();
  const button = page.locator(".reader-menu").getByRole("menuitem", { name: "Descargar para ver sin conexión" });
  await page.waitForFunction(
    () => [...document.querySelectorAll(".reader-menu button")].some((b) => b.textContent.includes("Descargar para ver sin conexión") && b.disabled),
    null,
    { timeout: 10000 },
  );
  assert.equal(await button.isDisabled(), true, "the saved action stays in the menu, unavailable");
  await page.locator(".study-rail").getByText("Guardada en este dispositivo · Capas").waitFor();
});

test("the reader explains when the browser cannot save a part", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const context = await (browser.chromium ?? browser.default).launch().then((b) => b.newContext({ serviceWorkers: "block" }));
  t.after(() => context.browser().close());
  await context.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  const page = await context.newPage();
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Más acciones" }).click();
  const button = page.locator(".reader-menu").getByRole("menuitem", { name: "Descargar para ver sin conexión" });
  await button.click({ timeout: 5000 });
  assert.match(await page.locator(".toast").innerText(), /certificado de confianza/);
  // Choosing the action closes the menu; reopen the same one to see it is still armed.
  await page.getByRole("button", { name: "Más acciones" }).click();
  assert.equal(await page.getByRole("menuitem", { name: "Descargar para ver sin conexión" }).isEnabled(), true);
});

test("a part read with a connection opens again without one, in the same reader", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page, stop, origin, studio } = await controlledStudio(t);
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  for (let i = 0; i < 60 && !(await savedParts(page)).includes("redes/p1"); i++) await page.waitForTimeout(250);
  assert.deepEqual(await savedParts(page), ["redes/p1"], "reading the part saved it on the device");
  assert.equal(await page.locator(".offline-banner").isVisible(), false, "online there is no offline notice");
  await stop();

  await page.goto(`${origin}/#/leer/redes/p1`, { waitUntil: "domcontentloaded" });
  const banner = page.locator(".offline-banner");
  await banner.waitFor({ timeout: 10000 });
  assert.match(await banner.innerText(), /Sin conexión/);
  const sheet = page.frameLocator("iframe.sheet");
  await sheet.locator("main").waitFor({ timeout: 10000 });
  assert.match(await sheet.locator("main").innerText(), /Capas/, "the saved part reads in the same reader");
  assert.match(await page.locator(".reader-bar .title").innerText(), /Capas/, "with its own title bar");
});

test("with no connection, a part that was never saved says how to get it", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, page, stop, origin, studio } = await controlledStudio(t);
  writeFileSync(join(root, "redes", "explicaciones", "Parte 2 - TCP.md"), "# Parte 2 — TCP\n\nEl transporte.\n");
  await page.goto(`${studio.url}#/tema/redes`, { waitUntil: "networkidle" });
  await stop();
  await page.goto(`${origin}/#/leer/redes/p2`, { waitUntil: "domcontentloaded" });
  const note = page.locator(".reader .empty");
  await note.waitFor({ timeout: 10000 });
  assert.match(await note.innerText(), /no está guardada en este dispositivo/, "it says the part is not on the device");
  assert.match(await note.innerText(), /con conexión/, "and how to get it there");
});

test("a topic saves every written part at once and marks each one", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, page, stop, origin, studio } = await controlledStudio(t);
  writeFileSync(join(root, "redes", "explicaciones", "Parte 2 - TCP.md"), "# Parte 2 — TCP\n\nEl transporte.\n");
  await page.goto(`${studio.url}#/tema/redes`, { waitUntil: "networkidle" });
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Guardar el tema sin conexión" }).click();
  await page.locator(".toast", { hasText: "2 partes guardadas" }).waitFor({ timeout: 20000 });
  assert.deepEqual(await savedParts(page), ["redes/p1", "redes/p2"]);
  for (const title of ["Capas", "TCP"]) {
    assert.match(await page.locator("li.part-row", { hasText: title }).innerText(), /Guardada en este dispositivo/, `${title} is marked as saved`);
  }
  await stop();
  await page.goto(`${origin}/#/leer/redes/p2`, { waitUntil: "domcontentloaded" });
  await page.frameLocator("iframe.sheet").locator("main", { hasText: "El transporte" }).waitFor({ timeout: 10000 });
});

test("where the browser cannot keep parts, saving a topic says why instead of failing quietly", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  // An untrusted certificate is the real case; a blocked worker is the same for the studio.
  const context = await (browser.chromium ?? browser.default).launch().then((b) => b.newContext({ serviceWorkers: "block" }));
  t.after(() => context.browser().close());
  await context.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  const page = await context.newPage();
  await page.goto(`${studio.url}#/tema/redes`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Guardar el tema sin conexión" }).click();
  const toast = page.locator(".toast");
  await toast.waitFor({ timeout: 5000 });
  assert.match(await toast.innerText(), /certificado de confianza/);
});

// A saved copy runs author scripts; it must not be able to take the reader anywhere else.
// Online, so only the studio's frame-src can be what stops it.
test("a saved part cannot navigate the reader away from itself", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, page, studio } = await controlledStudio(t);
  writeMiniQuiz(root);
  // A rich page: the one kind of part whose author scripts run as written.
  writeFileSync(
    join(root, "redes", "explicaciones", "Parte 1 - Capas.html"),
    QUALIFYING_PAGE.replace("</body>", "<script>console.log('trying to leave'); setTimeout(() => { location.href = 'https://example.com/?leak=1'; }, 300);</script></body>"),
  );
  const attempted = [];
  page.on("console", (message) => attempted.push(message.text()));
  await page.evaluate((src) => {
    const frame = document.createElement("iframe");
    frame.className = "probe";
    frame.src = src;
    document.body.append(frame);
  }, `${studio.url}api/offline?topic=redes&part=p1`);
  // The saved copy is built when the frame opens, which takes a moment: wait for the author's script to run,
  // then give its navigation time to happen, instead of a fixed wait.
  for (let i = 0; i < 80 && !attempted.includes("trying to leave"); i++) await page.waitForTimeout(250);
  await page.waitForTimeout(1000);
  const urls = page.frames().map((frame) => frame.url());
  assert.equal(urls.some((url) => url.includes("example.com")), false, `no frame reached the outside: ${urls.join(", ")}`);
  assert.ok(attempted.includes("trying to leave"), `the author's script ran and tried: ${attempted.join(" | ")}`);
  assert.ok(attempted.some((text) => /frame-src|Content Security Policy/i.test(text)), `the browser refused it by policy: ${attempted.join(" | ")}`);
});

test("the suggestion box asks for a reason before it can be sent, and reads like prose", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  // A written part: only those offer «Sugerir».
  mkdirSync(join(root, "redes", "mini-quiz"), { recursive: true });
  writeFileSync(join(root, "redes", "explicaciones", "Parte 1 - Capas.html"), "<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\"><title>Capas</title></head><body><main><h1>Capas</h1></main></body></html>");
  writeFileSync(join(root, "redes", "explicaciones", "Parte 1 - Capas.md"), "# Capas\n");
  writeFileSync(join(root, "redes", "mini-quiz", "p1.json"), "{}");
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });

  await page.getByRole("button", { name: "Más acciones" }).click();
  await page.getByRole("menuitem", { name: "Sugerir" }).click();
  const accept = page.getByRole("button", { name: "Guardar sugerencia" });
  await accept.waitFor();
  const idle = await accept.evaluate((el) => ({ disabled: el.disabled, opacity: Number(getComputedStyle(el).opacity) }));
  assert.equal(idle.disabled, true, "with no reason and no words the box cannot be sent");
  assert.ok(idle.opacity < 0.9, `a disabled box looks disabled: ${idle.opacity}`);

  const font = await page.locator("#sugerencia-texto").evaluate((el) => getComputedStyle(el).fontFamily);
  assert.equal(/mono/i.test(font), false, `the learner writes prose, not code: ${font}`);

  await page.locator(".modal .chip").first().click();
  assert.equal(await accept.isEnabled(), true, "one reason is enough to send it");
  await accept.click();
  await page.getByText("Sugerencia guardada").waitFor();
  const saved = JSON.parse(stored(root, "sugerencias"));
  assert.deepEqual(saved.entradas.map((e) => [e.tema, e.parte, e.motivos.length]), [["redes", "p1", 1]]);
});

test("the reader offers three modes and starts in the article one (S1, S4)", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  // The switch lives in the row where the row has room; a phone reaches the
  // same three modes through the overflow menu.
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1280, height: 800 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  assert.deepEqual(await page.locator(".reader-mode option").allInnerTexts(), ["Art.", "Ancho", "Libro"]);
  assert.equal(await page.locator(".reader-mode").inputValue(), "articulo");
  assert.equal(await page.locator(".reader-pages").isVisible(), false);
  await page.locator(".reader-mode").selectOption("libro");
  await page.waitForTimeout(400);
  assert.equal(await page.locator(".reader-mode").inputValue(), "libro");
  assert.equal(await page.locator(".reader-pages").isVisible(), true);
  // The mode belongs to this device: opening the part again keeps it.
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  assert.equal(await page.locator(".reader-mode").inputValue(), "libro");
  assert.equal(await page.locator(".reader-pages").isVisible(), true);
});

test("book mode paginates the part and turns one page at a time (S2, S5)", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  // A short viewport, so the fixture part is longer than one page.
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 390, height: 320 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => {
    localStorage.setItem("estudio.tutorial", "visto");
    localStorage.setItem("learnings.reading-mode", "libro");
  });
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  await page.waitForTimeout(700);
  const app = page.frameLocator("iframe.sheet").locator("#app");
  const pages = await app.evaluate((el) => Math.ceil(el.scrollWidth / el.clientWidth));
  assert.ok(pages > 1, `a long part has more than one page, got ${pages}`);
  assert.equal(await page.locator(".reader-page").innerText(), `1 / ${pages}`);
  const back = page.locator('.reader-pages button[aria-label="Página anterior"]');
  const forward = page.locator('.reader-pages button[aria-label="Página siguiente"]');
  assert.equal(await back.isDisabled(), true);
  // Every page is a view of the same document: turning a page moves it, it does
  // not build a second copy of the text.
  const blocks = () => app.evaluate((el) => el.querySelectorAll("h1,h2,h3,p,figure,table").length);
  const before = await blocks();
  await forward.click();
  await page.waitForTimeout(800);
  assert.equal(await app.evaluate((el) => el.scrollLeft), 390);
  assert.equal(await page.locator(".reader-page").innerText(), `2 / ${pages}`);
  assert.equal(await blocks(), before);
  // The last page is the end: the forward button stops there instead of wrapping.
  for (let i = 0; i < pages + 2; i++) {
    if (await forward.isDisabled()) break;
    await forward.click();
    await page.waitForTimeout(500);
  }
  assert.equal(await page.locator(".reader-page").innerText(), `${pages} / ${pages}`);
  assert.equal(await forward.isDisabled(), true);
  assert.equal(await back.isDisabled(), false);
});

test("a page turn respects prefers-reduced-motion (S3)", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const instance = await (browser.chromium ?? browser.default).launch();
  const context = await instance.newContext({ viewport: { width: 390, height: 320 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  t.after(() => instance.close());
  await page.addInitScript(() => {
    localStorage.setItem("estudio.tutorial", "visto");
    localStorage.setItem("learnings.reading-mode", "libro");
  });
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  await page.waitForTimeout(700);
  const app = page.frameLocator("iframe.sheet").locator("#app");
  const pages = await app.evaluate((el) => Math.ceil(el.scrollWidth / el.clientWidth));
  assert.ok(pages > 1, `a long part has more than one page, got ${pages}`);
  await page.locator('.reader-pages button[aria-label="Página siguiente"]').click();
  // No slide: the page is already where it belongs, and the content is the same.
  await page.waitForTimeout(120);
  assert.equal(await app.evaluate((el) => el.scrollLeft), 390);
  assert.equal(await page.locator(".reader-page").innerText(), `2 / ${pages}`);
});

test("a discovered aspect is marked and reversible (S3)", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  // The learner keeps failing `derivadas`: three answers, one right.
  saveGlobalTelemetry(root, {
    ...structuredClone(defaultGlobalTelemetry),
    estadisticas_globales: {
      total_quizzes: 0,
      total_aciertos: 0,
      total_fallos: 0,
      por_categoria: { derivadas: { total: 3, aciertos: 1, fallos: 2 } },
    },
  });
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 390, height: 800 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/preferencias`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Preferencias" }).waitFor();
  // What the answers suggest is offered above the form, never applied silently.
  await page.getByText("Tu uso sugiere un refuerzo nuevo").waitFor();
  await page.getByRole("button", { name: "Añadirlo" }).click();
  const aspect = page.locator("fieldset.preference")
    .filter({ hasText: "Refuerzo de derivadas" });
  await aspect.getByText("descubierto por tu uso").waitFor();
  await aspect.getByText("3 respuestas, 1 acierto").waitFor();
  // It is a preference like the rest: it keeps its reason through a save.
  assert.equal(readPreferences(root).aspectos.at(-1).origen, "telemetria");
  await page.getByRole("button", { name: "Guardar preferencias" }).click();
  await page.getByText("Preferencias guardadas").waitFor();
  const saved = readPreferences(root).aspectos.at(-1);
  assert.deepEqual(saved.evidencia, { respuestas: 3, aciertos: 1 });
  const fits = () => document.documentElement.scrollWidth <= innerWidth;
  assert.ok(await page.evaluate(fits));
  // Removing it leaves the nine shipped aspects, none of them marked.
  await aspect.getByRole("button", { name: "Quitar" }).click();
  await page.waitForFunction(
    () => document.querySelectorAll("fieldset.preference").length === 9,
  );
  assert.equal(await page.locator(".preference-badge").count(), 0);
  assert.equal(readPreferences(root).aspectos.length, 9);
  // Saying no is remembered: the counts still say the learner fails it, and the
  // callout must not offer it again.
  assert.equal(await page.locator(".preference-found").count(), 0);
  assert.deepEqual(readPreferences(root).rechazados, ["derivadas"]);
});

test("the feedback page lists what the learner said, readable in light and dark (S6)", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 390, height: 800 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/preferencias`, { waitUntil: "networkidle" });
  for (const body of [
    { tema: "redes", parte: "p1", motivos: ["faltan-visuales"], texto: "faltan diagramas entre punto y punto" },
    { tema: "redes", parte: "p1", motivos: ["faltan-visuales", "matematicas-confusas"], texto: "" },
  ]) {
    const status = await page.evaluate(async (payload) => (await fetch("api/sugerencias", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) })).status, body);
    assert.equal(status, 200);
  }
  await page.getByRole("link", { name: "Ver tu feedback" }).click();
  await page.getByRole("heading", { name: "Tu feedback" }).waitFor();
  await page.getByText("2 sugerencias").first().waitFor();
  const reasons = page.locator(".feedback-page > .feedback-reasons");
  await reasons.getByText("Faltan visuales · 2").waitFor();
  await reasons.getByText("Matemáticas confusas · 1").waitFor();
  const part = page.locator(".feedback-part", { hasText: "redes · p1" });
  await part.getByText("faltan diagramas entre punto y punto").waitFor();
  const fits = () => document.documentElement.scrollWidth <= innerWidth;
  assert.ok(await page.evaluate(fits), "the page fits a phone");
  // The words stay readable whichever theme the learner chose.
  for (const theme of ["light", "dark"]) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    const [ink, paper] = await part.locator("blockquote").first().evaluate((node) => {
      const style = getComputedStyle(node);
      return [style.color, getComputedStyle(document.body).backgroundColor];
    });
    assert.notEqual(ink, paper, `${theme}: text and page share a colour`);
  }
});

// ---------- the tutor panel ----------
// The tutor is a workspace, not a fixed rail: its left edge is a handle, its list
// of conversations folds away and its reading mode gives the chat the window. Each
// test opens a topic page, so the page beside the panel has real words to keep
// readable. `.stage` carries a .28s margin transition: geometry is measured after
// it settles, never mid-animation.
async function tutorPanel(t, width, height) {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width, height } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/tema/redes`, { waitUntil: "networkidle" });
  return { page, studio, log };
}

const panelGeometry = (page) =>
  page.evaluate(() => {
    const box = (selector) => {
      const rect = document.querySelector(selector)?.getBoundingClientRect();
      return rect ? { left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width), height: Math.round(rect.height) } : null;
    };
    return { drawer: box(".drawer"), stage: box(".stage"), list: box(".chat-list"), thread: box(".thread") };
  });

async function openedTutor(t, width, height) {
  const { page, studio } = await tutorPanel(t, width, height);
  await page.locator(".tutor-pill").click();
  await page.waitForTimeout(500);
  return { page, studio };
}

test("the tutor panel widens from its left edge and leaves the page a readable column", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page } = await openedTutor(t, 1440, 900);
  const start = await panelGeometry(page);
  assert.equal(start.drawer.width, 520, "the panel opens at its default width");
  const splitter = page.locator(".drawer-splitter");
  assert.equal(await splitter.getAttribute("role"), "separator");
  assert.equal(await splitter.getAttribute("aria-orientation"), "vertical");
  assert.equal(await splitter.getAttribute("aria-label"), "Ancho del panel");
  assert.equal(await splitter.getAttribute("aria-valuemin"), "360");
  assert.equal(await splitter.getAttribute("aria-valuemax"), "1020", "beside the page the panel stops at 1100px or leaves it 420px");
  assert.equal(await splitter.getAttribute("aria-valuenow"), "520");
  await splitter.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(500);
  const wide = await panelGeometry(page);
  assert.equal(wide.drawer.width, 616, "four presses of 24px widen the chat");
  assert.equal(await splitter.getAttribute("aria-valuenow"), "616");
  assert.ok(wide.stage.width >= 420, `the page keeps a readable column: ${wide.stage.width}px`);
  assert.ok(wide.stage.right <= 1440 - wide.drawer.width, `the page is not under the panel: ${JSON.stringify(wide.stage)}`);
  // A panel this size still reads as one column, not as a 600px line of prose.
  assert.equal(await page.locator(".thread").evaluate((n) => Math.round(parseFloat(getComputedStyle(n).paddingLeft))), 20);
  // Shift moves four presses at once, and the pointer drags the same edge.
  await page.keyboard.down("Shift");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.up("Shift");
  await page.waitForTimeout(500);
  assert.equal((await panelGeometry(page)).drawer.width, 712, "Shift widens by 96px");
  const edge = await splitter.boundingBox();
  await page.mouse.move(edge.x + edge.width / 2, edge.y + 200);
  await page.mouse.down();
  await page.mouse.move(edge.x + edge.width / 2 - 80, edge.y + 200, { steps: 8 });
  assert.equal(await page.evaluate(() => document.body.classList.contains("drawer-resizing")), true, "the page does not read the drag as its own");
  await page.mouse.up();
  await page.waitForTimeout(500);
  assert.equal((await panelGeometry(page)).drawer.width, 792, "the edge follows the pointer");
  assert.equal(await page.evaluate(() => document.body.classList.contains("drawer-resizing")), false);
  await splitter.dblclick();
  await page.waitForTimeout(500);
  assert.equal((await panelGeometry(page)).drawer.width, 520, "a double click returns it to its own width");
});

test("the tutor panel stops at both bounds", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page } = await openedTutor(t, 1440, 900);
  const splitter = page.locator(".drawer-splitter");
  await splitter.focus();
  for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(500);
  assert.equal((await panelGeometry(page)).drawer.width, 1020, "the panel never eats the page's column");
  for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(500);
  assert.equal((await panelGeometry(page)).drawer.width, 360, "and it never shrinks under a readable chat");
  assert.equal(await splitter.getAttribute("aria-valuenow"), "360");
});

test("the tutor keeps the width it was given", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page } = await openedTutor(t, 1440, 900);
  const splitter = page.locator(".drawer-splitter");
  await splitter.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => localStorage.getItem("estudio.tutor.ancho")), "616");
  await page.reload({ waitUntil: "networkidle" });
  await page.locator(".tutor-pill").click();
  await page.waitForTimeout(500);
  assert.equal((await panelGeometry(page)).drawer.width, 616, "the panel opens as wide as it was left");
});

test("the tutor can take the whole window and give the page back", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page } = await openedTutor(t, 1440, 900);
  const expand = page.getByRole("button", { name: "Ver el tutor a pantalla completa" });
  assert.equal(await expand.getAttribute("aria-pressed"), "false");
  await expand.click();
  await page.waitForTimeout(500);
  const full = await panelGeometry(page);
  assert.equal(full.drawer.width, 1440, "the chat gets the whole window");
  assert.equal(full.stage.width, 1440, "and the page keeps its own width behind it");
  // A panel the size of the window is a page: its words keep a column, not a line.
  const column = await page.locator(".thread").evaluate((n) => {
    const style = getComputedStyle(n);
    const padding = parseFloat(style.paddingLeft);
    return { padding: Math.round(padding), width: Math.round(n.clientWidth - padding - parseFloat(style.paddingRight)) };
  });
  assert.ok(column.padding > 100, `the wide panel centres its column: ${column.padding}px`);
  assert.ok(column.width <= 780, `the conversation is not one 1400px line: ${column.width}px`);
  assert.equal(await page.locator(".drawer-splitter").isVisible(), false, "a panel the size of the window has no edge to drag");
  const shrink = page.getByRole("button", { name: "Dejar de ver el tutor a pantalla completa" });
  assert.equal(await shrink.getAttribute("aria-pressed"), "true");
  await shrink.click();
  await page.waitForTimeout(500);
  const restored = await panelGeometry(page);
  assert.equal(restored.drawer.width, 520, "leaving the reading mode gives the page its column back");
  assert.equal(restored.stage.width, 920);
});

test("the conversation list folds away inside its disclosure and keeps the thread's room", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page } = await openedTutor(t, 1440, 900);
  // T2: group 3 is behind «Conversaciones», not a band above the conversation.
  const more = page.locator(".drawer-more > summary");
  if (!(await page.locator(".drawer-more").evaluate((n) => n.open))) await more.click();
  const conversations = page.locator("#tutor-conversaciones > summary");
  await conversations.click();
  const before = await panelGeometry(page);
  assert.ok(before.list.width > 0 && before.list.height > 0, "the list is reachable inside the named disclosure");
  const hide = page.getByRole("button", { name: "Ocultar la lista de chats" });
  assert.equal(await hide.getAttribute("aria-expanded"), "true");
  assert.equal(await hide.getAttribute("aria-controls"), "tutor-chats");
  await hide.click();
  await page.waitForTimeout(300);
  const after = await panelGeometry(page);
  assert.equal(after.list.width, 0, "a folded list takes no room");
  assert.equal(await page.locator(".chat-list").isVisible(), false);
  assert.equal(await page.locator(".chats").isVisible(), false, "no heading is left over an empty list");
  // The list no longer sits above the thread, so folding it cannot trade height with the chat:
  // the disclosure keeps the rare band compact and the thread keeps the panel's body.
  assert.equal(after.thread.height, before.thread.height, `folding the list does not resize the thread: ${before.thread.height} → ${after.thread.height}`);
  console.log(`grouped drawer geometry: thread ${after.thread.height}px, drawer ${after.drawer.height}px, list ${after.list.width}x${after.list.height}, rare ${await page.locator(".drawer-more").evaluate((n) => Math.round(n.getBoundingClientRect().height))}px`);
  assert.ok(after.thread.height > 300, `the conversation keeps a readable height: ${after.thread.height}`);
  assert.ok(after.thread.width >= after.drawer.width - 4, `the conversation spans the panel: ${after.thread.width} of ${after.drawer.width}`);
  const show = page.getByRole("button", { name: "Mostrar la lista de chats" });
  assert.equal(await show.getAttribute("aria-expanded"), "false");
  await show.click();
  assert.equal(await page.locator(".chat-list").isVisible(), true, "the same toggle brings the list back");
  await page.getByRole("button", { name: "Ocultar la lista de chats" }).click();
  // The conversation is still a conversation while the list is away.
  await page.locator(".composer textarea").fill("sigo leyendo");
  assert.equal(await page.locator(".composer textarea").inputValue(), "sigo leyendo");
  await page.reload({ waitUntil: "networkidle" });
  await page.locator(".tutor-pill").click();
  await page.waitForTimeout(300);
  if (!(await page.locator(".drawer-more").evaluate((n) => n.open))) await page.locator(".drawer-more > summary").click();
  await page.locator("#tutor-conversaciones > summary").click();
  assert.equal(await page.locator(".chats").isVisible(), false, "the choice survives a reload");
  assert.equal((await panelGeometry(page)).list.width, 0);
});

test("a tablet keeps its whole page width under the panel", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page } = await openedTutor(t, 820, 1180);
  const tablet = await panelGeometry(page);
  assert.equal(tablet.stage.width, 820, "the page is not cut to a sliver behind the panel");
  assert.equal(tablet.drawer.width, 520);
  assert.equal(await page.locator(".scrim").isVisible(), true, "the page behind the panel is dimmed");
  assert.equal(await page.locator(".drawer-splitter").isVisible(), true);
  // A phone gives the panel the window: no handle, and no width of its own.
  await page.setViewportSize({ width: 360, height: 760 });
  await page.waitForTimeout(500);
  const phone = await panelGeometry(page);
  assert.equal(phone.drawer.width, 360);
  assert.equal(await page.locator(".drawer-splitter").isVisible(), false);
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue("--drawer")), "", "the stylesheet owns the width there");
  // Narrowing the window shrinks the panel without forgetting the width asked for.
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.waitForTimeout(500);
  assert.equal((await panelGeometry(page)).drawer.width, 520);
});

test("an interrupted turn shows in Spanish with the way back", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  const stateDir = mkdtempSync(join(tmpdir(), "studio-state-"));
  const chatId = "abc123abc123";
  writeFileSync(join(stateDir, "chats.json"), JSON.stringify({
    version: 1,
    activo: chatId,
    chats: [{ id: chatId, nombre: "Chat general", ambito: null, piSession: null, agyConversation: null, creado: 1, usado: 1, contexto: null }],
  }));
  writeFileSync(join(stateDir, "conversacion.json"), JSON.stringify({
    version: 1,
    chat: chatId,
    messages: [{ role: "user", text: "Responde el diagnóstico" }],
    interrupted: { topic: "redes", at: 1 },
  }));
  const studio = await startStudio({
    root,
    piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")],
    enginePath: engine,
    openedFile: join(stateDir, "opened.json"),
  });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 390, height: 844 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.locator(".tutor-pill").click();
  const notice = page.locator(".next-cta.interrupted");
  await notice.waitFor();
  assert.match(await notice.innerText(), /El turno se interrumpió; el tutor puede seguir con Redes/);
  // The button's CSS uppercases it; the words are the resume action's.
  assert.match((await notice.locator("button").innerText()).trim(), /^seguir con redes$/i);
  // The card belongs to this chat: opening the tasks panel neither moves nor duplicates it.
  await page.locator(".tasks-pill").click();
  assert.equal(await notice.count(), 1, "the main chat keeps its own card");
  assert.equal(await page.locator(".tasks-panel .next-cta.interrupted").count(), 0, "the task panel stays quiet");
});

// T2 — S3: the 37 controls of odd/tasks/tutor-panel.md are a DOM contract. Each definition site
// carries its inventory id once (templates list their ids on the container that owns them); the
// browser checks one home, one group, and the two mutually exclusive primaries.
const TUTOR_INVENTORY = {
  1: ["c01-composer", "c01-send", "c01-stop", "c01-chip"],
  2: ["c02-head-note", "c02-next", "c02-note", "c02-interrupted"],
  3: ["c03-toggle", "c03-new-chat", "c03-open", "c03-options", "c03-rename", "c03-delete", "c03-export", "c03-new-conversation"],
  4: ["c04-summary", "c04-topic", "c04-modes", "c04-formats", "c04-practices", "c04-deduce", "c04-practice", "c04-file", "c04-remove", "c04-start"],
  5: ["c05-option", "c05-confirm", "c05-answer", "c05-send-answer", "c05-later"],
  6: ["c06-splitter", "c06-full", "c06-more", "c06-stop", "c06-restart", "c06-close"],
};

test("the 37 tutor controls keep one home each and Enviar/Detener follow the turn (S3, S4)", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  process.env.FAKE_PI_WRITES = JSON.stringify([{ path: join(root, "rapidos", "hash.md") }]);
  process.env.FAKE_PI_HISTORY = "1";
  t.after(() => { delete process.env.FAKE_PI_WRITES; delete process.env.FAKE_PI_HISTORY; });
  const stateDir = mkdtempSync(join(tmpdir(), "studio-inventory-"));
  const chatId = "abc123abc123";
  writeFileSync(join(stateDir, "chats.json"), JSON.stringify({
    version: 1, activo: chatId,
    chats: [{ id: chatId, nombre: "Chat general", ambito: null, piSession: null, agyConversation: null, creado: 1, usado: 1, contexto: null }],
  }));
  writeFileSync(join(stateDir, "conversacion.json"), JSON.stringify({
    version: 1, chat: chatId, messages: [{ role: "user", text: "Explícame el turno" }], interrupted: { topic: "redes", at: 1 },
  }));
  const studio = await startStudio({
    root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")],
    enginePath: engine, openedFile: join(stateDir, "opened.json"),
  });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1440, height: 900 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.locator(".tutor-pill").click();
  const more = page.locator(".drawer-more > summary");
  if (!(await page.locator(".drawer-more").evaluate((n) => n.open))) await more.click();
  await page.locator("#tutor-conversaciones > summary").click();
  await page.locator(".chat-open").first().waitFor();
  await page.locator("#tutor-conversaciones > summary").click();
  await page.locator(".next-cta.interrupted").waitFor();

  // El inventario de controles pertenece a la hoja, no a la conversación: desde «un solo
  // cromo» el splitter es el borde del panel y la conversación es solo uno de sus cuerpos.
  const homes = new Map();
  const snapshot = async () => {
    const rows = await page.evaluate(() => [...document.querySelectorAll(".panel [data-control], .panel [data-controls]")].flatMap((node) => {
      const group = Number(node.dataset.group);
      const ids = node.dataset.control ? [node.dataset.control] : node.dataset.controls.trim().split(/\s+/);
      return ids.map((id) => ({ id, group }));
    }));
    const names = rows.map((row) => row.id);
    assert.equal(new Set(names).size, names.length, `a control has more than one home: ${JSON.stringify(names)}`);
    for (const row of rows) {
      if (homes.has(row.id)) assert.equal(homes.get(row.id), row.group, `${row.id} moved to another group`);
      else homes.set(row.id, row.group);
    }
  };
  await snapshot();
  const openGroup = async (id) => {
    const summary = page.locator(`#${id} > summary`);
    await summary.click();
    assert.equal(await page.locator(`#${id} > .group-body`).isVisible(), true, `${id} opens`);
    await snapshot();
    return summary;
  };
  await openGroup("tutor-conversaciones");
  assert.equal(await page.locator("#tutor-marco").evaluate((n) => n.open), false, "one rare group at a time");
  await page.locator(".drawer .chat-options > summary").first().click();
  assert.deepEqual((await page.locator(".drawer .chat-menu button").allInnerTexts()).map((s) => s.trim().toLowerCase()), ["renombrar", "borrar", "exportar"]);
  await snapshot();
  const learning = await openGroup("tutor-aprender");
  await page.locator(".drawer input[type=file]").setInputFiles({ name: "examen.png", mimeType: "image/png", buffer: Buffer.from("imagen") });
  await page.locator(".drawer .learning-source-item").getByRole("button", { name: /Quitar/ }).waitFor();
  await snapshot();
  await learning.click();
  const frame = await openGroup("tutor-marco");
  await page.locator("#tutor-marco").getByRole("button", { name: "Más acciones del panel" }).click();
  assert.equal(await page.locator(".drawer .menu.open").isVisible(), true, "Más acciones del panel opens the two frame actions");
  await snapshot();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".drawer .menu.open").count(), 0, "Escape closes the frame menu");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Más acciones del panel", "Escape returns focus to its trigger");
  await frame.click();
  assert.equal(await page.locator("#tutor-marco").evaluate((n) => n.open), false, "the summary closes its own group");

  assert.deepEqual(Object.values(TUTOR_INVENTORY).map((ids) => ids.length), [4, 4, 8, 10, 5, 6]);
  assert.equal(Object.values(TUTOR_INVENTORY).flat().length, 37);
  // The suggested-chip home only exists in a fresh conversation: reach it through group 3.
  if (!(await page.locator("#tutor-conversaciones").evaluate((n) => n.open))) await page.locator("#tutor-conversaciones > summary").click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("#tutor-conversaciones").getByRole("button", { name: "Nueva conversación" }).click();
  await page.locator(".thread .chips").waitFor();
  await snapshot();

  const primaries = () => page.evaluate(() => {
    const send = document.querySelector(".composer .send");
    const stop = document.querySelector(".composer .stop");
    return {
      sendDisabled: send.disabled, stopDisabled: stop.disabled,
      sendPrimary: send.classList.contains("is-primary"), stopPrimary: stop.classList.contains("is-primary"),
      chips: [...document.querySelectorAll(".drawer .chips .chip")].map((n) => n.disabled),
      blocked: [...document.querySelectorAll(".drawer [data-block-during-turn]")].map((n) => ({ tag: n.tagName, disabled: n.disabled, line: getComputedStyle(n).borderStyle })),
    };
  });
  const idle = await primaries();
  assert.deepEqual([idle.sendDisabled, idle.stopDisabled, idle.sendPrimary, idle.stopPrimary], [false, true, true, false], "Enviar is the idle primary");
  assert.ok(idle.chips.length === 3 && idle.chips.every((v) => v === false), "the suggested chips are live at rest");

  await page.getByLabel("Mensaje para el tutor").fill("Explícame este turno");
  await page.getByLabel("Mensaje para el tutor").press("Enter");
  await page.waitForFunction(() => document.querySelector(".composer .send")?.disabled === true, null, { timeout: 5000 });
  const busy = await primaries();
  assert.deepEqual([busy.sendDisabled, busy.stopDisabled, busy.sendPrimary, busy.stopPrimary], [true, false, false, true], "Detener is the working primary");
  assert.ok(busy.chips.every((v) => v === true), "the chips cannot start a second turn");
  assert.ok(busy.blocked.length >= 3 && busy.blocked.every((n) => n.disabled && n.line === "dashed"), `the blocked outputs look unavailable: ${JSON.stringify(busy.blocked)}`);
  const card = page.locator(".drawer .ask-card");
  await card.waitFor();
  await snapshot();
  assert.equal(await card.getByRole("button", { name: "Universitario" }).isVisible(), true);
  assert.equal(await card.getByRole("button", { name: "Ahora no" }).isVisible(), true);
  await card.getByRole("button", { name: "Universitario" }).click();
  await page.waitForFunction(() => document.querySelector(".composer .send")?.disabled === false, null, { timeout: 10000 });
  await page.locator(".thread .note-cta").waitFor();
  const back = await primaries();
  assert.deepEqual([back.sendDisabled, back.stopDisabled, back.sendPrimary, back.stopPrimary], [false, true, true, false], "Enviar is primary again when the turn closes");
  assert.equal(await page.locator(".thread .note-cta button").isEnabled(), true, "the turn output is usable under the answer");
  await snapshot();
  const expected = Object.entries(TUTOR_INVENTORY).flatMap(([group, ids]) => ids.map((id) => [id, Number(group)]));
  assert.deepEqual([...homes.entries()].sort(), expected.sort(), `one home and one group per control: ${JSON.stringify([...homes])}`);
});

test("the grouped drawer keeps the thread whole at 1440 and 390 in light and night (S2, S4)", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  process.env.FAKE_PI_HISTORY = "1";
  t.after(() => delete process.env.FAKE_PI_HISTORY);
  const stateDir = mkdtempSync(join(tmpdir(), "studio-grouped-"));
  const chatId = "abc123abc123";
  writeFileSync(join(stateDir, "chats.json"), JSON.stringify({
    version: 1, activo: chatId,
    chats: [{ id: chatId, nombre: "Chat general", ambito: null, piSession: null, agyConversation: null, creado: 1, usado: 1, contexto: null }],
  }));
  writeFileSync(join(stateDir, "conversacion.json"), JSON.stringify({ version: 1, chat: chatId, messages: [] }));
  const studio = await startStudio({
    root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")],
    enginePath: engine, openedFile: join(stateDir, "opened.json"),
  });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1440, height: 900 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.locator(".tutor-pill").click();
  await page.locator(".thread .chips").waitFor();
  // #377: the drawer carries one quiet chip, closed by default on every size.
  const rest = await page.evaluate(() => {
    const more = document.querySelector(".drawer-more");
    const cs = getComputedStyle(more);
    const row = getComputedStyle(more.querySelector("summary"));
    return { open: more.open, label: more.querySelector("summary").innerText.trim(), bg: cs.backgroundColor, borderTop: cs.borderTopWidth, rowPad: parseFloat(row.paddingTop) };
  });
  assert.equal(rest.open, false, "the rare chip is closed by default on the desktop");
  assert.equal(rest.label, "Más opciones", `the chip is labelled Más opciones: ${rest.label}`);
  assert.equal(rest.bg, "rgba(0, 0, 0, 0)", "the chip carries no gray band");
  assert.equal(rest.borderTop, "1px", "a single hairline separates the chip from the thread");
  assert.ok(rest.rowPad >= 6, `the chip row keeps its air: ${rest.rowPad}px padding`);
  const inspect = () => page.evaluate(() => {
    const box = (selector) => {
      const node = document.querySelector(selector);
      const rect = node.getBoundingClientRect();
      return { top: Math.round(rect.top), bottom: Math.round(rect.bottom), width: Math.round(rect.width), height: Math.round(rect.height) };
    };
    const thread = document.querySelector(".thread");
    const chips = box(".thread .chips");
    const more = document.querySelector(".drawer-more");
    const palette = {
      paper: getComputedStyle(document.querySelector(".drawer")).backgroundColor,
      ink: getComputedStyle(document.querySelector(".drawer-head h2")).color,
      accent: getComputedStyle(document.querySelector(".composer .send")).backgroundColor,
    };
    return {
      drawer: box(".drawer"), thread: box(".thread"), chips, rare: box(".drawer-more"), composer: box(".composer"),
      threadScroll: thread.scrollHeight - thread.clientHeight,
      chipsInside: chips.top >= box(".thread").top - 1 && chips.bottom <= box(".thread").bottom + 1,
      noOverlap: box(".drawer-more").top >= box(".thread").bottom - 1 && box(".composer").top >= box(".drawer-more").bottom - 1,
      overflow: document.documentElement.scrollWidth - innerWidth,
      moreOpen: more.open, moreLabel: more.querySelector("summary").innerText.trim(),
      theme: document.documentElement.dataset.theme || "light", palette,
    };
  });
  const theme = async (want) => {
    for (let i = 0; i < 3 && (await page.evaluate(() => document.documentElement.dataset.theme || "light")) !== want; i++) {
      await page.getByRole("button", { name: "Contexto" }).click();
      await page.getByRole("menuitem", { name: /Cambiar a modo/ }).click();
    }
  };
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(500);
    for (const mode of ["light", "dark"]) {
      await theme(mode);
      const seen = await inspect();
      const shot = await page.screenshot();
      console.log(`drawer ${width} ${mode}: drawer ${seen.drawer.width}px, thread ${seen.thread.height}px, scroll ${seen.threadScroll}px, chips ${seen.chips.top}-${seen.chips.bottom}, more «${seen.moreLabel}» ${seen.moreOpen}, overflow ${seen.overflow}, palette ${JSON.stringify(seen.palette)}, screenshot ${shot.length} bytes in memory`);
      assert.equal(seen.drawer.width, width === 390 ? 390 : 520, `the drawer keeps its column at ${width}px and owns the phone`);
      assert.equal(seen.threadScroll, 0, `the thread is cut by ${seen.threadScroll}px at ${width}px`);
      assert.equal(seen.chipsInside, true, `the suggestion chips are sliced at ${width}px`);
      assert.equal(seen.noOverlap, true, `the rare band overlaps the thread or composer at ${width}px`);
      assert.equal(seen.overflow, 0, `the drawer scrolls sideways at ${width}px`);
      assert.deepEqual(seen.palette, mode === "light"
        ? { paper: "rgb(255, 255, 255)", ink: "rgb(15, 46, 61)", accent: "rgb(0, 66, 118)" }
        : { paper: "rgb(13, 25, 31)", ink: "rgb(228, 237, 241)", accent: "rgb(143, 194, 227)" });
      assert.ok(shot.length > 1000, "the browser drew the drawer");
    }
  }
  const compact = await inspect();
  assert.equal(compact.moreOpen, false, "on a phone the three rare groups collapse behind one menu");
  assert.match(compact.moreLabel, /Más/, "the one menu is labelled Más");
  await page.locator(".drawer-more > summary").click();
  const headings = await page.locator(".drawer-more .drawer-group > summary").allInnerTexts();
  assert.deepEqual(headings.map((s) => s.replace(/\s+/g, " ").trim()), [
    "3 Conversaciones", "4 Aprender algo nuevo", "6 Marco del panel",
  ], `the Más menu keeps three headings and no fake counts: ${JSON.stringify(headings)}`);
  const group = page.locator("#tutor-aprender > summary");
  await group.click();
  assert.equal(await page.locator("#tutor-aprender > .group-body").isVisible(), true);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#tutor-aprender").evaluate((n) => n.open), false);
  assert.equal(await page.evaluate(() => document.activeElement?.parentElement?.id), "tutor-aprender", "Escape returns focus from the disclosure");
});

test("the approved board keeps its thread and suggestion chips uncut (S2)", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const url = pathToFileURL(join(import.meta.dirname, "..", "design", "tutor-panel", "01-reagrupado.html")).href;
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1440, height: 900 } }));
  t.after(() => page.context().browser().close());
  await page.goto(url);
  const inspect = () => page.evaluate(() => {
    const box = (selector) => {
      const rect = document.querySelector(selector).getBoundingClientRect();
      return { top: Math.round(rect.top), bottom: Math.round(rect.bottom), height: Math.round(rect.height) };
    };
    const thread = document.querySelector(".thread");
    return {
      thread: box(".thread"), chips: box(".chips"), rare: box(".rare"), composer: box(".composer"),
      scroll: thread.scrollHeight - thread.clientHeight,
      groups: [...document.querySelectorAll(".rare .group > summary")].map((n) => n.innerText.replace(/\s+/g, " ").trim()),
      map: document.querySelectorAll(".group-map li").length,
      paper: getComputedStyle(document.querySelector(".drawer")).backgroundColor,
      accent: getComputedStyle(document.querySelector("#send-btn")).backgroundColor,
    };
  });
  for (const theme of ["light", "night"]) {
    if (theme === "night") await page.locator("#theme-toggle").click();
    const seen = await inspect();
    const shot = await page.screenshot();
    console.log(`board ${theme}: thread ${seen.thread.height}px, scroll ${seen.scroll}px, chips ${seen.chips.top}-${seen.chips.bottom}, rare ${seen.rare.top}-${seen.rare.bottom}, palette ${seen.paper}/${seen.accent}, screenshot ${shot.length} bytes in memory`);
    assert.equal(seen.scroll, 0, `the board's thread is clipped by ${seen.scroll}px in ${theme}`);
    assert.ok(seen.chips.top >= seen.thread.top - 1 && seen.chips.bottom <= seen.thread.bottom + 1, `the board's chips are sliced in ${theme}: ${JSON.stringify(seen)}`);
    assert.ok(seen.rare.top >= seen.thread.bottom - 1 && seen.composer.top >= seen.rare.bottom - 1, `the board's bands overlap in ${theme}`);
    assert.deepEqual(seen.groups, ["3 Conversaciones 8", "4 Aprender algo nuevo 10", "6 Marco del panel 6"]);
    assert.deepEqual(await page.locator(".thread .group-inline > summary").allInnerTexts().then((s) => s.map((x) => x.replace(/\s+/g, " ").trim())), [
      "2 Después de la respuesta 4", "5 Cuando el tutor pregunta 5",
    ]);
    assert.equal(seen.map, 6);
    assert.deepEqual(seen.paper, theme === "light" ? "rgb(255, 255, 255)" : "rgb(13, 25, 31)");
    assert.deepEqual(seen.accent, theme === "light" ? "rgb(0, 66, 118)" : "rgb(143, 194, 227)");
    assert.ok(shot.length > 1000);
  }
});

test("the approved board stays uncut under every font metric (S2, CI run 44339499427)", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const url = pathToFileURL(join(import.meta.dirname, "..", "design", "tutor-panel", "01-reagrupado.html")).href;
  const running = await (browser.chromium ?? browser.default).launch();
  const page = await running.newPage({ viewport: { width: 1440, height: 900 } });
  t.after(() => running.close());
  // CI resolves the system stacks to other metrics and clipped the thread by 45px.
  // The board has to survive each stack and a larger root without any slice.
  const metrics = [
    ["default", ""],
    ["root 18px", ":root { font-size: 18px !important; }"],
    ["root 20px", ":root { font-size: 20px !important; }"],
    ["Georgia serif", ":root { --serif: Georgia, serif !important; }"],
    ["monospace serif", ":root { --serif: monospace !important; --mono: monospace !important; }"],
    ["monospace fallback", ":root { --serif: monospace !important; --sans: monospace !important; --mono: monospace !important; }"],
  ];
  const inspect = () => page.evaluate(() => {
    const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
    const thread = document.querySelector(".thread");
    const scroller = document.querySelector(".thread-scroll");
    const t = rect(".thread"), c = rect(".chips"), rare = rect(".rare"), composer = rect(".composer");
    return {
      clip: thread.scrollHeight - thread.clientHeight,
      chipsClip: Math.max(0, Math.round(t.top - c.top), Math.round(c.bottom - t.bottom)),
      scroll: scroller.scrollHeight - scroller.clientHeight,
      bands: rare.top >= t.bottom - 1 && composer.top >= rare.bottom - 1,
      band: Math.round(rare.height),
    };
  });
  for (const theme of ["light", "night"]) {
    for (const [name, css] of metrics) {
      await page.goto(url);
      if (css) await page.addStyleTag({ content: css });
      if (theme === "night") await page.locator("#theme-toggle").click();
      const seen = await inspect();
      console.log(`board metrics ${theme} ${name}: thread clip ${seen.clip}px, chips clip ${seen.chipsClip}px, deliberate scroll ${seen.scroll}px, band ${seen.band}px`);
      assert.equal(seen.clip, 0, `the board's thread is clipped by ${seen.clip}px in ${theme} / ${name}`);
      assert.equal(seen.chipsClip, 0, `the board's chips are clipped by ${seen.chipsClip}px in ${theme} / ${name}`);
      assert.equal(seen.bands, true, `the board's bands overlap in ${theme} / ${name}`);
      assert.equal(await page.locator(".thread-scroll").evaluate((n) => getComputedStyle(n).overflowY), "auto", "the conversation scrolls deliberately when it needs to");
    }
  }
});

// ---- independent verification pass: four defects, each with a real-browser reproduction ----
test("turn outputs are unavailable while another turn runs", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page } = await tutorTurn(t, (root) => [{ path: join(root, "redes", "explicaciones", "Parte 1 - Capas.md"), content: "# Parte 1\n" }]);
  const step = page.locator(".thread .next-cta button");
  const note = page.locator(".thread .note-cta button");
  await step.waitFor({ timeout: 10000 });
  await note.waitFor({ timeout: 10000 });
  assert.equal(await step.count(), 1, "one next step under the answer");
  assert.equal(await note.count(), 1, "one way to the note under the answer");
  await page.getByLabel("Mensaje para el tutor").fill("Otra pregunta");
  await page.getByLabel("Mensaje para el tutor").press("Enter");
  await page.waitForFunction(() => document.querySelector(".composer .send")?.disabled === true, null, { timeout: 5000 });
  const seen = await page.locator(".thread .next-cta button, .thread .note-cta button").evaluateAll((nodes) => nodes.map((n) => ({
    text: n.textContent.trim(), disabled: n.disabled, aria: n.getAttribute("aria-disabled"),
    background: getComputedStyle(n).backgroundColor, border: getComputedStyle(n).borderStyle,
  })));
  console.log(`busy turn outputs: ${JSON.stringify(seen)}`);
  assert.equal(seen.length, 2);
  for (const output of seen) {
    assert.equal(output.disabled, true, `${output.text} is disabled while a turn runs`);
    assert.equal(output.aria, "true", `${output.text} announces its unavailable state`);
    assert.notEqual(output.background, "rgba(0, 0, 0, 0)", `${output.text} does not look runnable`);
    assert.equal(output.border, "dashed", `${output.text} looks unavailable`);
  }
  const hash = await page.evaluate(() => location.hash);
  await page.evaluate(() => document.querySelector(".thread .note-cta button")?.click());
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => location.hash), hash, "a disabled output cannot navigate");
  assert.equal(await page.evaluate(() => document.body.classList.contains("drawer-open")), true, "an unavailable output does not close the drawer");
});

test("Escape closes the innermost chat-options disclosure and then its parent", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page } = await openedTutor(t, 1440, 900);
  // #377: the rare groups live behind the closed chip, so open it first.
  await page.locator(".drawer-more > summary").click();
  await page.locator("#tutor-conversaciones > summary").click();
  const options = page.locator(".drawer .chat-options").first();
  await options.locator("> summary").focus();
  await page.keyboard.press("Enter");
  assert.equal(await options.evaluate((n) => n.open), true, "chat options open from the keyboard");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Renombrar", "focus reaches the first menu action");
  await page.keyboard.press("Escape");
  assert.equal(await options.evaluate((n) => n.open), false, "Escape closes the innermost disclosure");
  assert.equal(await page.locator("#tutor-conversaciones").evaluate((n) => n.open), true, "its parent stays open");
  assert.match(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? ""), /^Opciones de /, "focus returns to that disclosure's own summary");
  assert.equal(await page.evaluate(() => document.body.classList.contains("drawer-open")), true, "closing a nested disclosure does not close the drawer");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#tutor-conversaciones").evaluate((n) => n.open), false, "a second Escape closes the parent");
  assert.equal(await page.evaluate(() => document.activeElement?.parentElement?.id), "tutor-conversaciones", "and returns focus to its summary");
});

test("the drawer fills the 390px viewport and keeps its head reachable", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const context = await (browser.chromium ?? browser.default).launch().then((b) => b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }));
  t.after(() => context.browser().close());
  await context.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  const page = await context.newPage();
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.locator(".tutor-pill").click();
  await page.waitForTimeout(500);
  const seen = await page.evaluate(() => {
    const r = document.querySelector(".drawer").getBoundingClientRect();
    const head = document.querySelector(".drawer-head");
    return {
      box: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
      padTop: getComputedStyle(head).paddingTop,
      topbar: parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--topbar")),
      buttons: [...head.querySelectorAll("button")].filter((b) => b.getBoundingClientRect().width > 0).map((b) => {
        const q = b.getBoundingClientRect();
        return { label: b.getAttribute("aria-label") || b.textContent.trim(), top: Math.round(q.top), bottom: Math.round(q.bottom), left: Math.round(q.left), right: Math.round(q.right) };
      }),
      coarse: matchMedia("(pointer: coarse)").matches,
    };
  });
  console.log(`phone drawer: box ${JSON.stringify(seen.box)}, head padding-top ${seen.padTop}, controls ${JSON.stringify(seen.buttons)}, coarse ${seen.coarse}`);
  assert.equal(seen.coarse, true, "the pointer is coarse");
  assert.equal(await page.locator(".topbar").evaluate((n) => Math.round(n.getBoundingClientRect().bottom)), seen.topbar, "the bar still marks the safe area under the full-height drawer");
  assert.deepEqual(seen.box, [0, 0, 390, 844], "the drawer owns the whole phone screen");
  assert.ok(parseFloat(seen.padTop) >= seen.topbar, `the head clears the safe area: ${seen.padTop}`);
  assert.ok(seen.buttons.length > 0, "the head keeps a reachable control");
  for (const b of seen.buttons) assert.ok(b.top >= seen.topbar && b.bottom <= 844 && b.left >= 0 && b.right <= 390, `head control off screen or behind the safe area: ${JSON.stringify(b)}`);
  await page.locator(".drawer-head").getByRole("button", { name: "Cerrar el tutor" }).click();
  assert.equal(await page.evaluate(() => document.body.classList.contains("drawer-open")), false, "the head control still closes the drawer");
});

test("an answered turn's outputs appear once after an abort", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine, log } = makeRoot();
  process.env.FAKE_PI_LOG = log;
  process.env.FAKE_PI_WRITES = JSON.stringify([{ path: join(root, "redes", "explicaciones", "Parte 1 - Capas.md"), content: "# Parte 1\n" }]);
  t.after(() => delete process.env.FAKE_PI_WRITES);
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1440, height: 900 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.locator(".tutor-pill").click();
  const ask = async (text) => {
    await page.getByLabel("Mensaje para el tutor").fill(text);
    await page.getByLabel("Mensaje para el tutor").press("Enter");
    await page.locator(".drawer .ask-card").waitFor();
  };
  const idle = () => page.waitForFunction(() => /Listo/.test(document.querySelector(".drawer-head h2")?.textContent ?? ""), null, { timeout: 10000 });
  await ask("Explícame las capas");
  await page.locator(".drawer .ask-card").getByRole("button", { name: "Universitario" }).click();
  await idle();
  await page.waitForTimeout(200);
  await ask("Otra pregunta sobre lo mismo");
  await page.locator(".composer .stop").click();
  await page.waitForTimeout(300);
  if (await page.locator(".drawer .ask-card").count()) await page.locator(".drawer .ask-card").getByRole("button", { name: "Universitario" }).click();
  await idle();
  await page.waitForTimeout(300);
  const counts = await page.evaluate(() => ({
    next: [...document.querySelectorAll(".thread .next-cta button")].map((b) => b.textContent.trim()),
    note: [...document.querySelectorAll(".thread .note-cta button")].map((b) => b.textContent.trim()),
  }));
  console.log(`outputs after a completed turn + an aborted one: ${JSON.stringify(counts)}`);
  assert.equal(counts.next.filter((text) => /Responder el diagnóstico/i.test(text)).length, 1, `one next step, not ${counts.next.length}`);
  assert.equal(counts.note.filter((text) => /Ir a la nota/i.test(text)).length, 1, `one note link, not ${counts.note.length}`);
  assert.equal(counts.next.length, 1, `the next step is not duplicated: ${JSON.stringify(counts)}`);
  assert.equal(counts.note.length, 1, `the note link is not duplicated: ${JSON.stringify(counts)}`);
});

// The browser renders the real studio and its real CSS; only the SSE transport is
// replaced, so a test can name the exact state and tool result the server reported.
const installTaskFrames = (page) => page.addInitScript(() => {
  const streams = [];
  window.__taskFrames = {
    send(name, data, task) {
      const stream = task === undefined
        ? streams.find((s) => /\/events$/.test(s.url))
        : streams.find((s) => s.url.includes(`task=${encodeURIComponent(task)}`));
      if (!stream) throw new Error(`no stream for ${task ?? "events"}: ${streams.map((s) => s.url).join(", ")}`);
      for (const listener of stream.listeners.get(name) ?? []) listener({ data: JSON.stringify(data) });
    },
  };
  window.EventSource = class {
    constructor(url) {
      this.url = String(url);
      this.listeners = new Map();
      this.onerror = null;
      streams.push(this);
    }
    addEventListener(name, fn) {
      if (!this.listeners.has(name)) this.listeners.set(name, []);
      this.listeners.get(name).push(fn);
    }
    close() {
      const at = streams.indexOf(this);
      if (at >= 0) streams.splice(at, 1);
    }
  };
});
const taskView = (topic, state, extra = {}) => ({ topic, ...(state === undefined ? {} : { state }), activity: "", queued: 0, ...extra });
const showTasks = (page, views) => page.evaluate((tareas) => window.__taskFrames.send("tareas", { tareas }), views);

test("a finished task does not keep a Detener that no longer does anything", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { studio, page } = await studioPage(t);
  await installTaskFrames(page);
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.locator(".tasks-pill").click();
  await showTasks(page, [taskView("redes", "working")]);
  const card = page.locator('.task-card[data-task="redes"]');
  await card.waitFor();
  assert.equal(await card.getByRole("button", { name: /Detener/i }).count(), 1, "a running task can still be stopped");
  await showTasks(page, [taskView("redes", "done")]);
  await page.waitForFunction(() => document.querySelector('.task-card[data-task="redes"]')?.dataset.state === "done");
  assert.equal(await card.getByRole("button", { name: /Detener/i }).count(), 0, "nothing to stop once the task is done");
  assert.match(await card.locator(".task-state").innerText(), /Terminada/, "the state still says what it is");
});

test("a dismissed task stays hidden after a reload that still reports the same finished task", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { studio, page } = await studioPage(t);
  await installTaskFrames(page);
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.locator(".tasks-pill").click();
  const finished = taskView("redes", "done", { activity: "Escribió la Parte 1" });
  await showTasks(page, [finished]);
  const card = page.locator('.task-card[data-task="redes"]');
  await card.waitFor();
  await card.getByRole("button", { name: /Quitar/i }).click();
  assert.equal(await card.count(), 0, "the card leaves the list");
  await page.reload({ waitUntil: "networkidle" });
  await page.locator(".tasks-pill").click();
  // The server still has that same finished task: a fresh page gets the same summary.
  await showTasks(page, [finished]);
  assert.equal(await card.count(), 0, "a reload does not bring the dismissed instance back");
});

test("a new task for a dismissed topic appears as soon as it reports a live state", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { studio, page } = await studioPage(t);
  await installTaskFrames(page);
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.locator(".tasks-pill").click();
  await showTasks(page, [taskView("redes", "done", { activity: "Escribió la Parte 1" })]);
  const card = page.locator('.task-card[data-task="redes"]');
  await card.waitFor();
  await card.getByRole("button", { name: /Quitar/i }).click();
  assert.equal(await card.count(), 0, "the finished instance is hidden");
  await showTasks(page, [taskView("redes", "asking", { activity: "Preguntándote: ¿cómo seguimos?" })]);
  assert.equal(await card.count(), 1, "a later task for the same topic is visible");
  assert.equal(await card.getAttribute("data-state"), "asking");
  assert.equal(await card.getByRole("button", { name: /Detener/i }).count(), 1, "the live task can be stopped");
  assert.equal(await card.getByRole("button", { name: /Quitar/i }).count(), 0, "Quitar stays hidden while the task can be stopped");
});

test("a finished task leads to the note its own tool wrote", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { studio, page } = await studioPage(t);
  await installTaskFrames(page);
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.locator(".tasks-pill").click();
  await showTasks(page, [taskView("redes", "working")]);
  const card = page.locator('.task-card[data-task="redes"]');
  await card.waitFor();
  await page.evaluate(() => {
    window.__taskFrames.send("tool", { task: "redes", phase: "end", id: "w1", label: "Escribir explicación", ok: true, note: { topic: "redes", index: 1 }, topic: "redes" }, "redes");
    window.__taskFrames.send("estado", { task: "redes", estado: "done", activity: "" }, "redes");
  });
  const way = card.getByRole("button", { name: /Ir a la nota|Ir a Parte 1/i });
  await way.waitFor();
  await way.click();
  await page.waitForFunction(() => location.hash === "#/leer/redes/p1", null, { timeout: 5000 });
  assert.equal(await page.evaluate(() => document.body.classList.contains("tasks-open")), false, "the panel gets out of the way of the result");
});

test("Tareas and Tutor never stack on the same edge, and focus leaves the panel that closes", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { studio, page } = await studioPage(t);
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.locator(".tutor-pill").click();
  await page.getByLabel("Mensaje para el tutor").focus();
  await page.locator(".tasks-pill").click();
  assert.equal(await page.locator(".tutor-pill").getAttribute("aria-expanded"), "false", "the tutor pill tells the truth");
  assert.equal(await page.locator(".tasks-pill").getAttribute("aria-expanded"), "true", "the tasks pill tells the truth");
  assert.equal(await page.evaluate(() => document.body.classList.contains("drawer-open")), false, "the drawer is closed");
  assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest(".drawer"))), false, "focus is not left in the hidden drawer");
  assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest(".tasks-panel"))), true, "focus lands in the panel that opened");
  await page.locator(".tasks-panel .icon-btn").focus();
  await page.locator(".tutor-pill").click();
  assert.equal(await page.locator(".tasks-pill").getAttribute("aria-expanded"), "false", "the tasks pill tells the truth on the way back");
  assert.equal(await page.locator(".tutor-pill").getAttribute("aria-expanded"), "true", "the tutor pill tells the truth on the way back");
  assert.equal(await page.evaluate(() => document.body.classList.contains("tasks-open")), false, "the tasks panel is closed");
  assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest(".tasks-panel"))), false, "focus is not left in the hidden tasks panel");
  assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest(".drawer"))), true, "focus lands back in the drawer");
});

test("a task whose state was never reported is not shown as finished", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { studio, page } = await studioPage(t);
  await installTaskFrames(page);
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.locator(".tasks-pill").click();
  await showTasks(page, [taskView("redes", undefined)]);
  const card = page.locator('.task-card[data-task="redes"]');
  await card.waitFor();
  assert.doesNotMatch(await card.locator(".task-state").innerText(), /Terminada|done/i, "a missing state is not done");
  assert.match(await card.locator(".task-state").innerText(), /desconocid/i, "the learner sees an honest unknown");
  assert.equal(await card.getByRole("button", { name: /Detener/i }).count(), 0, "no stop without a reported state");
  await showTasks(page, [taskView("redes", "en-curso")]);
  assert.match(await card.locator(".task-state").innerText(), /desconocid/i, "an unreported state value is unknown too");
});

test("the task card's controls follow every state the server can report", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { studio, page } = await studioPage(t);
  await installTaskFrames(page);
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.locator(".tasks-pill").click();
  const card = page.locator('.task-card[data-task="redes"]');
  for (const state of ["working", "waiting", "asking", "done", "failed"]) {
    await showTasks(page, [taskView("redes", state)]);
    if (await card.count() === 0) await card.waitFor();
    const stoppable = ["working", "waiting", "asking"].includes(state);
    assert.equal(await card.getAttribute("data-state"), state);
    assert.equal(await card.getByRole("button", { name: /Detener/i }).count(), stoppable ? 1 : 0, `${state}: stop`);
    assert.equal(await card.getByRole("button", { name: /Quitar/i }).count(), stoppable ? 0 : 1, `${state}: dismiss`);
  }
  await showTasks(page, [taskView("redes", "done")]);
  assert.equal(await card.getByRole("button", { name: /Ir al tema/i }).count(), 1, "done leads to the topic the task really worked on when it wrote no note");
  await showTasks(page, [taskView("redes", "otro")]);
  assert.equal(await card.getAttribute("data-state"), "unknown");
  assert.equal(await card.getByRole("button", { name: /Detener/i }).count(), 0, "unknown: stop");
  assert.equal(await card.getByRole("button", { name: /Quitar/i }).count(), 1, "unknown: dismiss");
  assert.equal(await card.locator(".task-way .btn").count(), 0, "unknown: no invented destination");
});

// The panel's shape is a rule of its own: a task is a row filed by its state, the group says how
// many rows it holds, and only the task working and the one waiting for a decision open.
test("a task is a row filed by its state, and only two contexts open", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { studio, page } = await studioPage(t);
  await installTaskFrames(page);
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.locator(".tasks-pill").click();
  await showTasks(page, [
    taskView("redes", "working", { activity: "Escribiendo la Parte 2" }),
    taskView("otra", "asking"),
    taskView("tercera", "waiting"),
    taskView("cuarta", "failed"),
  ]);
  const group = (id) => page.locator(`.tasks-group[data-group="${id}"]`);
  const row = (topic) => page.locator(`.task-card[data-task="${topic}"]`);
  await row("redes").waitFor();
  assert.equal(await group("working").locator('[data-task="redes"]').count(), 1, "the running task is under «Trabajando ahora»");
  assert.equal(await group("decision").locator('[data-task="otra"], [data-task="cuarta"]').count(), 2, "asking and failed both need the learner");
  assert.equal(await group("queue").locator('[data-task="tercera"]').count(), 1, "a queued task waits in «En cola»");
  assert.equal(await group("done").isHidden(), true, "a group with no rows is not drawn");
  assert.equal(await group("decision").locator(".tasks-group-title").innerText(), "Necesita tu decisión");
  assert.equal(await group("decision").locator(".tasks-group-n").innerText(), "2", "the group says how many it holds");
  assert.equal(await row("redes").locator(".task-detail").evaluate((node) => node.hidden), false, "the running task opens with what it is doing");
  assert.match(await row("redes").locator(".task-activity").innerText(), /Escribiendo la Parte 2/);
  assert.equal(await row("otra").locator(".task-detail").evaluate((node) => node.hidden), false, "the task awaiting a decision opens too");
  assert.equal(await row("cuarta").locator(".task-detail").evaluate((node) => node.hidden), false, "a failed task is a decision, so it opens");
  assert.equal(await row("tercera").locator(".task-detail").evaluate((node) => node.hidden), true, "a queued task stays one row and its state");
  assert.equal(await row("tercera").locator(".task-title").evaluate((node) => getComputedStyle(node).whiteSpace), "nowrap", "the title never wraps to a second line");
  await showTasks(page, [taskView("tercera", "done")]);
  assert.equal(await group("queue").isHidden(), true, "an empty group leaves the panel");
  assert.equal(await group("done").locator('[data-task="tercera"]').count(), 1, "the row moves to the group of its new state");
});

// «Quitar» is not a deletion the learner cannot take back: the panel hands the task over.
test("dismissing a finished task leaves a line that brings it back", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { studio, page } = await studioPage(t);
  await installTaskFrames(page);
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  await page.locator(".tasks-pill").click();
  await showTasks(page, [taskView("redes", "done", { activity: "Escribió la Parte 1" })]);
  const card = page.locator('.task-card[data-task="redes"]');
  await card.waitFor();
  await card.getByRole("button", { name: /Quitar/i }).click();
  assert.equal(await card.count(), 0, "the row leaves the list");
  const live = page.locator(".tasks-live");
  assert.match(await live.innerText(), /Se quitó la tarea de Redes de la lista/);
  await live.getByRole("button", { name: /Deshacer/i }).click();
  assert.equal(await card.count(), 1, "undo brings the same task back");
  assert.match(await card.locator(".task-state").innerText(), /Terminada/, "it comes back with the state it had");
  assert.equal(await live.innerText(), "", "the line and its undo are gone once they were used");
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("estudio.tareas.descartadas") ?? "{}").redes), undefined, "undoing forgets the dismissal the browser was keeping");
});

// S1/S3/S7: a verdict is a third action beside «Sugerir» and «Regenerar», and a thumb carries
// only the reasons of its own sign. The phone reaches the part's actions through the one
// overflow, so 44px is measured there.
const verdictStudio = async () => {
  const { root, engine } = makeRoot();
  writeMiniQuiz(root);
  writeFileSync(join(root, "redes", "explicaciones", "Parte 1 - Capas.html"), "<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\"><title>Capas</title></head><body><main><h1>Capas</h1></main></body></html>");
  writeFileSync(join(root, "redes", "explicaciones", "Parte 1 - Capas.md"), "# Capas\n");
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  return { root, studio };
};

test("the thumbs are touch targets and offer only the reasons of their sign (S1, S3, S7)", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { studio } = await verdictStudio();
  const page = await coarsePage(t, browser, studio.url, "#/leer/redes/p1", async (p) => { await p.getByRole("button", { name: "Más acciones" }).click(); });
  const seen = await page.evaluate(() => [...document.querySelectorAll(".reader-menu .verdict")].map((el) => {
    const rect = el.getBoundingClientRect();
    return { name: el.getAttribute("aria-label"), text: el.textContent.trim(), h: Math.round(rect.height), pressed: el.getAttribute("aria-pressed") };
  }));
  console.log(`coarse thumbs: ${JSON.stringify(seen)}`);
  assert.equal(seen.length, 2, "the reader offers the two thumbs");
  for (const thumb of seen) {
    assert.match(thumb.text, /^Me sirvió esta parte$|^No me sirvió esta parte$/, `neutral tuteo: ${thumb.text}`);
    assert.equal(thumb.name, thumb.text, "the label says what the thumb does");
    assert.ok(thumb.h >= 44, `${thumb.name} is ${thumb.h}px tall`);
    assert.equal(thumb.pressed, "false", "a part nobody judged shows no verdict");
  }
  const dialog = page.getByRole("dialog");
  await page.getByRole("menuitem", { name: "No me sirvió esta parte", exact: true }).click();
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /¿Qué te restó de esta parte\?/);
  assert.equal(await dialog.locator("textarea").getAttribute("aria-label"), "¿Qué te restó?");
  const down = await dialog.locator(".chip").allInnerTexts();
  assert.ok(down.includes("Faltan ejemplos"), `the down thumb offers its own reasons: ${down.join(" | ")}`);
  assert.equal(down.includes("El ejemplo fue claro"), false, "praise does not fit a thumb down");
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  await page.getByRole("button", { name: "Más acciones" }).click();
  await page.getByRole("menuitem", { name: "Me sirvió esta parte", exact: true }).click();
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /¿Qué te sirvió de esta parte\?/);
  assert.equal(await dialog.locator("textarea").getAttribute("aria-label"), "¿Qué te sirvió?");
  const up = await dialog.locator(".chip").allInnerTexts();
  assert.ok(up.includes("El ejemplo fue claro"), `the up thumb offers its own reasons: ${up.join(" | ")}`);
  assert.equal(up.includes("Faltan ejemplos"), false, "a complaint does not fit a thumb up");
});

test("a verdict posts its four fields and comes back pressed when the part is reopened (S1, S3, S6)", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { studio } = await verdictStudio();
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1280, height: 900 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  // A verdict the learner already gave, written through the API as another device would.
  await page.goto(`${studio.url}#/`, { waitUntil: "networkidle" });
  const earlier = { tema: "redes", parte: "p1", valor: "gusta", motivos: ["ejemplo-claro"], texto: "el dibujo de la pila" };
  const status = await page.evaluate(async (body) => (await fetch("api/valoraciones", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).status, earlier);
  assert.equal(status, 200);
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Más acciones" }).click();
  const up = page.getByRole("menuitem", { name: "Me sirvió esta parte", exact: true });
  const down = page.getByRole("menuitem", { name: "No me sirvió esta parte", exact: true });
  // A reopened part shows the verdict it already has instead of asking again.
  await page.waitForFunction(() => document.querySelector(".reader-menu .verdict-gusta")?.getAttribute("aria-pressed") === "true");
  assert.equal(await up.getAttribute("aria-pressed"), "true", "the thumb the learner chose stays pressed");
  assert.equal(await down.getAttribute("aria-pressed"), "false");
  await up.click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  // The dialog starts from what was said: the reasons and the learner's own words.
  assert.deepEqual(await dialog.locator('.chip[aria-pressed="true"]').allInnerTexts(), ["El ejemplo fue claro"]);
  assert.equal(await dialog.locator("#valoracion-texto").inputValue(), "el dibujo de la pila");
  // Nothing is saved without the tap: the record keeps what it had while the box changes.
  await dialog.getByRole("button", { name: "El ejemplo fue claro" }).click();
  await dialog.getByRole("button", { name: "El ritmo fue bueno" }).click();
  const before = await page.evaluate(async () => (await fetch("api/valoraciones?tema=redes&parte=p1")).json());
  assert.deepEqual(before.entradas.map((entrada) => entrada.motivos), [["ejemplo-claro"]], "opening and ticking a chip saves nothing");
  // The save posts exactly what the API validates, and nothing else.
  const posted = page.waitForRequest((request) => request.url().includes("api/valoraciones") && request.method() === "POST");
  await dialog.getByRole("button", { name: "Guardar" }).click();
  const body = (await posted).postDataJSON();
  assert.deepEqual(body, { tema: "redes", parte: "p1", valor: "gusta", motivos: ["buen-ritmo"], texto: "el dibujo de la pila" });
  await page.getByText("Anotado: esta parte te sirvió").waitFor();
  // One verdict per part: the new one replaced the old one instead of stacking beside it.
  const kept = await page.evaluate(async () => (await fetch("api/valoraciones?tema=redes&parte=p1")).json());
  assert.equal(kept.entradas.length, 1);
  assert.deepEqual(kept.entradas[0].motivos, ["buen-ritmo"]);
  await page.getByRole("button", { name: "Más acciones" }).click();
  assert.equal(await up.getAttribute("aria-pressed"), "true", "the thumb is repainted after the save");
  // And it is still pressed when the part is loaded again from scratch.
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Más acciones" }).click();
  await page.waitForFunction(() => document.querySelector(".reader-menu .verdict-gusta")?.getAttribute("aria-pressed") === "true");
});

test("the feedback page lists the verdicts beside the suggestions (S1, S2)", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot();
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 390, height: 800 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/preferencias`, { waitUntil: "networkidle" });
  const bodies = [
    ["api/sugerencias", { tema: "redes", parte: "p1", motivos: ["faltan-visuales"], texto: "" }],
    ["api/valoraciones", { tema: "redes", parte: "p1", valor: "gusta", motivos: ["ejemplo-claro", "visual-util"], texto: "la pila dibujada" }],
    ["api/valoraciones", { tema: "redes", parte: "p2", valor: "no-gusta", motivos: ["demasiado-texto"], texto: "" }],
  ];
  for (const [path, body] of bodies) {
    const status = await page.evaluate(async ([url, payload]) => (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) })).status, [path, body]);
    assert.equal(status, 200);
  }
  await page.getByRole("link", { name: "Ver tu feedback" }).click();
  await page.getByRole("heading", { name: "Tu feedback" }).waitFor();
  // The suggestions keep their own block: a verdict is not a suggestion and does not replace it.
  await page.getByText("1 sugerencia").first().waitFor();
  await page.locator(".feedback-part").getByText("Faltan visuales · 1").waitFor();
  const verdicts = page.locator(".feedback-verdicts");
  await verdicts.getByRole("heading", { name: "Lo que dijiste de cada parte" }).waitFor();
  await verdicts.getByText("2 veredictos").waitFor();
  const up = page.locator('.feedback-verdict[data-valor="gusta"]');
  assert.match(await up.innerText(), /redes · p1/);
  assert.match(await up.innerText(), /Me sirvió esta parte/);
  assert.deepEqual(await up.locator(".feedback-motivos .chip").allInnerTexts(), ["El ejemplo fue claro", "El dibujo ayudó"]);
  assert.match(await up.locator("blockquote").innerText(), /la pila dibujada/);
  const down = page.locator('.feedback-verdict[data-valor="no-gusta"]');
  assert.match(await down.innerText(), /redes · p2/);
  assert.match(await down.innerText(), /No me sirvió esta parte/);
  assert.deepEqual(await down.locator(".feedback-motivos .chip").allInnerTexts(), ["Demasiado texto"]);
  assert.equal(await down.locator("blockquote").count(), 0, "no words, no empty quote");
});

const OPEN_PENDING = {
  type: "learning:submitted", kind: "mini-quiz", topic: "redes", part: "p1", open: true,
  results: [{ id: "q1", enunciado: "Explica la encapsulación" }, { id: "q2", enunciado: "Corrige el código" }, { id: "q3", enunciado: "Predice el resultado" }, { id: "q4", enunciado: "Transfiere la idea" }],
  openFeedback: [
    { id: "q1", verdict: "pending", evidence: "", criteria: [], next: "El tutor está revisando tu respuesta." },
    { id: "q2", verdict: "pending", evidence: "", criteria: [], next: "El tutor está revisando tu respuesta." },
    { id: "q3", verdict: "pending", evidence: "", criteria: [], next: "El tutor está revisando tu respuesta." },
    { id: "q4", verdict: "pending", evidence: "", criteria: [], next: "El tutor está revisando tu respuesta." },
  ],
};
const OPEN_GRADED = {
  ...OPEN_PENDING,
  openFeedback: [
    { id: "q1", verdict: "partial", evidence: "La encapsulación oculta los datos", criteria: [{ id: "c1", met: true, evidence: "oculta los datos" }, { id: "c2", met: false, evidence: "La encapsulación" }], concepts: { "1.1": "dudoso" }, next: "Añade cómo se accede desde fuera." },
    { id: "q2", verdict: "incorrect", evidence: "Mi bucle empieza en cero", criteria: [{ id: "c1", met: false, evidence: "empieza en cero" }], explanation: { verdict: "incorrect", evidence: "Mi bucle empieza en cero" }, executable: { aprobados: 1, total: 2, saved: "codigo/q2/entregas/001.json" }, next: "Revisa la condición de parada y tu explicación." },
    { id: "q3", verdict: "no-evidence", evidence: "No sé todavía", criteria: [{ id: "c1", met: false, evidence: "No sé todavía" }], next: "Empieza por una primera hipótesis." },
    { id: "q4", verdict: "correct", evidence: "La idea se transfiere al caso nuevo", criteria: [{ id: "c1", met: true, evidence: "caso nuevo" }], next: "Retoma esta idea en un caso nuevo." },
  ],
};

test("T2 open results wait for the verdict, then show its state, evidence and next step without a fake score", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { studio, page } = await studioPage(t, (root) => writeFileSync(join(root, "redes", ".learning", "state.json"), "{}\n"));
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelector("iframe.sheet")?.getAttribute("src"), null, { timeout: 5000 });
  const frame = await (await page.locator("iframe.sheet").elementHandle()).contentFrame();
  await frame.evaluate((message) => parent.postMessage(message, "*"), OPEN_PENDING);
  await page.waitForFunction(() => location.hash === "#/resultados/redes/p1");
  const results = page.locator(".results");
  await results.getByText("Pendiente del veredicto").first().waitFor();
  assert.equal(await results.getByText(/Puntaje/).count(), 0, "no immediate score before the verdict");
  await page.evaluate(() => { location.hash = "#/leer/redes/p1"; });
  await page.waitForFunction(() => document.querySelector("iframe.sheet")?.getAttribute("src"), null, { timeout: 5000 });
  const again = await (await page.locator("iframe.sheet").elementHandle()).contentFrame();
  await again.evaluate((message) => parent.postMessage(message, "*"), OPEN_GRADED);
  await page.locator(".results").getByText("Parcial", { exact: true }).waitFor();
  await results.getByText("Incorrecto", { exact: true }).waitFor();
  await results.getByText("Sin evidencia", { exact: true }).waitFor();
  await results.getByText("Correcto", { exact: true }).waitFor();
  await results.getByText("«La encapsulación oculta los datos»").waitFor();
  await results.getByText("oculta los datos").first().waitFor();
  await results.getByText("Añade cómo se accede desde fuera.").waitFor();
  const second = results.locator(".results-list > li").nth(1);
  assert.match(await second.innerText(), /Pruebas 1\/2/);
  assert.match(await second.innerText(), /Explicación: Incorrecto/);
  assert.equal(await results.getByText(/Puntaje/).count(), 0);
});

test("T3 results draw the knowledge state, teaching action and calibration beside the verdict", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { studio, page } = await studioPage(t);
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelector("iframe.sheet")?.getAttribute("src"), null, { timeout: 5000 });
  const frame = await (await page.locator("iframe.sheet").elementHandle()).contentFrame();
  const graded = {
    ...OPEN_PENDING,
    openFeedback: [{
      id: "q1", verdict: "incorrect", evidence: "La encapsulación oculta datos",
      criteria: [{ id: "c1", met: false, evidence: "oculta datos" }],
      concepts: { "P0.1": "laguna" },
      teaching: { errorType: "misconception", action: "corrective-explanation", evidence: "oculta datos", rationale: "", next: "" },
      confidence: "seguro", calibration: "overconfident",
      next: "Contrasta con un contraejemplo.",
    }],
  };
  await frame.evaluate((message) => parent.postMessage(message, "*"), graded);
  await page.waitForFunction(() => location.hash === "#/resultados/redes/p1");
  const panel = page.locator(".results .lk-open-knowledge");
  await panel.waitFor();
  const text = await panel.innerText();
  assert.match(text, /laguna/);
  assert.match(text, /misconception/);
  assert.match(text, /corrective-explanation/);
  assert.match(text, /sobreconfiado/);
  assert.match(await page.locator(".results").innerText(), /Contrasta con un contraejemplo/);
});

const finalQuestion = (id, kind) => ({
  id, enunciado: `Desarrolla ${id} en el final`,
  open: { version: 1, kind, operation: kind === "code" ? "build" : "transfer", depth: "core", centrality: "central", concepts: ["P0.1"], criteria: [{ id: "c1", rubric: "SECRETO_FINAL_LAYOUT" }] },
});

test("T2 the final stage opens the all-open final reader, but never forces a mixed legacy final", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { root, engine } = makeRoot({ status: { status: "waiting", stage: "final_quiz", nextStage: "final_quiz" } });
  writeFileSync(join(root, "redes", "cuestionario-final.json"), JSON.stringify({ questions: [finalQuestion("f1", "text")] }));
  const studio = await startStudio({ root, piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")], enginePath: engine, openedFile: join(root, "..", `${root.split("/").pop()}-opened.json`) });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage());
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}#/tema/redes`, { waitUntil: "networkidle" });
  const openFinal = page.getByRole("button", { name: "Resolver el cuestionario final" });
  await openFinal.waitFor({ timeout: 10000 });
  await openFinal.click();
  await page.waitForFunction(() => location.hash === "#/leer/redes/final_quiz");
  await page.waitForFunction(() => document.querySelector("iframe.sheet")?.getAttribute("src")?.includes("final_quiz"), null, { timeout: 5000 });
  writeFileSync(join(root, "redes", "cuestionario-final.json"), JSON.stringify({ questions: [
    { id: "f1", enunciado: "Elige", options: { A: "a", B: "b", C: "c", D: "d", E: "No sé" }, answer: "B" },
    finalQuestion("f2", "text"),
  ] }));
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  assert.equal(await page.getByRole("button", { name: "Resolver el cuestionario final" }).count(), 0, "a mixed final keeps its own route");
});

const FINAL_PENDING = {
  type: "learning:submitted", kind: "final", topic: "redes", part: "final_quiz", open: true,
  results: ["f1", "f2", "f3", "f4"].map((id) => ({ id, enunciado: `Desarrolla ${id} en el final` })),
  openFeedback: ["f1", "f2", "f3", "f4"].map((id) => ({ id, verdict: "pending", evidence: "", criteria: [], next: "El tutor está revisando tu respuesta." })),
};
const FINAL_GRADED = {
  ...FINAL_PENDING,
  openFeedback: [
    { id: "f1", verdict: "partial", evidence: "La encapsulación oculta los datos", criteria: [{ id: "c1", met: true, evidence: "oculta los datos" }], next: "Añade cómo se accede desde fuera." },
    { id: "f2", verdict: "incorrect", evidence: "Mi bucle empieza en cero", criteria: [{ id: "c1", met: false, evidence: "empieza en cero" }], explanation: { verdict: "incorrect", evidence: "Mi bucle empieza en cero" }, next: "Revisa la condición." },
    { id: "f3", verdict: "no-evidence", evidence: "No sé todavía", criteria: [{ id: "c1", met: false, evidence: "No sé todavía" }], next: "Empieza por una hipótesis." },
    { id: "f4", verdict: "correct", evidence: "La idea se transfiere al caso nuevo", criteria: [{ id: "c1", met: true, evidence: "caso nuevo" }], next: "Retoma esta idea en un caso nuevo." },
  ],
};

test("T2 final results show pending and every verdict state with evidence and no score", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { studio, page } = await studioPage(t);
  await page.goto(`${studio.url}#/leer/redes/p1`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelector("iframe.sheet")?.getAttribute("src"), null, { timeout: 5000 });
  const frame = await (await page.locator("iframe.sheet").elementHandle()).contentFrame();
  await frame.evaluate((message) => parent.postMessage(message, "*"), FINAL_PENDING);
  await page.waitForFunction(() => location.hash === "#/resultados/redes/final_quiz");
  await page.locator(".results").getByText("Cuestionario final · resultados").waitFor();
  await page.locator(".results").getByText("Pendiente del veredicto").first().waitFor();
  assert.equal(await page.locator(".results").getByText(/Puntaje/).count(), 0);
  await page.evaluate(() => { location.hash = "#/leer/redes/p1"; });
  await page.waitForFunction(() => document.querySelector("iframe.sheet")?.getAttribute("src"), null, { timeout: 5000 });
  const again = await (await page.locator("iframe.sheet").elementHandle()).contentFrame();
  await again.evaluate((message) => parent.postMessage(message, "*"), FINAL_GRADED);
  const results = page.locator(".results");
  await results.getByText("Parcial", { exact: true }).waitFor();
  await results.getByText("Incorrecto", { exact: true }).waitFor();
  await results.getByText("Sin evidencia", { exact: true }).waitFor();
  await results.getByText("Correcto", { exact: true }).waitFor();
  await results.getByText("«La encapsulación oculta los datos»").waitFor();
  await results.getByText("oculta los datos").first().waitFor();
  await results.getByText("Añade cómo se accede desde fuera.").waitFor();
  assert.equal(await results.getByText(/Puntaje/).count(), 0);
});
