// The background tasks panel, exercised in a real browser against the fake Pi:
// reader work shows up as a task, its stream and dialogs live in the panel, and
// the main chat keeps its own turn and its own transcript.
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL as fileUrl } from "node:url";

import { startStudio } from "./server.ts";
import { sessionSnapshotFile } from "./state.ts";
import { makeRoot } from "./testdata/root.mjs";

const CANDIDATES = [
  process.env.PLAYWRIGHT_MODULE,
  "playwright",
  "/home/alesierraalta/.npm-global/lib/node_modules/playwright/index.mjs",
].filter(Boolean);

async function playwright() {
  for (const id of CANDIDATES) {
    try {
      return await import(id.startsWith("/") ? fileUrl(id).href : id);
    } catch {
      // another candidate, or a machine with no Playwright: the tests skip
    }
  }
  return null;
}

const browser = await playwright();
const open = [];
afterEach(async () => {
  for (const studio of open.splice(0)) await studio.close();
});
after(async () => {
  for (const studio of open.splice(0)) await studio.close();
});

async function pageAt(t, hash = "#/leer/redes/p1") {
  const { root, engine } = makeRoot();
  // The engine knows this topic, so the bridge's delivery belongs to its background task.
  writeFileSync(join(root, "redes", ".learning", "state.json"), "{}\n");
  const studio = await startStudio({
    root,
    piCommand: [process.execPath, join(import.meta.dirname, "testdata", "fake-pi.mjs")],
    enginePath: engine,
    skipContextCheck: true,
  });
  open.push(studio);
  const page = await (browser.chromium ?? browser.default).launch().then((b) => b.newPage({ viewport: { width: 1280, height: 900 } }));
  t.after(() => page.context().browser().close());
  await page.addInitScript(() => localStorage.setItem("estudio.tutorial", "visto"));
  await page.goto(`${studio.url}${hash}`, { waitUntil: "networkidle" });
  return { studio, page, root };
}

/** What the hosted reader posts to the bridge: a question for this part. */
async function submitQuestion(page, text, announce) {
  const frame = await (await page.locator("iframe.sheet").elementHandle()).contentFrame();
  return frame.evaluate(async ({ question, message }) => {
    const response = await fetch(window.LEARNING_BRIDGE.submitUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "question", topic: "redes", part: "p1", text: question }),
    });
    if (!response.ok) throw new Error(`submit ${response.status}: ${await response.text()}`);
    if (message) parent.postMessage(message, "*");
  }, { question: text, message: announce });
}

/** The first `historial` frame of a task stream, read outside the page so its payload is explicit. */
async function firstHistorial(studio, topic) {
  const controller = new AbortController();
  try {
    const response = await fetch(`${studio.url}api/tareas/eventos?task=${encodeURIComponent(topic)}`, { signal: controller.signal });
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    try {
      while (!text.includes("\n\n")) {
        const { done, value } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    const data = /^data: (.+)$/m.exec(text.split("\n\n")[0]);
    assert.ok(data, "the stream starts with a JSON frame");
    return JSON.parse(data[1]);
  } finally {
    controller.abort();
  }
}

/** The task's own view of itself, asked until it says `state`: the page's agreement, never a sleep. */
async function waitForTaskState(studio, state, topic = "redes") {
  const deadline = Date.now() + 10000;
  let seen;
  while (Date.now() < deadline) {
    const views = await (await fetch(`${studio.url}api/tareas`)).json();
    seen = views.tareas?.find((view) => view.topic === topic)?.state;
    if (seen === state) return seen;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return seen;
}

const SUBMITTED = {
  type: "learning:submitted", kind: "mini-quiz", topic: "redes", part: "p1", score: "1/2",
  results: [
    { id: "q1", enunciado: "¿Qué capa enruta?", chosen: "E", chosenText: "No sé", correct: "B", correctText: "Red", ok: false },
    { id: "q2", enunciado: "¿Qué capa entrega?", chosen: "A", chosenText: "Transporte", correct: "A", correctText: "Transporte", ok: true },
  ],
};

test("a reader submission shows a working task with its transcript, dialog and badge", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page } = await pageAt(t);
  await submitQuestion(page, "pregunta de fondo");
  await page.locator(".tasks-pill").click();

  await page.locator('.task-card[data-task="redes"]').waitFor({ timeout: 5000 });
  const card = page.locator('.task-card[data-task="redes"]');
  assert.equal(await card.locator(".task-title").innerText(), "Redes", "the library's human title, not the folder id");
  assert.match(await card.locator(".task-state").innerText(), /Trabajando|Preguntándote|Esperando turno/);
  assert.ok(["working", "asking", "waiting"].includes(await card.getAttribute("data-state")));
  await page.waitForFunction(() => document.querySelector('.task-card[data-task="redes"] .task-activity')?.textContent.trim().length > 0);
  await page.waitForFunction(() => document.querySelector('.task-card[data-task="redes"] .task-transcript')?.textContent.includes("Hola,"));
  assert.match(await card.locator(".task-transcript .activity").first().innerText(), /Escribiendo/, "tool rows are part of the task transcript");
  assert.equal(await page.locator(".thread .msg.assistant").filter({ hasText: "Hola," }).count(), 0, "task text never enters the main chat");

  await page.waitForFunction(() => document.querySelector(".tasks-pill")?.textContent.includes("te pregunta algo"), null, { timeout: 5000 });
  assert.equal(await page.locator(".thread .ask-card").count(), 0, "the task's dialog is not asked in the main chat");
  assert.equal(await card.locator(".ask-card").count(), 1);

  // The main chat is not refused or queued behind the task: its own turn starts now.
  await page.locator(".tasks-pill").click();
  await page.locator(".tutor-pill").click();
  await page.locator(".composer textarea").fill("genera una nota nueva");
  await page.locator(".composer .send").click();
  await page.waitForFunction(() => [...document.querySelectorAll(".thread .msg.user")].some((n) => n.textContent.includes("genera una nota nueva")), null, { timeout: 5000 });
  assert.equal(await card.getAttribute("data-state"), "asking", "the task is still held at its own dialog");
  assert.equal(await page.locator(".thread .notice.error").count(), 0);

  await page.locator(".tasks-pill").click();
  await card.locator(".ask-card").getByRole("button", { name: "Universitario" }).click();
  await page.waitForFunction(() => document.querySelector('.task-card[data-task="redes"]')?.dataset.state === "done", null, { timeout: 10000 });
  assert.match(await card.locator(".task-transcript").innerText(), /elegiste Universitario\./);
  assert.equal(await card.locator(".ask-card").count(), 0, "answering closes the task dialog");
});

// A page that meets a task already at its dialog is a page that missed the turn's own frames: the
// text the tutor wrote and the row it wrote before asking went out before this page existed (#458).
test("a task met in the middle of its turn still shows what it already wrote", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { studio, page } = await pageAt(t);
  await submitQuestion(page, "pregunta a mitad del turno");
  // «asking» is the task's own word that its question is out, and the question is emitted after the
  // text and the write row: the page below attaches to the stream after all three were sent.
  assert.equal(await waitForTaskState(studio, "asking"), "asking", "the task's own state says its turn is already at its dialog");
  await page.reload({ waitUntil: "networkidle" });
  await page.locator(".tasks-pill").click();

  const card = page.locator('.task-card[data-task="redes"]');
  await card.waitFor({ timeout: 5000 });
  await page.waitForFunction(() => document.querySelector('.task-card[data-task="redes"] .task-transcript')?.textContent.includes("Hola,"), null, { timeout: 5000 });
  assert.match(await card.locator(".task-transcript").innerText(), /Escribiendo/, "the row it wrote before asking is read by a page that was not there");
  assert.equal(await card.locator(".ask-card").count(), 1, "the dialog it is holding is still the one to answer");
});

test("aborting a task marks it failed without touching the main chat", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page } = await pageAt(t);
  await submitQuestion(page, "trabajo que se detiene");
  await page.locator(".tasks-pill").click();
  const card = page.locator('.task-card[data-task="redes"]');
  await card.waitFor({ timeout: 5000 });
  await card.getByRole("button", { name: /Detener/ }).click();
  await page.waitForFunction(() => document.querySelector('.task-card[data-task="redes"]')?.dataset.state === "failed", null, { timeout: 10000 });
  assert.match(await card.locator(".task-state").innerText(), /Fallida|Detenida/);
  assert.equal(await page.locator(".thread").innerText().then((text) => text.includes("trabajo que se detiene")), false);
});

test("an interrupted background task stays silent in its panel", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { studio, page } = await pageAt(t);
  await submitQuestion(page, "pregunta que se interrumpe");
  await page.locator(".tasks-pill").click();
  const card = page.locator('.task-card[data-task="redes"]');
  await card.waitFor({ timeout: 5000 });
  await page.waitForFunction(() => ["working", "waiting", "asking"].includes(document.querySelector('.task-card[data-task="redes"]')?.dataset.state), null, { timeout: 5000 });

  // The turn is held and therefore marked on disk: the next turn still knows what was lost.
  const snapshot = sessionSnapshotFile(join(process.env.XDG_STATE_HOME, "learning-studio", "opened.json"), "redes");
  assert.ok(JSON.parse(readFileSync(snapshot, "utf8")).interrupted, "the task's interrupted turn is still recorded");

  // The learner-facing payload, though, is quiet: both the SSE frame and the panel itself.
  assert.equal((await firstHistorial(studio, "redes")).interrupted, null, "a task's SSE history never announces its interruption");
  const byHttp = await (await fetch(`${studio.url}api/tareas/historial?task=redes`)).json();
  assert.equal(byHttp.interrupted, null, "the task's history route stays quiet too");
  assert.doesNotMatch(await card.innerText(), /se interrumpió/i, "the task says what happened with its own state and activity");
  assert.equal(await card.getByRole("button", { name: /Seguir con/i }).count(), 0, "no resume button belongs in a background task");
  assert.equal(await page.locator(".tasks-panel .next-cta.interrupted").count(), 0, "the task panel draws no interruption card");

  // The update cause is still recorded for the next turn, but it is no announcement either.
  const aborted = await fetch(`${studio.url}api/tareas/abortar`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: new URL(studio.url).origin },
    body: JSON.stringify({ task: "redes", cause: "update" }),
  });
  assert.equal(aborted.status, 200);
  await page.waitForFunction(() => document.querySelector('.task-card[data-task="redes"]')?.dataset.state === "failed", null, { timeout: 10000 });
  assert.equal(JSON.parse(readFileSync(snapshot, "utf8")).interrupted?.cause, "update", "the update cause is kept on disk");
  assert.equal((await firstHistorial(studio, "redes")).interrupted, null, "even an update-interrupted task stays quiet");
  assert.doesNotMatch(await card.innerText(), /se interrumpió/i, "the failed task only shows its failed state and activity");
  assert.equal(await card.getByRole("button", { name: /Seguir con/i }).count(), 0);
});

test("a reader result waits for its topic's task, not for the main chat", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page } = await pageAt(t);
  await submitQuestion(page, "leyendo tus análisis", SUBMITTED);
  await page.waitForFunction(() => location.hash === "#/resultados/redes/p1", null, { timeout: 5000 });
  await page.locator(".tasks-pill").click();
  const results = page.locator(".results");
  await results.getByText("El agente está leyendo tus análisis").waitFor();

  const card = page.locator('.task-card[data-task="redes"]');
  await card.waitFor({ timeout: 5000 });
  await card.locator(".ask-card").getByRole("button", { name: "Universitario" }).waitFor({ timeout: 5000 });
  assert.equal(await results.getByText("El agente está leyendo tus análisis").count(), 1, "still waiting while the task holds a dialog");

  await card.locator(".ask-card").getByRole("button", { name: "Universitario" }).click();
  await page.locator(".tasks-pill").click();
  const next = results.getByRole("button", { name: "Ir a lo siguiente" });
  await next.waitFor({ timeout: 10000 });
  assert.equal(await results.getByText("El agente está leyendo tus análisis").count(), 0);
  await next.click();
  await page.waitForFunction(() => location.hash === "#/leer/redes/quiz", null, { timeout: 5000 });
});

// Dirección 01 «un solo cromo»: the conversation and the tasks are the same sheet, and the
// switch in the bar owns which body shows. What used to be two panels that closed each other
// is now one container with one width and one scrim, and the body that is not showing is a
// mode of the same sheet — never a second panel that traded places with it.
test("the conversation and the tasks are one sheet, switched by the one control", { skip: browser ? false : "playwright not installed" }, async (t) => {
  const { page } = await pageAt(t);
  // One sheet holds both bodies, and the two of them have the same parent: one width, one
  // splitter, one head anatomy. One scrim belongs to it, and the second one is gone.
  assert.equal(await page.locator("#panel > .drawer").count(), 1, "the conversation is a body of the sheet");
  assert.equal(await page.locator("#panel > .tasks-panel").count(), 1, "the tasks are the other body of the same sheet");
  assert.equal(await page.locator(".scrim").count(), 1, "one sheet, one scrim");
  assert.equal(await page.locator(".tasks-scrim").count(), 0, "the scrim that stopped being used is gone");

  await page.locator(".tasks-pill").click();
  assert.equal(await page.evaluate(() => document.body.classList.contains("tasks-open")), true, "the switch opens the tasks body");
  assert.equal(await page.evaluate(() => document.body.classList.contains("drawer-open")), false, "one body at a time, so the other cannot be open beside it");
  assert.equal(await page.locator(".tasks-panel").isVisible(), true);
  assert.equal(await page.locator(".drawer").isVisible(), false, "the conversation is a mode of the sheet, not a second panel");

  // The switch changes the body of a sheet that stays open: nothing closes and then opens.
  await page.locator(".tutor-pill").click();
  assert.equal(await page.locator("#panel").isVisible(), true, "the sheet stays open across the switch");
  assert.equal(await page.locator(".tasks-panel").isVisible(), false);
  assert.equal(await page.locator(".drawer").isVisible(), true);

  // One key closes the same sheet, whichever body was showing, and hands focus to the switch.
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => document.body.classList.contains("drawer-open") || document.body.classList.contains("tasks-open")), false, "Escape closes the sheet");
  // La hoja mantiene visibility durante 280 ms de transición: se espera a que se oculte
  // en lugar de leer isVisible() en el mismo tick, que era una carrera.
  await page.locator("#panel").waitFor({ state: "hidden", timeout: 3000 });
  assert.equal(await page.locator("#panel").isVisible(), false, "Escape hides the sheet once its transition ends");
});
