/**
 * Study-view bridge: serves an interactive HTML view of every Learnings part
 * (note, video, demos, live quiz) on 127.0.0.1 and turns the learner's
 * submissions into chat messages, so nothing is copied by hand.
 *
 * The data root stays the source of truth: pages are rendered from its files
 * on every request, and the only write is the answers file the engine already
 * reads (never overwriting recorded answers). Every route requires the
 * per-session token; the Host header must be loopback (DNS rebinding) and a
 * submit must come from this origin with a fixed-schema JSON body.
 */
import type { AgentToolResult, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { TSchema } from "typebox";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { HttpError } from "./errors.ts";
import { resolveContained, safeTopic } from "./paths.ts";
import { recordQuizTelemetry } from "./telemetry.ts";
import { MAX_AUDIO_BYTES, TranscribeError, transcribeAudio, type Transcriber } from "./transcribe.ts";
import { cachedRunnerList, CodeRunError, DockerDaemonError, ImageMissingError, loadCatalogue, loadRunners, pullRunnerImage, pullState, readExercise, publicExercise, forPage, runCode, runnerList, unavailableRun, type RunResult, type Runner, type RunnerCatalogue } from "./coderun.ts";
import { exerciseFile, listExercises, readSubmissions, saveSubmission } from "./codevault.ts";
import { gateVerdictsFile as defaultGateVerdictsFile, getGateVerdict, type GateVerdictOptions } from "./gate-verdicts.ts";
import { materiaForTopic } from "../../studio/materias.ts";
import { withOpenResponseContract } from "./contract.ts";

const VIEW_DIR = join(dirname(fileURLToPath(import.meta.url)), "view");
const KIT_DIR = join(dirname(fileURLToPath(import.meta.url)), "kit");
/** The visual engine the reader draws a note's figure from (S1). */
const VISUALS_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../tools/visuals");
/**
 * Static assets are revalidated on every load and carry this version stamp. The
 * reader used to cache app.css for an hour, so a deploy left the old stylesheet
 * in place and an already-fixed control still looked broken to the learner.
 */
const staticVersion = (() => {
  const files = [
    join(VIEW_DIR, "app.css"),
    join(VIEW_DIR, "app.js"),
    join(VIEW_DIR, "book.css"),
    join(VIEW_DIR, "book.js"),
    join(KIT_DIR, "kit.css"),
    join(KIT_DIR, "stage.css"),
    join(KIT_DIR, "codestep.css"),
    join(KIT_DIR, "tablestep.css"),
    join(KIT_DIR, "guided.css"),
    join(KIT_DIR, "lanes.css"),
    join(KIT_DIR, "stage.js"),
    join(KIT_DIR, "codestep.js"),
    join(KIT_DIR, "tablestep.js"),
    join(KIT_DIR, "guided.js"),
    join(KIT_DIR, "lanes.js"),
    join(KIT_DIR, "mermaid-theme.js"),
    join(KIT_DIR, "kit.js"),
    join(KIT_DIR, "question.js"),
    join(KIT_DIR, "code-field.js"),
    join(VISUALS_DIR, "draw.js"),
  ];
  let stamp = 1;
  for (const file of files) {
    try {
      stamp = Math.max(stamp, Math.round(statSync(file).mtimeMs));
    } catch {
      /* a missing asset keeps the previous stamp */
    }
  }
  return String(stamp);
})();
const MAX_BODY_BYTES = 64 * 1024;
const MAX_TEXT_CHARS = 8000;
const MAX_CODE_CHARS = 100_000;
const CHOICES = new Set(["A", "B", "C", "D", "E"]);
const OPEN_VERDICTS = ["pending", "correct", "partial", "incorrect", "no-evidence"] as const;
type OpenVerdict = (typeof OPEN_VERDICTS)[number];
/** How sure the learner was of each answer, as shown in the chat message. */
const CONFIDENCE: Record<string, string> = { seguro: "seguro", dudo: "dudo", adivine: "adiviné" };
const OPEN_STATES = new Set(["laguna", "dudoso", "claro", "transferible"]);
const OPEN_ERROR_TYPES = new Set(["missing-knowledge", "misconception", "incomplete-reasoning", "application-failure", "transfer-failure"]);
const OPEN_ACTIONS = new Set(["prerequisite-review", "corrective-explanation", "guided-practice", "transfer-work", "advance"]);
const DIAGNOSIS = "quiz";
const FINAL_QUIZ = "final_quiz";
const EMBED_SEARCH_DEPTH = 4;

export const CDN_SCRIPTS = [
  ["https://cdn.jsdelivr.net/npm/marked@15.0.12/marked.min.js", "sha384-948ahk4ZmxYVYOc+rxN1H2gM1EJ2Duhp7uHtZ4WSLkV4Vtx5MUqnV+l7u9B+jFv+"],
  ["https://cdn.jsdelivr.net/npm/dompurify@3.2.6/dist/purify.min.js", "sha384-JEyTNhjM6R1ElGoJns4U2Ln4ofPcqzSsynQkmEc/KGy6336qAZl70tDLufbkla+3"],
  ["https://cdn.jsdelivr.net/npm/mermaid@11.6.0/dist/mermaid.min.js", "sha384-zkWMJO4sgpPUzyuOgDx8HB/K55glbAwajEpk1Go2NWRuPkPA/wIhoEJTuSkmOYrV"],
];

const PAGE_CSP = [
  "default-src 'none'",
  "script-src 'self' https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
  "img-src 'self' data:",
  "media-src 'self'",
  "frame-src 'self'",
  "connect-src 'self'",
  "font-src 'self' data: https://cdn.jsdelivr.net",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

/** A rich part page: page-authored demos run inline; it reaches only this server and the pinned CDN. */
const RICH_CSP = [
  "default-src 'none'",
  "script-src 'self' https://cdn.jsdelivr.net 'unsafe-inline'",
  "style-src 'self' https://cdn.jsdelivr.net 'unsafe-inline'",
  "img-src 'self' data:",
  "media-src 'self'",
  "connect-src 'self'",
  "font-src 'self' data: https://cdn.jsdelivr.net",
  "frame-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");
const LOOPBACK_ORIGIN = /^http:\/\/(127\.0\.0\.1|localhost):\d{1,5}$/;

const MIME: Record<string, string> = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".srt": "text/plain; charset=utf-8",
  ".vtt": "text/vtt; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
};
const VIDEO = new Set([".mp4", ".webm", ".mov"]);
const AUDIO = new Set([".mp3", ".m4a", ".wav"]);
const IMAGE = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"]);

interface PlanPart {
  id: string;
  title: string;
  slug: string;
  visualsPlanned?: boolean;
}
interface OpenCriterion { id: string; rubric: string }
interface OpenItem {
  version: number;
  kind: string;
  operation: string;
  depth: string;
  centrality: string;
  concepts: string[];
  criteria: OpenCriterion[];
}
interface Question {
  id: string;
  enunciado: string;
  options: Record<string, string>;
  answer: string;
  pieza?: unknown;
  round?: number;
  open?: OpenItem;
}
interface OpenAnswer {
  kind: string;
  text?: string;
  code?: string;
  explanation?: string;
  submission?: string;
  confidence?: string;
  noEvidence?: boolean;
}
interface OpenCriterionFeedback { id: string; met: boolean; evidence: string }
interface OpenTeachingFeedback {
  errorType: string;
  evidence: string;
  action: string;
  rationale: string;
  next: string;
}
interface OpenFeedback {
  id: string;
  verdict: OpenVerdict;
  evidence: string;
  criteria: OpenCriterionFeedback[];
  concepts?: Record<string, string>;
  explanation?: { verdict: string; evidence: string } | null;
  executable?: { saved: string; aprobados: number; total: number; aviso?: string } | null;
  teaching?: OpenTeachingFeedback;
  confidence?: string;
  calibration?: string;
  next: string;
}
interface Reasoning {
  razonamiento?: string;
  entendi?: string;
  porque?: string;
  confianza?: string;
}
interface Graded {
  id: string;
  chosen: string;
  correct: string;
  ok: boolean;
  razonamiento?: string;
  entendi?: string;
  porque?: string;
  confianza?: string;
}
interface AnswerFile {
  answers: Record<string, string>;
  razonamientos: Record<string, Reasoning>;
  exercises?: Record<string, string>;
  /**
   * The quiz these answers answer (see `quizFingerprint`). A file without it predates the rule and is
   * stale by definition: an answers file is not proof of «answered», only of «answered this quiz» (#416).
   */
  quiz?: string;
  openAnswers?: Record<string, OpenAnswer>;
  /** Per-question fingerprints let a diagnosis grow a new round without invalidating earlier answers. */
  openQuiz?: Record<string, string>;
}

const AUDIO_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const AUDIO_ESTADOS = new Set(["claro", "dudoso", "laguna"]);
type AudioEstado = "claro" | "dudoso" | "laguna";
type AudioBlockEstado = "preguntas" | "evaluando" | "sabido" | "capsula-pendiente" | "escuchar" | "corrigiendo" | "completado";
interface AudioConcepto { codigo: string; nombre: string }
interface AudioPregunta { id: string; enunciado: string; conceptos: string[] }
interface AudioDesarrollo { id: string; enunciado: string; conceptos: string[] }
interface AudioBloque { id: string; titulo: string; conceptos: AudioConcepto[]; preguntas: AudioPregunta[]; desarrollo?: AudioDesarrollo[]; consigna: string }
interface AudioSesion { titulo: string; voces?: AudioVoces; bloques: AudioBloque[] }
/** The two speakers the learner chose by ear; the engine owns which names exist. */
interface AudioVoces { A: string; B: string }
interface AudioAnswers {
  previas: Record<string, string>;
  explicaciones: Record<string, string>;
  /** Only when the session declares development questions: a block without them keeps today's shape. */
  desarrollo?: Record<string, Record<string, string>>;
}
interface AudioVerdict { bloque: string; codigo: string; estado: AudioEstado; evidencia: string; correccion?: string }
interface AudioVerdictView { estado: AudioEstado | "laguna" | "sin-veredicto"; evidencia: string; correccion: string; valido: boolean; tutor: boolean }
interface AudioConceptView extends AudioConcepto { previa: AudioVerdictView; explicacion: AudioVerdictView }
interface AudioBlockView {
  id: string;
  titulo: string;
  consigna: string;
  estado: AudioBlockEstado;
  preguntas: AudioPregunta[];
  desarrollo?: AudioDesarrollo[];
  conceptos: AudioConceptView[];
  capsula: { name: string; exists: boolean; srt: string; srtExists: boolean };
}
interface AudioSessionView { titulo: string; bloques: AudioBlockView[] }

export { HttpError };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** A vault JSON object, undefined when absent; a malformed file is reported by name, never guessed. */
function readRecord(file: string): Record<string, unknown> | undefined {
  if (!existsSync(file)) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new HttpError(500, `malformed JSON in the vault: ${file}`);
  }
  if (!isRecord(value)) throw new HttpError(500, `vault JSON is not an object: ${file}`);
  return value;
}

export function readPlan(topicDir: string): { topic: string; parts: PlanPart[] } | undefined {
  const plan = readRecord(join(topicDir, "plan.json"));
  if (!plan || !Array.isArray(plan.parts)) return undefined;
  // id and slug become path segments: a part with a separator is not a part.
  const parts = plan.parts.filter((p): p is PlanPart => isRecord(p) && safeTopic(p.id) && safeTopic(p.slug));
  return { topic: typeof plan.topic === "string" ? plan.topic : "", parts };
}

function readQuestions(file: string): Question[] | undefined {
  const quiz = readRecord(file);
  if (!quiz || !Array.isArray(quiz.questions)) return undefined;
  return quiz.questions.filter(
    (q): q is Question => {
      if (!isRecord(q) || typeof q.id !== "string" || typeof q.enunciado !== "string") return false;
      const open = isRecord(q.open) && typeof q.open.kind === "string" && Number.isInteger(q.open.version) &&
        typeof q.open.operation === "string" && Array.isArray(q.open.concepts) && Array.isArray(q.open.criteria);
      return open || isRecord(q.options) && typeof q.answer === "string";
    },
  ).map((q) => ({ ...q, options: isRecord(q.options) ? q.options : {}, answer: typeof q.answer === "string" ? q.answer : "" }));
}

/** Only a versioned all-open final has a reader; a historical mixed final keeps its note and engine flow. */
function readOpenFinalQuestions(dir: string): Question[] | undefined {
  const questions = readQuestions(join(dir, "cuestionario-final.json"));
  return questions && questions.length > 0 && questions.every((q) => q.open) ? questions : undefined;
}

/** New records hold one thought; older ones hold the two prompts we merged. */
const isReasoning = (value: unknown): value is Reasoning =>
  isRecord(value) &&
  (typeof value.razonamiento === "string" || (typeof value.entendi === "string" && typeof value.porque === "string"));

const thought = (reasoning: Reasoning | undefined): string =>
  reasoning?.razonamiento?.trim() ||
  [reasoning?.entendi, reasoning?.porque].filter((text): text is string => typeof text === "string" && text.trim() !== "").join("\n\n").trim();

function readAnswers(file: string): AnswerFile | undefined {
  const data = readRecord(file);
  if (!data) return undefined;
  if (!isRecord(data.answers) && !isRecord(data.openAnswers)) {
    throw new HttpError(409, `recorded answers are unreadable: ${file}`);
  }
  const answers = isRecord(data.answers)
    ? Object.fromEntries(Object.entries(data.answers).filter((e): e is [string, string] => typeof e[1] === "string"))
    : {};
  const razonamientos = isRecord(data.razonamientos)
    ? Object.fromEntries(Object.entries(data.razonamientos).filter((e): e is [string, Reasoning] => isReasoning(e[1])))
    : {};
  const exercises = isRecord(data.exercises)
    ? Object.fromEntries(Object.entries(data.exercises).filter((e): e is [string, string] => typeof e[1] === "string"))
    : undefined;
  const openAnswers = isRecord(data.openAnswers)
    ? Object.fromEntries(Object.entries(data.openAnswers).filter((e): e is [string, OpenAnswer] => isRecord(e[1]) && typeof e[1].kind === "string"))
    : undefined;
  const openQuiz = isRecord(data.openQuiz)
    ? Object.fromEntries(Object.entries(data.openQuiz).filter((e): e is [string, string] => typeof e[1] === "string"))
    : undefined;
  return { answers, razonamientos, ...(exercises ? { exercises } : {}), ...(typeof data.quiz === "string" ? { quiz: data.quiz } : {}), ...(openAnswers ? { openAnswers } : {}), ...(openQuiz ? { openQuiz } : {}) };
}

/** Concept verdicts the tutor recorded (feedback/{part}.json or diagnostico-conceptos.json). */
function readVerdicts(file: string): Record<string, unknown>[] | null {
  const data = readRecord(file);
  if (!data || !Array.isArray(data.conceptos)) return null;
  return data.conceptos.filter(
    (v): v is Record<string, unknown> =>
      isRecord(v) && ["codigo", "estado", "pregunta", "evidencia"].every((key) => typeof v[key] === "string"),
  );
}

/** «No sé» (E) is the last option a learner sees, whatever order the others are drawn in (#272). */
const NO_SE = "E";

/** The letters a question offers, sorted: the labels a learner sees, A to E. */
const shownLetters = (q: Question): string[] => Object.keys(q.options).sort();

/**
 * The tutor's letters in the order a learner sees them (#272). Each question draws its own order from the
 * bridge's token (one learner, one bridge), the quiz scope and the question id: a reload, or a restart with
 * the same token, draws the same order. «No sé» stays last.
 */
function shownOrder(q: Question, scope: string, key: string): string[] {
  const letters = shownLetters(q);
  const order = letters.filter((letter) => letter !== NO_SE);
  for (let i = order.length - 1; i > 0; i -= 1) {
    const draw = createHmac("sha256", key).update(`${scope}\0${q.id}\0${i}`).digest().readUInt32BE(0);
    const j = draw % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return letters.includes(NO_SE) ? [...order, NO_SE] : order;
}

/** The options as a learner sees them: relabelled A to E in their shown order, so no label carries the tutor's letter. */
const shownOptions = (q: Question, order: string[]): Record<string, string> =>
  Object.fromEntries(shownLetters(q).map((letter, index) => [letter, q.options[order[index]]]));

/** The letter a learner sees for one of the tutor's letters. */
const shownLetter = (q: Question, order: string[], tutor: string): string => shownLetters(q)[order.indexOf(tutor)] ?? tutor;

/** The tutor's letter behind the letter a learner picked. */
const tutorLetter = (q: Question, order: string[], shown: string): string => order[shownLetters(q).indexOf(shown)] ?? shown;

/** The browser never receives answer keys before the learner answers; its options come in the learner's order. */
const publicQuestion = (q: Question, order: string[]) => q.open
  ? { id: q.id, enunciado: q.enunciado, pieza: q.pieza, round: q.round, open: { version: q.open.version, kind: q.open.kind, operation: q.open.operation, depth: q.open.depth, centrality: q.open.centrality, concepts: q.open.concepts } }
  : { id: q.id, enunciado: q.enunciado, options: shownOptions(q, order), pieza: q.pieza, round: q.round };

const grade = (q: Question, chosen: string): Graded => ({ id: q.id, chosen, correct: q.answer, ok: chosen === q.answer });

/** A graded answer in the letters the learner sees. The stored answer and the tutor's key keep the tutor's own letters. */
const shownGrade = (q: Question, order: string[], graded: Graded): Graded => ({
  ...graded,
  chosen: shownLetter(q, order, graded.chosen),
  correct: shownLetter(q, order, graded.correct),
});

/** A graded answer as the learner reads it: the letter the page shows, and the text under it (#272). */
interface ShownAnswer extends Graded {
  chosenText: string;
  correctText: string;
}

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/** The chat quotes an answer under the letter the learner saw, never the tutor's own letter (#272). */
const shownAnswer = (q: Question, order: string[], graded: Graded): ShownAnswer => ({
  ...shownGrade(q, order, graded),
  chosenText: oneLine(q.options[graded.chosen] ?? ""),
  correctText: oneLine(q.options[graded.correct] ?? ""),
});

function gradeRecorded(questions: Question[], recorded: AnswerFile | undefined, orderOf: (q: Question) => string[]): Graded[] | null {
  if (!recorded) return null;
  return questions
    .filter((q) => q.id in recorded.answers)
    .map((q) => ({ ...shownGrade(q, orderOf(q), grade(q, recorded.answers[q.id])), ...recorded.razonamientos[q.id] }));
}

/** Derived exactly like the engine derives it, so the page and the grading engine read the same verdict. */
function openVerdictRel(answersRel: string): string {
  return answersRel.endsWith(".answers.json")
    ? answersRel.slice(0, -".answers.json".length) + ".verdicts.json"
    : `${answersRel}.verdicts.json`;
}

const literalQuote = (text: string, quote: string): boolean => {
  const span = quote.trim();
  return span !== "" && text.includes(span);
};

/** A recorded open answer belongs to the question it was written for, not to a regenerated one. */
function openAnswersAnswerQuiz(recorded: AnswerFile | undefined, questions: Question[], partial: boolean): boolean {
  if (!recorded?.openAnswers || Object.keys(recorded.answers).length > 0) return false;
  const stored = recorded.openAnswers;
  if (!Object.keys(stored).length) return false;
  const byId = new Map(questions.map((q) => [q.id, q]));
  if (Object.keys(stored).some((id) => !byId.has(id))) return false;
  if (!partial && recorded.quiz !== quizFingerprint(questions)) return false;
  return Object.entries(stored).every(([id]) => recorded.openQuiz?.[id] === quizFingerprint([byId.get(id)!]));
}

function openVerdictEntries(dir: string, answersFile: string): Record<string, unknown> {
  try {
    const verdictFile = openVerdictRel(answersFile);
    const doc = readRecord(isAbsolute(verdictFile) ? verdictFile : join(dir, verdictFile));
    return isRecord(doc?.verdicts) ? doc.verdicts : {};
  } catch { return {}; }
}

/** A diagnosis round opens only after the previous round has answers and the tutor's verdicts. */
function visibleDiagnosisQuestions(dir: string, questions: Question[], answersFile: string): Question[] {
  if (!questions.some((question) => question.open)) return questions;
  const recorded = readAnswers(answersFile);
  const answers = recorded?.openAnswers ?? {};
  const verdicts = openVerdictEntries(dir, answersFile);
  const rounds = new Map<number, Question[]>();
  for (const question of questions) {
    const round = question.round ?? 1;
    rounds.set(round, [...(rounds.get(round) ?? []), question]);
  }
  let visible = 1;
  for (let round = 2; rounds.has(round); round += 1) {
    const previous = rounds.get(round - 1) ?? [];
    if (!previous.length || !previous.every((question) => Boolean(answers[question.id]) && isRecord(verdicts[question.id]))) break;
    visible = round;
  }
  return questions.filter((question) => (question.round ?? 1) <= visible);
}

/** The studio reads the same verdict view the reader does, without serving the rubric itself. */
export function openFeedbackForAssessment(dir: string, part: string): OpenFeedback[] {
  if (part === FINAL_QUIZ) {
    const final = readOpenFinalQuestions(dir);
    return final ? readOpenFeedback(dir, join(dir, "cuestionario-final.answers.json"), final) : [];
  }
  const diagnosis = part === DIAGNOSIS;
  const questionsFile = diagnosis ? join(dir, "quiz.json") : join(dir, "mini-quiz", `${part}.json`);
  const answersFile = diagnosis ? join(dir, "quiz.answers.json") : join(dir, "mini-quiz", `${part}.answers.json`);
  const all = readQuestions(questionsFile);
  const questions = diagnosis && all ? visibleDiagnosisQuestions(dir, all, answersFile) : all;
  return questions ? readOpenFeedback(dir, answersFile, questions) : [];
}

function openCalibration(confidence: string | undefined, verdict: OpenVerdict): string {
  if (!confidence) return "unknown";
  if (confidence === "seguro") return verdict === "correct" ? "aligned" : "overconfident";
  if (confidence === "adivine") return verdict === "correct" || verdict === "partial" ? "underconfident" : "aligned";
  return verdict === "correct" ? "underconfident" : "aligned";
}

/** Only literal tutor words that cannot name a private rubric or key reach the learner. */
function safeLearnerText(value: unknown, question: Question): string {
  if (typeof value !== "string") return "";
  const text = value.replace(/\s+/g, " ").trim().slice(0, 240);
  if (!text) return "";
  const secrets = [...question.open!.criteria.map((criterion) => criterion.rubric), question.answer]
    .map((secret) => secret.replace(/\s+/g, " ").trim())
    .filter((secret) => secret.length > 8);
  const lower = text.toLowerCase();
  if (secrets.some((secret) => lower.includes(secret.toLowerCase()))) return "";
  return text;
}

function openTeachingView(raw: unknown, answer: OpenAnswer, text: string, question: Question): OpenTeachingFeedback | undefined {
  if (!isRecord(raw)) return undefined;
  const errorType = typeof raw.errorType === "string" && OPEN_ERROR_TYPES.has(raw.errorType) ? raw.errorType : "";
  const evidence = typeof raw.evidence === "string" && literalQuote(text, raw.evidence) ? raw.evidence.trim() : "";
  const action = typeof raw.action === "string" && OPEN_ACTIONS.has(raw.action) ? raw.action : "";
  if (!action || (errorType && !evidence)) return undefined;
  return {
    errorType, evidence, action,
    rationale: safeLearnerText(raw.rationale, question),
    next: safeLearnerText(raw.next, question),
  };
}

function openNext(verdict: OpenVerdict, criteria: OpenCriterionFeedback[], concepts: Record<string, string>, teaching?: OpenTeachingFeedback): string {
  if (verdict === "pending") return "El tutor todavía está revisando tu respuesta.";
  if (teaching?.next) return teaching.next;
  if (teaching?.action === "prerequisite-review") return "Repasa la base que falta y vuelve a intentarlo con tus palabras.";
  if (teaching?.action === "corrective-explanation") return "Contrasta tu respuesta con un contraejemplo y corrigela.";
  if (teaching?.action === "guided-practice") return "Practica otro caso con la misma idea y explica cada paso.";
  if (teaching?.action === "transfer-work") return "Lleva la idea a un caso nuevo y explica qué cambia.";
  if (teaching?.action === "advance") return "Retoma esta idea en un caso nuevo para hacerla tuya.";
  if (verdict === "correct") return "Retoma esta idea en un caso nuevo para hacerla tuya.";
  if (verdict === "no-evidence") return "Empieza por lo que la pregunta pide y escribe aunque sea una primera hipótesis.";
  const missing = criteria.filter((c) => !c.met).map((c) => c.id);
  const gap = Object.entries(concepts).filter(([, state]) => state === "laguna" || state === "dudoso").map(([code]) => code);
  const target = missing.length ? `Revisa el criterio ${missing.join(", ")}` : gap.length ? `Repasa ${gap.join(", ")}` : "Revisa tu explicación";
  return verdict === "incorrect" ? `${target} y vuelve a responder con un ejemplo concreto.` : `${target} y añade lo que falta con tus palabras.`;
}

/**
 * The learner-facing view of the tutor's derived verdict. Nothing here carries a rubric or a key: only
 * the verdict, the literal spans the tutor quoted, and one next step. Absent or untrustworthy verdicts
 * stay pending rather than being guessed from a runner result or a confidence choice.
 */
export function readOpenFeedback(dir: string, answersFile: string, questions: Question[]): OpenFeedback[] {
  const recorded = readAnswers(answersFile);
  if (!openAnswersAnswerQuiz(recorded, questions, true)) return [];
  const answers = recorded!.openAnswers!;
  let doc: Record<string, unknown> | undefined;
  const verdictFile = openVerdictRel(answersFile);
  try { doc = readRecord(isAbsolute(verdictFile) ? verdictFile : join(dir, verdictFile)); } catch { doc = undefined; }
  const verdicts = isRecord(doc?.verdicts) ? doc.verdicts : {};
  return questions.filter((q) => answers[q.id] && recorded!.openQuiz?.[q.id] === quizFingerprint([q])).map((q) => {
    const answer = answers[q.id];
    const text = answer.noEvidence ? "No sé todavía" : `${answer.text ?? ""}\n${answer.code ?? ""}\n${answer.explanation ?? ""}`;
    const raw = verdicts[q.id];
    const entry = isRecord(raw) ? raw : undefined;
    const verdict: OpenVerdict = entry && (OPEN_VERDICTS as readonly string[]).includes(String(entry.verdict)) &&
      literalQuote(text, String(entry.evidence ?? "")) ? entry.verdict as OpenVerdict : "pending";
    const criteria: OpenCriterionFeedback[] = [];
    if (verdict !== "pending" && isRecord(entry!.criteria)) {
      for (const cr of q.open!.criteria) {
        const result = entry!.criteria[cr.id];
        if (!isRecord(result) || typeof result.met !== "boolean" || !literalQuote(text, String(result.evidence ?? ""))) continue;
        criteria.push({ id: cr.id, met: result.met, evidence: String(result.evidence).trim() });
      }
    }
    const concepts: Record<string, string> = {};
    if (verdict !== "pending" && isRecord(entry!.concepts)) {
      for (const [code, state] of Object.entries(entry!.concepts)) {
        if (q.open!.concepts.includes(code) && typeof state === "string" && OPEN_STATES.has(state)) concepts[code] = state;
      }
    }
    const teaching = verdict !== "pending" ? openTeachingView(entry!.teaching, answer, text, q) : undefined;
    const explanation = verdict !== "pending" && isRecord(entry!.explanation) &&
      typeof entry!.explanation.verdict === "string" && literalQuote(answer.explanation ?? "", String(entry!.explanation.evidence ?? ""))
      ? { verdict: String(entry!.explanation.verdict), evidence: String(entry!.explanation.evidence).trim() }
      : null;
    let executable: OpenFeedback["executable"] = null;
    if (answer.submission) {
      const contained = resolveContained(dir, join(dir, answer.submission));
      if (contained.ok) {
        try {
          const run = readRecord(contained.targetReal);
          if (run && run.codigo === answer.code && Number.isInteger(run.aprobados) && Number.isInteger(run.total)) {
            executable = { saved: answer.submission, aprobados: Number(run.aprobados), total: Number(run.total), ...(typeof run.aviso === "string" ? { aviso: run.aviso } : {}) };
          }
        } catch { /* a damaged submission is not evidence of a result */ }
      }
    }
    return {
      id: q.id, verdict, evidence: verdict === "pending" ? "" : String(entry!.evidence).trim(), criteria, ...(Object.keys(concepts).length ? { concepts } : {}),
      ...(q.open!.kind === "code" ? { explanation, executable } : {}),
      ...(teaching ? { teaching } : {}), confidence: answer.confidence, calibration: openCalibration(answer.confidence, verdict),
      next: openNext(verdict, criteria, concepts, teaching),
    };
  });
}

/**
 * An inline checkpoint (`<lk-quick-quiz>`) as the tutor wrote it (#276). Its key and its explanation stay with the
 * bridge: the page gets the question and its options in the learner's order, and the answer is graded on the server.
 */
interface QuickCheckpoint {
  id: string;
  punto: string;
  categoria: string;
  pregunta: string;
  opciones: Record<string, string>;
  correcta: string;
  explicacion?: string;
}

/** A checkpoint read as a question, so the quiz's own shuffle and grading answer it too (#272, #276). */
const asQuestion = (c: QuickCheckpoint): Question => ({ id: c.id, enunciado: c.pregunta, options: c.opciones, answer: c.correcta });

const CHECKPOINT_LETTER = /^[A-E]$/;

/** The options a checkpoint offers, A to E: a letter outside that range is not one a learner can pick. */
const checkpointOptions = (raw: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(raw)
      .filter((entry): entry is [string, string] => CHECKPOINT_LETTER.test(entry[0]) && typeof entry[1] === "string")
      .sort(([a], [b]) => a.localeCompare(b)),
  );

/** The attributes of an `<lk-quick-quiz>` tag, read the way the element reads them. */
function tagAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of tag.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[match[1]!.toLowerCase()] = match[2] ?? match[3] ?? "";
  return attrs;
}

/** A checkpoint the tutor wrote, or undefined when the payload is not one the page can grade. */
function readCheckpoint(spec: unknown, id: string, attrs: Record<string, string>): QuickCheckpoint | undefined {
  if (!isRecord(spec)) return undefined;
  const pregunta = typeof spec.pregunta === "string" ? spec.pregunta : typeof spec.enunciado === "string" ? spec.enunciado : "";
  const opciones = checkpointOptions(isRecord(spec.opciones) ? spec.opciones : isRecord(spec.options) ? spec.options : {});
  const correcta = (typeof spec.correcta === "string" ? spec.correcta : typeof spec.correct === "string" ? spec.correct : typeof spec.answer === "string" ? spec.answer : "").toUpperCase();
  if (pregunta.trim() === "" || !(correcta in opciones)) return undefined;
  const explicacion = typeof spec.explicacion === "string" ? spec.explicacion : typeof spec.explanation === "string" ? spec.explanation : undefined;
  const categoria = attrs.categoria || attrs.category || attrs.tag || (typeof spec.categoria === "string" ? spec.categoria : "") || "conceptual";
  return {
    id: typeof spec.id === "string" && spec.id.trim() !== "" ? spec.id : id,
    punto: attrs.point || (typeof spec.punto === "string" ? spec.punto : ""),
    categoria,
    pregunta,
    opciones,
    correcta,
    ...(explicacion === undefined ? {} : { explicacion }),
  };
}

/** One `<lk-quick-quiz>` element and the JSON payload its page parses. */
const QUICK_QUIZ = /(<lk-quick-quiz\b[^>]*>)(\s*<script type="application\/json">)([\s\S]*?)(<\/script>\s*<\/lk-quick-quiz>)/gi;

/** The checkpoint as the page receives it: no key, no explanation, options in the learner's own order (#276). */
const publicCheckpoint = (c: QuickCheckpoint, order: string[]) => ({
  id: c.id,
  pregunta: c.pregunta,
  opciones: shownOptions(asQuestion(c), order),
});

/**
 * Each checkpoint of a page, drawn for the learner: its key and its explanation are taken out and its options are
 * shuffled with the quiz's own scheme (#272); a checkpoint the tutor left without an id gets one, so the answer can
 * be graded from the page it came from (#276). A payload that cannot be graded is served as written.
 */
function rewriteQuickQuizzes(text: string, orderFor: (q: Question) => string[], counter: { n: number }): string {
  return text.replace(QUICK_QUIZ, (whole, tag: string, open: string, body: string, close: string) => {
    let spec: unknown;
    try {
      spec = JSON.parse(body);
    } catch {
      return whole;
    }
    counter.n += 1;
    const checkpoint = readCheckpoint(spec, `qq-${counter.n}`, tagAttributes(tag));
    if (!checkpoint) return whole;
    const json = JSON.stringify(publicCheckpoint(checkpoint, orderFor(asQuestion(checkpoint)))).replace(/</g, "\\u003c");
    return `${tag}${open}${json}${close}`;
  });
}

/** A served note or tutor page: its checkpoints drawn without their keys (#276). */
const withoutQuickKeys = (markdown: string, orderFor: (q: Question) => string[]): string =>
  rewriteQuickQuizzes(markdown, orderFor, { n: 0 });

/** Every checkpoint a served page carries, by the id its element answers under (#276). */
function pageCheckpoints(text: string): Map<string, QuickCheckpoint> {
  const found = new Map<string, QuickCheckpoint>();
  let n = 0;
  for (const match of text.matchAll(QUICK_QUIZ)) {
    n += 1;
    let spec: unknown;
    try {
      spec = JSON.parse(match[3]!);
    } catch {
      continue;
    }
    const checkpoint = readCheckpoint(spec, `qq-${n}`, tagAttributes(match[1]!));
    if (checkpoint) found.set(checkpoint.id, checkpoint);
  }
  return found;
}

/** `explicaciones/Parte N - <slug>.html`: the page the tutor wrote beside a part's note. It is served only when it measures as its note (#265). */
function richPage(topicDir: string, plan: { parts: PlanPart[] }, partId: string): string | undefined {
  const index = plan.parts.findIndex((p) => p.id === partId);
  if (index < 0) return undefined;
  const file = join(topicDir, "explicaciones", `Parte ${index + 1} - ${plan.parts[index].slug}.html`);
  return existsSync(file) ? file : undefined;
}

const FIGURA = /<(lk-[a-z][a-z-]*)\b[^>]*>[\s\S]*?<\/\1>/g;

/**
 * A page the tutor wrote can stand for its note only when it passes the same gates, carries every figure
 * the note draws (the same block, whitespace aside) and, for a part with a mini-quiz, the interactive quiz.
 */
async function richPageServes(rich: string, pageBytes: Buffer, note: string, hasQuiz: boolean, gateOptions: GateVerdictOptions): Promise<boolean> {
  const page = pageBytes.toString("utf8");
  const squash = (value: string) => value.replace(/\s+/g, "");
  const kept = squash(page);
  if (![...readFileSync(note, "utf8").matchAll(FIGURA)].every((match) => kept.includes(squash(match[0])))) return false;
  if (hasQuiz && !/<lk-quiz[\s>]/.test(page)) return false;
  return getGateVerdict(rich, pageBytes, gateOptions);
}

/** The mini-quiz is drawn once, as the interactive quiz: the note's own numbered list is left out (#265). */
const withoutMiniQuiz = (markdown: string) => markdown.replace(/^##\s*Mini-quiz\s*$[\s\S]*?(?=^##\s|(?![\s\S]))/gmi, "");

const partVideo = (plan: { parts: PlanPart[] }, partId: string) => {
  const index = plan.parts.findIndex((p) => p.id === partId);
  return `explicaciones/adjuntos/Parte ${index + 1} - ${plan.parts[index].slug}.mp4`;
};

/** The video a part node owns: the rendered file when it exists, a button when it does not. */
function partVideoInfo(topicDir: string, plan: { parts: PlanPart[] }, partId: string) {
  const file = partVideo(plan, partId);
  let exists = false;
  try {
    // A directory with the video's name is not a video the route can serve.
    exists = statSync(join(topicDir, file)).isFile();
  } catch {
    exists = false;
  }
  return { src: file, exists };
}

/** The four ways a part can be told, in the order the page offers them. */
const AUDIO_STYLES = ["debate", "entrevista", "charla", "formal"] as const;
type AudioStyle = (typeof AUDIO_STYLES)[number];

const isAudioStyle = (value: unknown): value is AudioStyle =>
  typeof value === "string" && (AUDIO_STYLES as readonly string[]).includes(value);

/** `explicaciones/adjuntos/audio/Parte N - <slug> - <style>.m4a`: one part, one style. */
const audioFile = (plan: { parts: PlanPart[] }, partId: string, style: string) => {
  const index = plan.parts.findIndex((p) => p.id === partId);
  return `explicaciones/adjuntos/audio/Parte ${index + 1} - ${plan.parts[index].slug} - ${style}.m4a`;
};

/**
 * The audio a part node owns: one entry per style, so the page can play what
 * exists, offer the download, and ask for what does not — without either side
 * inventing a file name the other has to guess.
 */
function partAudioInfo(topicDir: string, plan: { parts: PlanPart[] }, partId: string) {
  return {
    // The page resolves these against its own directory, and the bridge serves
    // files under `file/`: the base names that route, like `video` does.
    base: "file/explicaciones/adjuntos/audio/",
    styles: AUDIO_STYLES.map((style) => {
      const file = audioFile(plan, partId, style);
      let exists = false;
      try {
        // A directory with the audio's name is not a file the route can serve.
        exists = statSync(join(topicDir, file)).isFile();
      } catch {
        exists = false;
      }
      const name = file.slice(file.lastIndexOf("/") + 1);
      const srt = name.replace(/\.m4a$/, ".srt");
      let srtExists = false;
      try {
        srtExists = statSync(join(topicDir, file.replace(/\.m4a$/, ".srt"))).isFile();
      } catch {
        srtExists = false;
      }
      return { style, name, exists, srt, srtExists };
    }),
  };
}

/**
 * Every node owes one video control. A rich page keeps its `<lk-video>`; a page
 * that forgot it gets one after <body>, and the kit assets when it never loaded
 * them, so the button exists even when the author did not know the component.
 */
function injectHeadLast(html: string, content: string): string {
  return /<\/head\s*>/i.test(html) ? html.replace(/<\/head\s*>/i, () => content + "</head>") : html + content;
}

function ensureNodeMedia(html: string, token: string): string {
  let out = html;
  const kitCss = `<link rel="stylesheet" href="/${token}/kit/kit.css">`;
  const stageCss = `<link rel="stylesheet" href="/${token}/kit/stage.css">`;
  const kitJs = `<script src="/${token}/kit/question.js" defer></script><script src="/${token}/kit/code-field.js" defer></script><script src="/${token}/kit/kit.js" defer></script>`;
  const stageJs = `<script src="/${token}/kit/stage.js" defer></script>`;
  // A mention inside a comment is not a loaded asset: only real markup counts.
  const withoutComments = out.replace(/<!--[\s\S]*?-->/g, "");
  // A string inside a page script is not a loaded asset either, but keep the
  // <script src> opening tag: that is how a real kit asset is loaded.
  const markup = withoutComments.replace(/(<script\b[^>]*>)[\s\S]*?(<\/script\s*>)/gi, "$1$2");
  // Appended, never prepended: the bridge config stays the first script in head.
  if (!/kit\.js/i.test(markup)) out = injectHeadLast(out, kitCss + stageCss + kitJs + stageJs);
  else {
    if (!/kit\.css/i.test(markup)) out = injectHeadLast(out, kitCss);
    if (!/stage\.css/i.test(markup)) out = injectHeadLast(out, stageCss);
    if (!/stage\.js/i.test(markup)) out = injectHeadLast(out, stageJs);
  }
  // A control inside a comment or a page script does not render either.
  const visible = out.replace(/<!--[\s\S]*?-->/g, "").replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  // The part owns its media, so the control closes the article: inside <main> it
  // inherits the measure and the title order, and only a page without one keeps
  // the old <body> placement (which spread the control across the window).
  const addControl = (html: string, control: string) => {
    const end = html.toLowerCase().lastIndexOf("</main");
    if (end > 0) return html.slice(0, end) + control + html.slice(end);
    return /<body[^>]*>/i.test(html) ? html.replace(/<body[^>]*>/i, (body) => body + control) : control + html;
  };
  if (!/<lk-video[\s/>]/i.test(visible)) out = addControl(out, "<lk-video></lk-video>");
  if (!/<lk-audio[\s/>]/i.test(visible)) out = addControl(out, "<lk-audio></lk-audio>");
  return out;
}

/** Writes `script` first in <head>, or at the start of a page without one. */
const injectFirst = (html: string, script: string) =>
  /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (head) => head + script) : script + html;

function partNote(topicDir: string, plan: { parts: PlanPart[] }, partId: string): string | undefined {
  const index = plan.parts.findIndex((p) => p.id === partId);
  if (index < 0) return undefined;
  const dir = join(topicDir, "explicaciones");
  const exact = join(dir, `Parte ${index + 1} - ${plan.parts[index].slug}.md`);
  if (existsSync(exact)) return exact;
  if (!existsSync(dir)) return undefined;
  const suffix = ` - ${plan.parts[index].slug}.md`;
  const found = readdirSync(dir).find((name) => name.startsWith("Parte ") && name.endsWith(suffix));
  return found ? join(dir, found) : undefined;
}

function findByName(dir: string, name: string, depth: number): string | undefined {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return undefined;
  }
  const hit = entries.find((e) => e.isFile() && e.name === name);
  if (hit) return join(dir, hit.name);
  if (depth === 0) return undefined;
  for (const entry of entries) {
    if (entry.isDirectory() && !entry.name.startsWith(".")) {
      const nested = findByName(join(dir, entry.name), name, depth - 1);
      if (nested) return nested;
    }
  }
  return undefined;
}

const fileUrl = (topicDir: string, file: string) =>
  `file/${relative(topicDir, file).split(sep).map(encodeURIComponent).join("/")}`;

/**
 * Payloads the reader will parse or show verbatim: a walkthrough scene carries arrays
 * like rows":[["7"]] and a fenced sample shows the format as-is. The wikilink rewrite
 * must never reach them, or the deck dies inside the reader with an invalid-JSON error.
 */
const PROTECTED_PAYLOADS = /(<script type="application\/json">[\s\S]*?<\/script>|^```[^\n]*\n[\s\S]*?^```)/gm;

/** Obsidian-only syntax (frontmatter, ![[embeds]], [[links]]) to portable Markdown/HTML. */
export function obsidianToMarkdown(markdown: string, topicDir: string): string {
  const kept: string[] = [];
  const body = markdown
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .replace(PROTECTED_PAYLOADS, (block) => `\u0000${kept.push(block) - 1}\u0000`);
  return body
    .replace(/!\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g, (_m, rawName: string) => {
      const name = rawName.trim();
      const file = findByName(topicDir, name, EMBED_SEARCH_DEPTH);
      if (!file) return `*${name} (no encontrado)*`;
      const src = fileUrl(topicDir, file);
      const ext = extname(name).toLowerCase();
      if (VIDEO.has(ext)) return `<video controls preload="metadata" src="${src}"></video>`;
      if (AUDIO.has(ext)) return `<audio controls src="${src}"></audio>`;
      if (IMAGE.has(ext)) return `<img alt="${name.replace(/"/g, "&quot;")}" src="${src}">`;
      return `*${name}*`;
    })
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target: string, alias?: string) => (alias ?? target).trim())
    .replace(/\u0000(\d+)\u0000/g, (_m, index: string) => kept[Number(index)]!);
}

/** A demo page under explicaciones/demos/: the one kind of topic file that carries the height reporter (#338). */
const isDemoPage = (segments: string[]) =>
  segments.length === 3 && segments[0] === "explicaciones" && segments[1] === "demos" && extname(segments[2]).toLowerCase() === ".html";

function partDemos(topicDir: string, partId: string): string[] {
  const dir = join(topicDir, "explicaciones", "demos");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.startsWith(`${partId}-`) && name.endsWith(".html"))
    .sort()
    .map((name) => `file/explicaciones/demos/${name}`);
}

/** Deleted notes leave the library but never the vault: they wait in `.papelera/`, restorable by hand. */
const TRASH_DIR = ".papelera";
/** Folders the vault needs: a topic is a content folder, never the trash or the quick notes. */
const RESERVED_DIRS = new Set([TRASH_DIR, "rapidos", "audios"]);

/** A trash folder is named after the moment it is created: two backups in the same millisecond must not share one. */
function freshFolder(base: string): string {
  if (!existsSync(base)) return base;
  for (let n = 2; n < 1000; n += 1) {
    const next = `${base}-${n}`;
    if (!existsSync(next)) return next;
  }
  throw new HttpError(500, "the trash has no free folder for this moment");
}

/** Every file a part owns: note, rich page, legacy app, demos, attachments, mini-quiz and its answers. */
function partFiles(topicDir: string, plan: { parts: PlanPart[] }, partId: string): string[] {
  const index = plan.parts.findIndex((p) => p.id === partId);
  if (index < 0) return [];
  const files = [partNote(topicDir, plan, partId), richPage(topicDir, plan, partId)];
  // Retired apps are still cleaned so an older vault can drop them by deleting the part.
  const legacyApp = join(topicDir, "explicaciones", "apps", `${partId}.html`);
  if (existsSync(legacyApp)) files.push(legacyApp);
  const demos = join(topicDir, "explicaciones", "demos");
  if (existsSync(demos)) {
    for (const name of readdirSync(demos)) if (name.startsWith(`${partId}-`) && name.endsWith(".html")) files.push(join(demos, name));
  }
  const attachments = join(topicDir, "explicaciones", "adjuntos");
  if (existsSync(attachments)) {
    const prefix = `Parte ${index + 1} - `;
    for (const name of readdirSync(attachments)) if (name.startsWith(prefix)) files.push(join(attachments, name));
  }
  files.push(join(topicDir, "mini-quiz", `${partId}.json`));
  // The learner's answers belong to the part they answered: a deleted part leaves no answers behind for the
  // next quiz that reuses its id (#416).
  files.push(join(topicDir, "mini-quiz", `${partId}.answers.json`));
  return files.filter((file): file is string => typeof file === "string" && existsSync(file));
}

export type DeleteKind = "topic" | "part" | "quick";

export interface DeleteTarget {
  kind: DeleteKind;
  /** Topic folder for `topic` and `part`. */
  topic?: string;
  /** Part id (`p1`, `p2`, ...) for `part`. */
  part?: string;
  /** Quick note id for `quick`. */
  quick?: string;
}

export interface DeleteResult {
  /** Vault-relative folder holding what was moved, e.g. `.papelera/2026-10-27T18-20-31__part__sql-demo-p1`. */
  trash: string;
  /** Vault-relative paths that moved, in the order they left. */
  moved: string[];
  /** The plan entry removed for a deleted part, so the plan can be rebuilt by hand. */
  removedPart?: string;
}

/** One file the trash may move: inside the vault, never a symlink, never the root itself. */
function trashable(rootReal: string, file: string): string {
  if (lstatSync(file).isSymbolicLink()) throw new HttpError(400, `refusing to move a symbolic link: ${relative(rootReal, file)}`);
  const inside = resolveContained(rootReal, file);
  if (!inside.ok) throw new HttpError(400, inside.reason);
  if (inside.targetReal === rootReal) throw new HttpError(400, "refusing to move the Learnings root");
  return inside.targetReal;
}

export interface RegenerationBackup {
  /** Vault-relative trash folder, or empty when there was nothing written yet. */
  trash: string;
  /** Vault-relative paths that moved. */
  moved: string[];
}

/**
 * Where a regeneration would keep the version it replaces, decided without moving
 * anything: the prompt names this folder, so it must be known before the first write.
 */
export function regenerationTrash(root: string, target: { topic: string; part: string }, now = new Date()): RegenerationBackup {
  const { rootReal, files } = regeneratable(root, target);
  if (files.length === 0) return { trash: "", moved: [] };
  const stamp = now.toISOString().replace(/[:.]/g, "-").replace(/Z$/, "");
  const label = `${target.topic}-${target.part}`.replace(/[^\w.-]/g, "-");
  const trashRel = relative(rootReal, freshFolder(join(rootReal, TRASH_DIR, `${stamp}__regeneracion__${label}`)));
  return { trash: trashRel, moved: files.map((file) => relative(rootReal, file)) };
}

/**
 * The part a regeneration may replace, and the files it rewrites. Never moves anything. The learner's answers
 * are one of them: they answer the quiz that is being replaced, so they are archived with it instead of
 * surviving into a quiz they never saw (#416).
 */
function regeneratable(root: string, target: { topic: string; part: string }) {
  const rootReal = realpathSync(root);
  if (!safeTopic(target.topic) || RESERVED_DIRS.has(target.topic)) throw new HttpError(400, "invalid topic id");
  if (!/^p\d+$/.test(target.part)) throw new HttpError(400, "invalid part id");
  const topicDir = join(rootReal, target.topic);
  // A plan that cannot be read aborts before anything moves.
  const plan = readPlan(topicDir);
  if (!plan) throw new HttpError(404, `topic ${target.topic} has no plan`);
  if (!plan.parts.some((p) => p.id === target.part)) throw new HttpError(404, `part ${target.part} is not in the plan`);
  const files = [
    richPage(topicDir, plan, target.part),
    partNote(topicDir, plan, target.part),
    join(topicDir, "mini-quiz", `${target.part}.json`),
    join(topicDir, "mini-quiz", `${target.part}.answers.json`),
  ].filter((file): file is string => typeof file === "string" && existsSync(file));
  return { rootReal, files };
}

/**
 * A regeneration rewrites the page, the note and the quiz, so those three go to the
 * trash once the studio holds the turn, before the tutor is asked, and the learner's
 * answers travel with the quiz they answer: the previous version can be read again by
 * hand, a moved-away answers file makes the part answerable again, and a move that
 * fails part way — or a regeneration that does not pass — puts back what it moved. The
 * video, the demos and the attachments are not rewritten and stay where they are, and
 * `plan.json` keeps its entry: the part is not deleted, it is replaced.
 */
export function backupPartForRegeneration(
  root: string,
  target: { topic: string; part: string },
  now = new Date(),
  folder?: string,
): RegenerationBackup {
  const { rootReal, files } = regeneratable(root, target);
  if (files.length === 0) return { trash: "", moved: [] };
  const moving = files.map((file) => trashable(rootReal, file));
  const stamp = now.toISOString().replace(/[:.]/g, "-").replace(/Z$/, "");
  const label = `${target.topic}-${target.part}`.replace(/[^\w.-]/g, "-");
  const wanted = folder ?? relative(rootReal, freshFolder(join(rootReal, TRASH_DIR, `${stamp}__regeneracion__${label}`)));
  // The folder does not exist yet, so containment is decided on the path itself: the
  // trash is the only place a backup may land.
  const trashPath = join(rootReal, wanted);
  const guard = relative(rootReal, trashPath);
  const insideTrash = guard === TRASH_DIR || guard.startsWith(`${TRASH_DIR}/`) || guard.startsWith(`${TRASH_DIR}\\`);
  if (!insideTrash || isAbsolute(wanted) || guard.startsWith("..")) throw new HttpError(400, "invalid trash folder");
  const trashRel = relative(rootReal, trashPath);
  const moved: string[] = [];
  const created = !existsSync(trashPath);
  mkdirSync(trashPath, { recursive: true });
  const manifest = () => `${JSON.stringify({ kind: "regeneracion", at: now.toISOString(), topic: target.topic, part: target.part, moved }, null, 2)}\n`;
  // The intent is on disk before the first move, exactly as a deletion does it.
  writeFileSync(join(trashPath, "papelera.json"), manifest());
  try {
    for (const file of moving) {
      const rel = relative(rootReal, file);
      mkdirSync(dirname(join(trashPath, rel)), { recursive: true });
      renameSync(file, join(trashPath, rel));
      moved.push(rel);
    }
  } catch (error) {
    // All or nothing: what already moved goes back, and the folder this call made goes with it, so a failed
    // backup leaves the part where it was and no backup behind (#316).
    for (const rel of moved) renameSync(join(trashPath, rel), join(rootReal, rel));
    if (created) rmSync(trashPath, { recursive: true, force: true });
    throw error;
  }
  writeFileSync(join(trashPath, "papelera.json"), manifest());
  return { trash: trashRel, moved };
}

/**
 * Moves a note out of the library without destroying it: the files land in
 * `.papelera/<stamp>__<kind>__<label>/` keeping their vault-relative paths, and a
 * `papelera.json` manifest records what it was, where it came from and when.
 * Deleting a part also drops its entry from `plan.json` (recorded in the manifest).
 */
export function deleteNote(root: string, target: DeleteTarget, now = new Date()): DeleteResult {
  const rootReal = realpathSync(root);
  const contained = (file: string) => trashable(rootReal, file);

  let label = "";
  let files: string[] = [];
  const detail: Record<string, unknown> = {};
  let plan: { topic: string; parts: PlanPart[] } | undefined;
  let removedPart: PlanPart | undefined;
  if (target.kind === "quick") {
    if (!safeTopic(target.quick)) throw new HttpError(400, "invalid quick note id");
    label = target.quick;
    detail.quick = target.quick;
    const file = join(rootReal, "rapidos", `${target.quick}.md`);
    if (existsSync(file)) files = [file];
  } else if (target.kind === "topic") {
    if (!safeTopic(target.topic) || RESERVED_DIRS.has(target.topic)) throw new HttpError(400, "invalid topic id");
    label = target.topic;
    detail.topic = target.topic;
    const dir = join(rootReal, target.topic);
    if (existsSync(dir)) files = [dir];
  } else if (target.kind === "part") {
    if (!safeTopic(target.topic) || RESERVED_DIRS.has(target.topic)) throw new HttpError(400, "invalid topic id");
    const part = target.part;
    if (typeof part !== "string" || !/^p\d+$/.test(part)) throw new HttpError(400, "invalid part id");
    const topicDir = join(rootReal, target.topic);
    // A malformed plan must abort before anything moves.
    plan = readPlan(topicDir);
    if (!plan) throw new HttpError(404, `topic ${target.topic} has no plan`);
    removedPart = plan.parts.find((p) => p.id === part);
    label = `${target.topic}-${part}`;
    detail.topic = target.topic;
    detail.part = part;
    detail.planPart = removedPart ?? null;
    files = partFiles(topicDir, plan, part);
  } else {
    throw new HttpError(400, "kind must be topic, part or quick");
  }

  const moving = files.map(contained);
  if (moving.length === 0 && !removedPart) throw new HttpError(404, "nothing to delete");

  const stamp = now.toISOString().replace(/[:.]/g, "-").replace(/Z$/, "");
  const trashRel = relative(rootReal, freshFolder(join(rootReal, TRASH_DIR, `${stamp}__${target.kind}__${label.replace(/[^\w.-]/g, "-")}`)));
  const trash = join(rootReal, trashRel);
  const moved: string[] = [];
  const manifest = { kind: target.kind, at: now.toISOString(), ...detail, moved };
  mkdirSync(trash, { recursive: true });
  // The intent is on disk before the first move: nothing can leave untraceable.
  writeFileSync(join(trash, "papelera.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  for (const file of moving) {
    const rel = relative(rootReal, file);
    mkdirSync(dirname(join(trash, rel)), { recursive: true });
    renameSync(file, join(trash, rel));
    moved.push(rel);
  }
  if (plan && removedPart) {
    const file = join(rootReal, target.topic!, "plan.json");
    const record = readRecord(file) ?? {};
    const parts = (Array.isArray(record.parts) ? record.parts : []).filter((p) => !(isRecord(p) && p.id === removedPart!.id));
    writeFileSync(file, `${JSON.stringify({ ...record, parts }, null, 2)}\n`);
  }
  writeFileSync(join(trash, "papelera.json"), `${JSON.stringify({ ...manifest, moved }, null, 2)}\n`);
  return { trash: trashRel, moved, ...(removedPart ? { removedPart: removedPart.id } : {}) };
}

const quote = (text: string) => `"""\n${text.trim()}\n"""`;

const indented = (text: string) => text.trim().replace(/\n/g, "\n    ");

function quizMessage(header: string, saved: string, results: ShownAnswer[], reasoning: Record<string, Reasoning>): string[] {
  const score = results.filter((r) => r.ok).length;
  const lines = [header, `Respuestas y razonamientos guardados en ${saved} (resultado inmediato: ${score}/${results.length}):`];
  for (const r of results) {
    lines.push(`- ${r.id}: ${r.chosen} «${r.chosenText}» ${r.ok ? "✔" : `✘ (correcta: ${r.correct} «${r.correctText}»)`}`);
    const said = thought(reasoning[r.id]);
    if (said) {
      lines.push(`  Pensamiento: ${indented(said)}`);
      if (reasoning[r.id].confianza) lines.push(`  Confianza: ${CONFIDENCE[reasoning[r.id].confianza ?? ""] ?? "-"}`);
    }
  }
  return lines;
}

/** An exercise a part owns: either linked code, or a manual item from `practica/<part>.json`. */
interface PartExercise {
  id: string;
  titulo: string;
  enunciado: string;
  /** A linked code exercise's language: its answer box is a code field (#334). */
  lenguaje?: string;
  entregable?: string;
  solucion?: string;
}

function practicalExercises(dir: string, partId: string, revealSolutions: boolean): PartExercise[] {
  const practicalDir = join(dir, "practica");
  let directory;
  try {
    directory = lstatSync(practicalDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new HttpError(500, `cannot inspect practical exercises: ${practicalDir}`);
  }
  if (!directory.isDirectory() || directory.isSymbolicLink()) {
    throw new HttpError(500, `practical exercise directory must not be a symlink or non-directory: ${practicalDir}`);
  }
  const file = join(practicalDir, `${partId}.json`);
  let bank;
  try {
    bank = lstatSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new HttpError(500, `cannot inspect practical exercise file: ${file}`);
  }
  if (!bank.isFile() || bank.isSymbolicLink()) {
    throw new HttpError(500, `practical exercise file must not be a symlink or non-file: ${file}`);
  }
  const practicalReal = realpathSync(practicalDir);
  const fileReal = realpathSync(file);
  const withinPractice = relative(practicalReal, fileReal);
  if (withinPractice === ".." || withinPractice.startsWith(`..${sep}`) || isAbsolute(withinPractice)) {
    throw new HttpError(500, `practical exercise file resolves outside practica/: ${file}`);
  }
  const doc = readRecord(fileReal);
  if (!doc) return [];
  if (!Array.isArray(doc.exercises)) throw new HttpError(500, `invalid practical exercise file: ${file}`);
  const seen = new Set<string>();
  return doc.exercises.map((value, index) => {
    if (!isRecord(value) || !safeTopic(value.id)) throw new HttpError(500, `${file} exercise ${index + 1} has an unsafe id`);
    if (seen.has(value.id)) throw new HttpError(500, `${file} repeats exercise id ${value.id}`);
    seen.add(value.id);
    const text = (key: "enunciado" | "entregable" | "solucion"): string => {
      const result = value[key];
      if (typeof result !== "string" || !result.trim()) throw new HttpError(500, `${file} exercise ${value.id} has an empty ${key}`);
      return result;
    };
    const solucion = text("solucion");
    return {
      id: `practica/${value.id}`,
      titulo: `Ejercicio práctico ${value.id}`,
      enunciado: text("enunciado"),
      entregable: text("entregable"),
      ...(revealSolutions ? { solucion } : {}),
    };
  });
}

/**
 * The vault's strict reader rejects a language with no runner; the study view must not (#344).
 * Lend it stand-in runners for the languages the exercises teach, so a taught language stays a
 * normal exercise in listings while the real runners map decides whether its answer can run.
 */
function viewRunners(dir: string, runners: Record<string, Runner>): Record<string, Runner> {
  const all = { ...runners };
  const codigo = join(dir, "codigo");
  if (!existsSync(codigo)) return all;
  for (const entry of readdirSync(codigo, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    try {
      const raw: unknown = JSON.parse(readFileSync(exerciseFile(dir, entry.name), "utf8"));
      if (raw === null || typeof raw !== "object" || Array.isArray(raw)) continue;
      const language = (raw as Record<string, unknown>).lenguaje;
      if (typeof language === "string" && language && !Object.hasOwn(all, language)) {
        // A listing-only stand-in: never executed, never claimed as runnable here.
        all[language] = { image: "unavailable:no-runner", file: "main.txt", run: "true" };
      }
    } catch {
      // A malformed exercise is left to the vault's own listing, which names the bad field.
    }
  }
  return all;
}

const exerciseNotice = (language: string) =>
  `No se puede ejecutar aquí: este estudio no tiene un ejecutor configurado para «${language}». Tu respuesta se guarda y se envía al tutor igualmente.`;

/** A named seed is read inside the honest-run guard: an authoring mistake is never a 500. */
function readSeed(workDir: string, name: string): string {
  try {
    return readFileSync(join(workDir, name), "utf8");
  } catch (error) {
    throw new CodeRunError(`setupFile ${name} is missing or unreadable: ${(error as Error).message}`);
  }
}

const failedRunNotice = (language: string, error: unknown, runners: Record<string, Runner>) => {
  const detail =
    error instanceof DockerDaemonError ? "Docker no está en marcha en este equipo."
      : error instanceof ImageMissingError ? `la imagen ${runners[language]?.image ?? "configurada"} no está instalada en este equipo.`
        : error instanceof CodeRunError ? error.message
          : "el ejecutor no está disponible en este equipo.";
  return `No se puede ejecutar aquí: ${detail} Tu respuesta se guarda y se envía al tutor igualmente.`;
};

/** Listing for the learner: an error item carries neither flag, an unrunnable one carries `ejecutable: false` and its quiet notice. */
type ViewExercise = {
  id: string; titulo: string; lenguaje: string; parte?: string; entregas: number; mejor: string | null; error?: string;
  ejecutable?: boolean; aviso?: string;
};
function viewExercises(dir: string, runners: Record<string, Runner>): ViewExercise[] {
  return listExercises(dir, viewRunners(dir, runners)).map((item) => {
    if (item.error || !item.lenguaje) return item;
    const ejecutable = Object.hasOwn(runners, item.lenguaje);
    // No tests were graded, so 0/0 is not a score worth showing in a listing (#344).
    return { ...item, ...(item.mejor === "0/0" ? { mejor: "sin ejecución" } : {}), ejecutable, ...(ejecutable ? {} : { aviso: exerciseNotice(item.lenguaje) }) };
  });
}

/** The part's code exercises, followed by its practical exercises, in the vault's declared order. */
function partExercises(dir: string, partId: string, runners: Record<string, Runner>, revealSolutions = false): PartExercise[] {
  const code = viewExercises(dir, runners)
    .filter((e) => e.parte === partId)
    .map(({ id }) => {
      const ex = readExercise(exerciseFile(dir, id), viewRunners(dir, runners));
      return { id, titulo: ex.titulo, enunciado: ex.enunciado, lenguaje: ex.lenguaje };
    });
  return [...code, ...practicalExercises(dir, partId, revealSolutions)];
}

/**
 * Answers to the part's exercises, keyed by exercise id. A blank box is no answer; a name that is not
 * one of the part's exercises, or a value that is not text, refuses the whole submission.
 */
function exerciseAnswers(raw: unknown, declared: PartExercise[]): Record<string, string> {
  if (raw === undefined || raw === null) return {};
  if (!isRecord(raw)) throw new HttpError(400, "exercises must be an object of answers by exercise id");
  const known = new Set(declared.map((ex) => ex.id));
  const answers: Record<string, string> = {};
  for (const [id, text] of Object.entries(raw)) {
    if (!known.has(id)) throw new HttpError(400, `unknown exercise id: ${id}`);
    if (typeof text !== "string" || text.length > MAX_TEXT_CHARS) {
      throw new HttpError(400, `exercise ${id} must be text of at most ${MAX_TEXT_CHARS} characters`);
    }
    if (text.trim()) answers[id] = text.trim();
  }
  return answers;
}

/** Each answered exercise is labelled with the number the reader shows, its title and its statement. */
function exerciseMessage(declared: PartExercise[], answers: Record<string, string>): string[] {
  const answered = declared.flatMap((ex, index) => (Object.hasOwn(answers, ex.id) ? [{ ex, number: index + 1 }] : []));
  if (answered.length === 0) return [];
  return [
    "",
    "Ejercicios:",
    ...answered.flatMap(({ ex, number }) => [
      `${number}. ${ex.titulo} (${ex.id}): ${indented(ex.enunciado)}`,
      ...(ex.entregable ? [`Entregable: ${indented(ex.entregable)}`] : []),
      quote(answers[ex.id]),
    ]),
  ];
}

/** Atomic write: a reader sees either no file or the whole file. */
function writeAtomic(file: string, bytes: string | Buffer): void {
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  writeFileSync(tmp, bytes);
  renameSync(tmp, file);
}

function writeAnswers(file: string, record: AnswerFile | AudioAnswers): void {
  writeAtomic(file, `${JSON.stringify(record, null, 2)}\n`);
}

/**
 * The answers are stored first so the tutor's message can quote them, and put back when the message
 * never left: a failed delivery must leave the retry possible and nothing duplicated.
 */
async function storeAndDeliver(file: string, record: AudioAnswers, text: string, deliver: (message: string) => Promise<void>): Promise<void> {
  const previous = existsSync(file) ? readFileSync(file) : undefined;
  writeAnswers(file, record);
  try {
    await deliver(text);
  } catch (error) {
    // No file before means no file after: whatever this request stored is what would refuse the retry.
    if (previous === undefined) rmSync(file, { force: true });
    else writeAtomic(file, previous);
    throw error;
  }
}

const audioWords = (text: string) => text.replace(/\s+/g, " ").trim();
const audioQuoted = (said: string, evidence: string) => {
  const quote_ = audioWords(evidence);
  return quote_ !== "" && audioWords(said).includes(quote_);
};
/** The verbatim rules a session must satisfy; the refusal names the one it broke. */
function audioId(value: unknown, rule: string): string {
  if (typeof value !== "string" || !AUDIO_ID.test(value)) throw new HttpError(400, rule);
  return value;
}
function audioText(value: unknown, rule: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new HttpError(400, rule);
  return value;
}

/**
 * The learner's pair of voices, optional because a session written before the choice had a home in data
 * carries none. Shape only: whether a name exists is the audio engine's rule, not the bridge's.
 */
function readVoces(raw: unknown): AudioVoces | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isRecord(raw)) throw new HttpError(400, "session voces must be an object with the two speakers A and B");
  if (Object.keys(raw).length !== 2 || !Object.hasOwn(raw, "A") || !Object.hasOwn(raw, "B")) {
    throw new HttpError(400, "session voces must name exactly the speakers A and B");
  }
  const A = audioText(raw.A, "session voces A must be a non-empty string");
  const B = audioText(raw.B, "session voces B must be a non-empty string");
  if (A === B) throw new HttpError(400, "session voces must be two different voices");
  return { A, B };
}

function readAudioSession(dir: string): AudioSesion {
  const file = join(dir, "sesion.json");
  const doc = readRecord(file);
  if (!doc) throw new HttpError(404, `audio session has no sesion.json: ${file}`);
  const titulo = audioText(doc.titulo, "session titulo must be a non-empty string");
  const voces = readVoces(doc.voces);
  if (!Array.isArray(doc.bloques) || doc.bloques.length < 1 || doc.bloques.length > 6) {
    throw new HttpError(400, "a session has 1 to 6 blocks (S7)");
  }
  const ids = new Set<string>();
  const unique = (id: string) => {
    if (ids.has(id)) throw new HttpError(400, `ids and codes must be unique in the session: ${id}`);
    ids.add(id);
  };
  const bloques = doc.bloques.map((raw) => {
    if (!isRecord(raw)) throw new HttpError(400, "each block needs id, titulo, conceptos, preguntas and consigna");
    const id = audioId(raw.id, "block ids must match ^[a-z0-9][a-z0-9-]{0,39}$");
    unique(id);
    const titulo = audioText(raw.titulo, `block ${id} titulo must be a non-empty string`);
    if (!Array.isArray(raw.conceptos) || raw.conceptos.length < 1 || raw.conceptos.length > 4) {
      throw new HttpError(400, `block ${id} has 1 to 4 concepts (S7)`);
    }
    const conceptos = raw.conceptos.map((value) => {
      if (!isRecord(value)) throw new HttpError(400, `block ${id} has a concept that is not an object`);
      const codigo = audioId(value.codigo, "concept codes must match ^[a-z0-9][a-z0-9-]{0,39}$");
      unique(codigo);
      return { codigo, nombre: audioText(value.nombre, `concept ${codigo} nombre must be a non-empty string`) };
    });
    const codes = new Set(conceptos.map((concepto) => concepto.codigo));
    if (!Array.isArray(raw.preguntas) || raw.preguntas.length < 1 || raw.preguntas.length > 3) {
      throw new HttpError(400, `block ${id} has 1 to 3 opening questions (S7)`);
    }
    const preguntas = raw.preguntas.map((value) => {
      if (!isRecord(value)) throw new HttpError(400, `block ${id} has a question that is not an object`);
      const preguntaId = audioId(value.id, "question ids must match ^[a-z0-9][a-z0-9-]{0,39}$");
      unique(preguntaId);
      const enunciado = audioText(value.enunciado, `question ${preguntaId} enunciado must be a non-empty string`);
      if (!Array.isArray(value.conceptos) || value.conceptos.length === 0 ||
          value.conceptos.some((code) => typeof code !== "string" || !codes.has(code))) {
        throw new HttpError(400, `question ${preguntaId} concepts must be a non-empty subset of the block's concepts`);
      }
      return { id: preguntaId, enunciado, conceptos: value.conceptos as string[] };
    });
    const named = new Set(preguntas.flatMap((pregunta) => pregunta.conceptos));
    if (conceptos.some((concepto) => !named.has(concepto.codigo))) {
      throw new HttpError(400, `every concept of block ${id} must be named by at least one question`);
    }
    const desarrollo = raw.desarrollo === undefined ? undefined : readDesarrollo(id, raw.desarrollo, codes, unique);
    return {
      id, titulo, conceptos, preguntas, ...(desarrollo ? { desarrollo } : {}),
      consigna: audioText(raw.consigna, `block ${id} consigna must be a non-empty string`),
    };
  });
  return { titulo, ...(voces ? { voces } : {}), bloques };
}

/** The open development questions of a block: one per concept is the point, never an option. */
function readDesarrollo(blockId: string, raw: unknown, codes: Set<string>, unique: (id: string) => void): AudioDesarrollo[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 4) {
    throw new HttpError(400, `block ${blockId} has 1 to 4 desarrollo questions`);
  }
  const desarrollo = raw.map((value) => {
    if (!isRecord(value)) throw new HttpError(400, `block ${blockId} has a desarrollo question that is not an object`);
    const id = audioId(value.id, "desarrollo question ids must match ^[a-z0-9][a-z0-9-]{0,39}$");
    unique(id);
    const enunciado = audioText(value.enunciado, `desarrollo question ${id} enunciado must be a non-empty string`);
    if (!Array.isArray(value.conceptos) || value.conceptos.length === 0 ||
        value.conceptos.some((code) => typeof code !== "string" || !codes.has(code))) {
      throw new HttpError(400, `desarrollo question ${id} concepts must be a non-empty subset of the block's concepts`);
    }
    return { id, enunciado, conceptos: value.conceptos as string[] };
  });
  const asked = new Set(desarrollo.flatMap((pregunta) => pregunta.conceptos));
  if ([...codes].some((code) => !asked.has(code))) {
    throw new HttpError(400, `every concept of block ${blockId} must be named by at least one desarrollo question`);
  }
  return desarrollo;
}

/** A map with no inherited keys: a block or question named `constructor` is data, never Object.prototype. */
function keyed<T>(entries: [string, T][]): Record<string, T> {
  const record: Record<string, T> = Object.create(null);
  for (const [key, value] of entries) record[key] = value;
  return record;
}

function readAudioAnswers(dir: string): AudioAnswers {
  const file = join(dir, "respuestas.json");
  const doc = readRecord(file);
  const texts = (value: Record<string, unknown>): Record<string, string> =>
    keyed(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  const map = (key: "previas" | "explicaciones"): Record<string, string> => {
    const value = doc?.[key];
    if (value === undefined) return keyed([]);
    if (!isRecord(value)) throw new HttpError(409, `recorded ${key} are unreadable: ${file}`);
    return texts(value);
  };
  const byBlock = (): Record<string, Record<string, string>> => {
    const value = doc?.desarrollo;
    if (value === undefined) return keyed([]);
    if (!isRecord(value)) throw new HttpError(409, `recorded desarrollo are unreadable: ${file}`);
    return keyed(Object.entries(value)
      .filter((entry): entry is [string, Record<string, unknown>] => isRecord(entry[1]))
      .map(([block, answers]): [string, Record<string, string>] => [block, texts(answers)]));
  };
  const desarrollo = byBlock();
  return {
    previas: map("previas"),
    explicaciones: map("explicaciones"),
    ...(Object.keys(desarrollo).length ? { desarrollo } : {}),
  };
}

function readAudioVerdicts(dir: string): { previas: AudioVerdict[]; explicaciones: AudioVerdict[]; desarrollo: AudioVerdict[] } {
  const doc = readRecord(join(dir, "veredictos.json"));
  const parse = (key: "previas" | "explicaciones" | "desarrollo"): AudioVerdict[] => {
    const raw = doc?.[key];
    if (!Array.isArray(raw)) return [];
    return raw.filter((value): value is AudioVerdict => isRecord(value) &&
      typeof value.bloque === "string" && typeof value.codigo === "string" &&
      typeof value.estado === "string" && AUDIO_ESTADOS.has(value.estado) &&
      typeof value.evidencia === "string" &&
      (key === "previas" || typeof value.correccion === "string"));
  };
  return { previas: parse("previas"), explicaciones: parse("explicaciones"), desarrollo: parse("desarrollo") };
}

const audioKey = (block: string, code: string) => `${block}/${code}`;

function audioDir(rootReal: string, note: unknown): string {
  if (typeof note !== "string" || !AUDIO_ID.test(note)) throw new HttpError(400, "note must be an audio session id: ^[a-z0-9][a-z0-9-]{0,39}$");
  const requested = join(rootReal, "audios", note);
  try {
    const stat = lstatSync(requested);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new HttpError(404, `unknown audio session: ${note}`);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(404, `unknown audio session: ${note}`);
  }
  const contained = resolveContained(rootReal, requested);
  if (!contained.ok) throw new HttpError(404, contained.reason);
  return contained.targetReal;
}

/**
 * The one file a session's folder serves: the capsule or the transcript of a block that session declares.
 * A folder that is not a session id serves nothing, and the file is served only under its own name inside
 * the session, so a link cannot hand out another file of the folder.
 */
function audioCapsule(rootReal: string, segments: string[]): string {
  if (segments.length !== 2) throw new HttpError(404, "not found");
  const [sesion, name] = segments;
  const block = /^(.+)\.(m4a|srt)$/.exec(name);
  if (!block || !AUDIO_ID.test(block[1])) throw new HttpError(404, "not found");
  let sessionDir: string;
  try { sessionDir = audioDir(rootReal, sesion); } catch { throw new HttpError(404, "not found"); }
  if (!readAudioSession(sessionDir).bloques.some((entry) => entry.id === block[1])) throw new HttpError(404, "not found");
  const capsule = join(sessionDir, name);
  let real: string;
  try { real = realpathSync(capsule); } catch { throw new HttpError(404, "not found"); }
  if (real !== capsule) throw new HttpError(404, "not found");
  return capsule;
}

/** Only valid verdicts reach the page: a quote from another answer is no verdict at all. */
function audioSessionView(dir: string, session: AudioSesion, answers: AudioAnswers): AudioSessionView {
  const recorded = readAudioVerdicts(dir);
  const valid = (list: AudioVerdict[], said: (block: AudioBloque, code: string) => string): Map<string, AudioVerdict> => {
    const found = new Map<string, AudioVerdict>();
    const blocks = new Map(session.bloques.map((block) => [block.id, block]));
    for (const verdict of list) {
      const block = blocks.get(verdict.bloque);
      if (!block || !block.conceptos.some((concepto) => concepto.codigo === verdict.codigo)) continue;
      if (!audioQuoted(said(block, verdict.codigo), verdict.evidencia)) continue;
      if (verdict.correccion !== undefined && verdict.correccion.trim() === "") continue;
      const key = audioKey(verdict.bloque, verdict.codigo);
      if (!found.has(key)) found.set(key, verdict);
    }
    return found;
  };
  // A concept is judged only on what was said to the questions that ask about it.
  const previas = valid(recorded.previas, (block, code) => block.preguntas
    .filter((q) => q.conceptos.includes(code))
    .map((q) => answers.previas[q.id] ?? "").join(" "));
  const explicaciones = valid(recorded.explicaciones, (block) => answers.explicaciones[block.id] ?? "");
  const desarrollo = valid(recorded.desarrollo, (block, code) => (block.desarrollo ?? [])
    .filter((q) => q.conceptos.includes(code))
    .map((q) => answers.desarrollo?.[block.id]?.[q.id] ?? "").join(" "));
  const emptyCodes = (block: AudioBloque) => new Set(block.conceptos
    .filter((concepto) => block.preguntas
      .filter((pregunta) => pregunta.conceptos.includes(concepto.codigo))
      .every((pregunta) => (answers.previas[pregunta.id] ?? "").trim() === ""))
    .map((concepto) => concepto.codigo));
  const view = (estado: AudioVerdictView["estado"], verdict: AudioVerdict | undefined): AudioVerdictView => verdict
    ? { estado: verdict.estado, evidencia: verdict.evidencia, correccion: verdict.correccion ?? "", valido: true, tutor: true }
    : { estado, evidencia: "", correccion: "", valido: false, tutor: false };
  const bloques = session.bloques.map((block): AudioBlockView => {
    const submitted = block.preguntas.every((pregunta) => Object.hasOwn(answers.previas, pregunta.id));
    // Silence is a gap only once the learner has answered: before that nothing was asked.
    const lagunas = submitted ? emptyCodes(block) : new Set<string>();
    // A block with development questions is judged on them; one without keeps the single explanation.
    const judged = block.desarrollo ? desarrollo : explicaciones;
    const answered = block.desarrollo
      ? block.desarrollo.every((pregunta) => Object.hasOwn(answers.desarrollo?.[block.id] ?? {}, pregunta.id))
      : (answers.explicaciones[block.id] ?? "").trim() !== "";
    const conceptos = block.conceptos.map((concepto): AudioConceptView => ({
      ...concepto,
      previa: view(lagunas.has(concepto.codigo) ? "laguna" : "sin-veredicto", previas.get(audioKey(block.id, concepto.codigo))),
      explicacion: view("sin-veredicto", judged.get(audioKey(block.id, concepto.codigo))),
    }));
    let estado: AudioBlockEstado;
    if (!submitted) estado = "preguntas";
    else if (block.conceptos.some((concepto) => !lagunas.has(concepto.codigo) && !previas.has(audioKey(block.id, concepto.codigo)))) estado = "evaluando";
    else if (block.conceptos.every((concepto) => previas.get(audioKey(block.id, concepto.codigo))?.estado === "claro")) estado = "sabido";
    else if (!existsSync(join(dir, `${block.id}.m4a`))) estado = "capsula-pendiente";
    else if (!answered) estado = "escuchar";
    else if (block.conceptos.some((concepto) => !judged.has(audioKey(block.id, concepto.codigo)))) estado = "corrigiendo";
    else estado = "completado";
    const srt = `${block.id}.srt`;
    return {
      id: block.id,
      titulo: block.titulo,
      consigna: block.consigna,
      estado,
      preguntas: block.preguntas,
      ...(block.desarrollo ? { desarrollo: block.desarrollo } : {}),
      conceptos,
      capsula: { name: `${block.id}.m4a`, exists: existsSync(join(dir, `${block.id}.m4a`)), srt, srtExists: existsSync(join(dir, srt)) },
    };
  });
  return { titulo: session.titulo, bloques };
}

/**
 * The quiz a set of answers answers: a hash of its questions — id, statement and every option with the letter
 * the tutor gave it — in a canonical order. Two quizzes that reuse the ids `q1..q5` but ask or key different
 * things are not the same quiz, and only the same quiz makes stored answers a second answer (#416).
 */
export function quizFingerprint(questions: Question[]): string {
  // `answer` is the point: a quiz re-keyed in place keeps every id and word and changes only the
  // letter, and answers for the old key must not be graded against the new one. `pieza` and `round`
  // stay out on purpose: they do not change what the learner answers, and the engine hashes the same
  // fields from its own struct, where neither exists (the shared golden test pins the agreement).
  const canonical = questions
    .map((q) => [q.id, q.enunciado, q.answer, Object.keys(q.options).sort().map((letter) => [letter, q.options[letter]])])
    .sort((a, b) => String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0);
  return `sha256:${createHash("sha256").update(JSON.stringify(canonical)).digest("hex")}`;
}

/**
 * The fingerprint of the quiz a part carries on disk, or "" when it carries none. Other modules read
 * the quiz in their own shape, so they ask for this instead of rebuilding the canonical form.
 */
export function quizFingerprintOfPart(dir: string, partId: string): string {
  const questions = readQuestions(join(dir, "mini-quiz", `${partId}.json`));
  return questions ? quizFingerprint(questions) : "";
}

/**
 * Recorded answers answer the quiz on disk when they name it and hold a choice for every one of its questions.
 * An older file (written before the fingerprint existed) or one written against a quiz a regeneration replaced
 * is stale: the learner may answer the new quiz, and the new answers replace the old ones in place (#416).
 */
function answersAnswerQuiz(recorded: AnswerFile | undefined, questions: Question[], fingerprint: string): recorded is AnswerFile {
  if (!recorded || recorded.quiz !== fingerprint) return false;
  return questions.every((q) => typeof recorded.answers[q.id] === "string");
}

const ALLOWED_KEYS: Record<string, Set<string>> = {
  "quick-quiz": new Set(["kind", "topic", "part", "note", "id", "chosen"]),
  "mini-quiz": new Set(["kind", "topic", "part", "answers", "reasoning", "ownWords", "exercises", "openAnswers"]),
  final: new Set(["kind", "topic", "part", "openAnswers"]),
  diagnosis: new Set(["kind", "topic", "answers", "reasoning", "openAnswers"]),
  question: new Set(["kind", "topic", "part", "text", "demo"]),
  video: new Set(["kind", "topic", "part"]),
  audio: new Set(["kind", "topic", "part", "style"]),
  "audio-previas": new Set(["kind", "topic", "note", "answers"]),
  "audio-explicacion": new Set(["kind", "topic", "note", "block", "text"]),
  "audio-desarrollo": new Set(["kind", "topic", "note", "block", "answers"]),
  code: new Set(["kind", "topic", "exercise", "code", "note"]),
};

function optionalText(payload: Record<string, unknown>, key: string): string {
  const value = payload[key];
  if (value === undefined) return "";
  if (typeof value !== "string" || value.length > MAX_TEXT_CHARS) {
    throw new HttpError(400, `${key} must be a string of at most ${MAX_TEXT_CHARS} characters`);
  }
  return value;
}

/**
 * A note and the page the tutor wrote beside it can both hold an inline checkpoint's key, so no route serves either
 * raw (#276). Demos stay served: they are pages to run, not the explanation the checkpoints belong to.
 */
const holdsQuickKeys = (dir: string, target: string): boolean => {
  const root = dir.toLowerCase() + sep;
  if (!target.startsWith(root)) return false;
  const relative = target.slice(root.length);
  if (relative.endsWith(".md")) return true;
  const demos = ["explicaciones", "demos", ""].join(sep);
  return relative.endsWith(".html") && !relative.startsWith(demos);
};

/** Quiz/practical banks hold keys or solutions, and answer files hold recorded responses: no route serves these files (#272). */
const holdsAnswers = (dir: string, target: string, requested = target): boolean => {
  const targetLower = target.toLowerCase();
  const requestedLower = requested.toLowerCase();
  const miniQuiz = join(dir, "mini-quiz").toLowerCase();
  const practicalDir = join(dir, "practica");
  const practical = practicalDir.toLowerCase();
  const inside = (root: string, path: string) => path === root || path.startsWith(root + sep);
  const files = [join(dir, "quiz.json"), join(dir, "quiz.answers.json")].map((file) => file.toLowerCase());
  if (files.includes(targetLower) || inside(miniQuiz, targetLower) && targetLower.endsWith(".json") ||
      inside(practical, requestedLower) || inside(practical, targetLower) || holdsQuickKeys(dir, targetLower)) return true;

  // A practica symlink can make the bank reachable under another topic-local name.
  try {
    const practicalReal = realpathSync(practicalDir).toLowerCase();
    if (inside(practicalReal, targetLower)) return true;
    for (const entry of readdirSync(practicalDir, { withFileTypes: true })) {
      if (!entry.name.toLowerCase().endsWith(".json")) continue;
      try {
        if (realpathSync(join(practicalDir, entry.name)).toLowerCase() === targetLower) return true;
      } catch {
        /* a broken optional bank cannot identify a served target */
      }
    }
  } catch {
    /* an absent practica directory has no resolved banks */
  }
  return false;
};

function checkAnswers(raw: unknown, questions: Question[], exact: boolean, orderOf: (q: Question) => string[]): Record<string, string> {
  if (!isRecord(raw) || Object.keys(raw).length === 0) throw new HttpError(400, "answers must be a non-empty object");
  const byId = new Map(questions.map((q) => [q.id, q]));
  // The learner picked the letter they see; the answers file and the grading keep the tutor's own letter (#272).
  const tutor: Record<string, string> = {};
  for (const [id, choice] of Object.entries(raw)) {
    const q = byId.get(id);
    if (!q) throw new HttpError(400, `unknown question id: ${id}`);
    if (typeof choice !== "string" || !CHOICES.has(choice) || !(choice in q.options)) {
      throw new HttpError(400, `invalid option for ${id}`);
    }
    tutor[id] = tutorLetter(q, orderOf(q), choice);
  }
  if (exact && Object.keys(raw).length !== questions.length) throw new HttpError(400, "every question must be answered");
  return tutor;
}

/** The learner's thought is optional: when they write it, it is stored and quoted; silence is allowed. */
function optionalReasoning(raw: unknown, answers: Record<string, string>): Record<string, Reasoning> {
  if (raw === undefined || raw === null) return {};
  if (!isRecord(raw)) throw new HttpError(400, "reasoning must be an object of {razonamiento, confianza} per question");
  const extra = Object.keys(raw).find((id) => !(id in answers));
  if (extra) throw new HttpError(400, `reasoning for an unanswered question: ${extra}`);
  const out: Record<string, Reasoning> = {};
  for (const [id, entry] of Object.entries(raw)) {
    if (!isRecord(entry) || Object.keys(entry).some((key) => !["razonamiento", "entendi", "porque", "confianza"].includes(key))) {
      throw new HttpError(400, `reasoning for ${id} must be {razonamiento, confianza}`);
    }
    for (const key of ["razonamiento", "entendi", "porque"]) {
      const value = entry[key];
      if (value === undefined) continue;
      if (typeof value !== "string" || value.length > MAX_TEXT_CHARS) {
        throw new HttpError(400, `reasoning for ${id} must be text of at most ${MAX_TEXT_CHARS} characters`);
      }
    }
    if (entry.confianza !== undefined && (typeof entry.confianza !== "string" || !Object.hasOwn(CONFIDENCE, entry.confianza))) {
      throw new HttpError(400, `reasoning confianza for ${id} must be one of ${Object.keys(CONFIDENCE).join(", ")}`);
    }
    const text = thought(entry as Reasoning);
    if (!text) continue;
    out[id] = entry.confianza ? { razonamiento: text, confianza: entry.confianza } : { razonamiento: text };
  }
  return out;
}

/** URL path below the token for a topic and part, after checking they exist in the vault. */
function viewPath(rootReal: string, topic: unknown, part: unknown): string {
  if (topic === undefined) return "";
  if (!safeTopic(topic) || !existsSync(join(rootReal, topic))) {
    throw new Error(`unknown topic ${JSON.stringify(topic)}: use one folder name under the Learnings root`);
  }
  if (part === undefined) return encodeURIComponent(topic);
  const dir = join(rootReal, topic);
  if (typeof part === "string" && part.startsWith("codigo/")) {
    const id = part.slice(7);
    exerciseFile(dir, id);
    return `${encodeURIComponent(topic)}/codigo/${encodeURIComponent(id)}`;
  }
  if (part === FINAL_QUIZ && readOpenFinalQuestions(dir)) return `${encodeURIComponent(topic)}/${FINAL_QUIZ}`;
  const plan = readPlan(dir);
  const known =
    part === DIAGNOSIS
      ? existsSync(join(dir, "quiz.json"))
      : typeof part === "string" && plan !== undefined && (partNote(dir, plan, part) ?? richPage(dir, plan, part)) !== undefined;
  if (!known) throw new Error(`part ${String(part)} is not written in ${topic}`);
  return `${encodeURIComponent(topic)}/${part}`;
}

export interface PartSummary {
  id: string;
  title: string;
  written: boolean;
  rich: boolean;
  hasQuiz: boolean;
  answered: boolean;
  /** Figures in the written note: fenced visual blocks plus inline visual elements. */
  visuals: number;
}
/** What a topic still owes, so a half-written topic cannot look finished. */
export interface TopicGaps {
  /** Planned parts the vault never wrote, in plan order. */
  missing: string[];
  /** Written parts whose plan promised visuals and whose note carries none. */
  noVisuals: string[];
  /** Written parts with no mini-quiz. */
  noQuiz: string[];
}
export interface TopicSummary {
  id: string;
  title: string;
  hasDiagnosis: boolean;
  hasFinal: boolean;
  parts: PartSummary[];
  exercises: { id: string; titulo: string; lenguaje: string; mejor: string | null }[];
  gaps: TopicGaps;
  /** Course grouping from T3: null until the learner links this topic to a materia. */
  materia: { id: string; nombre: string } | null;
  exam?: { format: "oral" | "written" | "practical"; practice?: string };
}

export interface QuickNote {
  id: string;
  title: string;
  body: string;
  /** sha256 of the stored bytes; a save has to echo it back. */
  rev: string;
}

export interface QuickNoteSave {
  /** Existing note id; omit it to create one. */
  quick?: string;
  title?: string;
  body: string;
  rev?: string;
}

/** The editor read one version and tried to save over another. */
export class NoteRevMismatch extends Error {
  readonly status = 409;
  readonly rev: string;
  constructor(rev: string) {
    super("the note changed since you loaded it; reload it before saving");
    this.rev = rev;
  }
}

const QUICK_BODY_MAX = 200_000;

const digest = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

/** A file stem derived from a title, safe on every filesystem the vault travels to. */
export function quickId(title: string): string {
  return title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

const headingOf = (body: string, fallback: string): string => /^#\s+(.+?)\s*$/m.exec(body)?.[1] ?? fallback;

/** Reads one quick note; `rev` lets the editor prove it saves over what it read. */
export function readQuickNote(root: string, quick: string): QuickNote {
  if (!safeTopic(quick)) throw new HttpError(400, "invalid quick note id");
  const file = join(realpathSync(root), "rapidos", `${quick}.md`);
  if (!existsSync(file)) throw new HttpError(404, `no quick note ${quick}`);
  const bytes = readFileSync(file);
  const body = bytes.toString("utf8");
  return { id: quick, title: headingOf(body, quick), body, rev: digest(bytes) };
}

/**
 * Creates or replaces one quick note. The vault rules live here, beside
 * `deleteNote`: the id is a plain stem, the write can only land in `rapidos/`,
 * and an update must name the bytes it was built from, so a note edited in the
 * meantime is refused instead of silently overwritten.
 */
export function writeQuickNote(root: string, input: QuickNoteSave): { id: string; rev: string; created: boolean } {
  const body = input.body;
  if (typeof body !== "string") throw new HttpError(400, "body must be a string");
  if (body.length > QUICK_BODY_MAX) throw new HttpError(400, `body must be at most ${QUICK_BODY_MAX} characters`);
  if (!body.trim()) throw new HttpError(400, "body must not be empty");

  const rootReal = realpathSync(root);
  const dir = join(rootReal, "rapidos");
  const created = input.quick === undefined || input.quick === "";
  const id = created ? quickId(input.title ?? headingOf(body, "")) : String(input.quick);
  if (!id) throw new HttpError(400, "a title that yields a note id is required");
  // One plain stem, nothing that can walk out of `rapidos/` once it is joined.
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id) || !safeTopic(id)) throw new HttpError(400, "invalid quick note id");
  mkdirSync(dir, { recursive: true });
  // Containment is checked on the folder, because the file itself may not exist yet.
  const inside = resolveContained(rootReal, dir);
  if (!inside.ok) throw new HttpError(400, inside.reason);
  const file = join(inside.targetReal, `${id}.md`);

  if (created) {
    if (existsSync(file)) throw new HttpError(409, `a quick note named ${id} already exists`);
  } else {
    if (!existsSync(file)) throw new HttpError(404, `no quick note ${id}`);
    const current = digest(readFileSync(file));
    if (input.rev !== current) throw new NoteRevMismatch(current);
  }

  // A temp file in the same folder and then a rename: a reader never sees half a note.
  const temp = join(dir, `.${id}.${randomBytes(6).toString("hex")}.tmp`);
  writeFileSync(temp, body, "utf8");
  renameSync(temp, file);
  return { id, rev: digest(Buffer.from(body, "utf8")), created };
}

/**
 * Fenced languages and inline elements that render as a figure, mirroring the
 * engine's default visualBlocks/visualElements. A plan that promised visuals and
 * a note that carries none is a gap to report, not a formatting preference.
 */
const VISUAL_BLOCKS = new Set(["mermaid", "svg", "graphviz", "dot", "plantuml"]);
const VISUAL_ELEMENTS = /<\s*(?:svg|figure|canvas)\b/gi;

/**
 * Scene keys that draw something. A note figure is the scene the visual engine
 * draws, so an empty or wrongly typed payload is not a visual (S5): the same
 * rule the engine's own counter applies. `bars` is the one object key; it holds
 * a `bars` list, the shape the renderer iterates.
 */
const FIGURE_LISTS = ["grids", "sheets", "panels", "dashed", "boxes", "arrows", "paths", "labels"];
const FIGURE_BLOCK = /<lk-figure\b[^>]*>([\s\S]*?)<\/lk-figure>/gi;
const FIGURE_JSON = /<script\b[^>]*type\s*=\s*["']application\/json["'][^>]*>([\s\S]*?)<\/script>/i;
/** The five step figures draw from one JSON child, like lk-figure does. */
const NEW_FIGURE_BLOCK = /<(lk-(?:stage|codestep|tablestep|guided|lanes))\b[^>]*>([\s\S]*?)<\/\1>/gi;
const NEW_FIGURE_FIELDS: Record<string, string[]> = {
  "lk-stage": ["actors", "steps"],
  "lk-codestep": ["code", "steps"],
  "lk-tablestep": ["tables", "steps"],
  "lk-guided": ["steps"],
  "lk-lanes": ["items", "steps"],
};
const FIGURE_CELL_KINDS = ["free", "policy", "value", "exit", "wall", "hazard", "robot", "start"];
const FIGURE_DIRECTIONS = ["up", "down", "left", "right"];
const FIGURE_TONES = ["ink", "slate", "line", "soft", "blue", "green", "amber", "red", "muted", "paper"];
const FIGURE_ANCHORS = ["start", "middle", "end"];
const FIGURE_ITEM_NUMBERS: Record<string, string[]> = {
  sheets: ["rx", "strokeWidth", "size", "subSize", "labelOffset", "alpha"],
  boxes: ["rx", "strokeWidth", "size", "subSize", "labelOffset", "alpha"],
  panels: ["lineH", "size", "titleSize"],
  dashed: ["rx", "width", "size"],
  arrows: ["width"],
  paths: ["width"],
  labels: ["size", "weight"],
};
const FIGURE_ITEM_TONES: Record<string, string[]> = {
  sheets: ["tone", "fill", "text"],
  boxes: ["tone", "fill", "text"],
  panels: ["tone"],
  dashed: ["tone"],
  arrows: ["tone"],
  paths: ["tone", "fill"],
  labels: ["tone"],
};

const finite = (value: unknown): boolean => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
const toneOk = (value: unknown): boolean => value === undefined || (typeof value === "string" && FIGURE_TONES.includes(value));

function figureCellDraws(cell: unknown): boolean {
  if (!isRecord(cell) || !finite(cell.c) || !finite(cell.r)) return false;
  if (!toneOk(cell.tone)) return false;
  if (cell.size !== undefined && !finite(cell.size)) return false;
  const kind = cell.kind ?? "free";
  if (typeof kind !== "string" || !FIGURE_CELL_KINDS.includes(kind)) return false;
  if (kind === "policy" && !(typeof cell.dir === "string" && FIGURE_DIRECTIONS.includes(cell.dir))) return false;
  return !(kind === "value" || cell.value !== undefined) || (cell.text !== undefined && cell.text !== null) || finite(cell.value);
}

function figureItemDraws(key: string, item: unknown): boolean {
  if (!isRecord(item)) return false;
  for (const field of FIGURE_ITEM_TONES[key] ?? []) if (!toneOk(item[field])) return false;
  for (const field of FIGURE_ITEM_NUMBERS[key] ?? []) if (item[field] !== undefined && !finite(item[field])) return false;
  if (key === "panels" && item.lines !== undefined && !Array.isArray(item.lines)) return false;
  if (key === "labels" && item.anchor !== undefined && !(typeof item.anchor === "string" && FIGURE_ANCHORS.includes(item.anchor))) return false;
  if (item.alpha !== undefined && (Number(item.alpha) < 0 || Number(item.alpha) > 1)) return false;
  if (key === "grids") {
    return ["cols", "rows", "w", "h"].every((field) => finite(item[field]) && Number(item[field]) > 0) && Array.isArray(item.cells);
  }
  if (key === "arrows") return ["x1", "y1", "x2", "y2"].every((field) => finite(item[field]));
  if (key === "paths") return typeof item.d === "string" && item.d.trim().length > 0;
  if (key === "labels") return finite(item.x) && finite(item.y) && item.text !== undefined && item.text !== null && String(item.text).length > 0;
  return ["x", "y", "w", "h"].every((field) => finite(item[field]));
}

/**
 * A scene is drawable only when every entry is one the renderer iterates and at
 * least one entry paints something: the same rule the Go counter and the gate
 * apply, so a blank grid or a bars object without bars is not a visual. The
 * semantic fields (tone, anchor, sizes, viewBox) fail closed here exactly where
 * `sceneProblems` fails in the renderer.
 */
function sceneDraws(scene: unknown): boolean {
  if (!isRecord(scene)) return false;
  const box = String(scene.viewBox ?? "0 0 360 290").trim().split(/\s+/).map(Number);
  if (box.length !== 4 || !box.every(Number.isFinite) || box[2] <= 0 || box[3] <= 0) return false;
  let draws = false;
  for (const key of FIGURE_LISTS) {
    const value = scene[key];
    if (value === undefined || value === null) continue;
    if (!Array.isArray(value)) return false;
    for (const item of value) {
      if (!figureItemDraws(key, item)) return false;
      if (key === "grids") {
        const cells = (item as Record<string, unknown>).cells as unknown[];
        if (!cells.every(figureCellDraws)) return false;
        if (cells.length > 0) draws = true;
      } else draws = true;
    }
  }
  const bars = scene.bars;
  if (bars !== undefined && bars !== null) {
    if (!isRecord(bars)) return false;
    if (bars.baseline !== undefined && !finite(bars.baseline)) return false;
    const list = bars.bars;
    if (list !== undefined && !Array.isArray(list)) return false;
    for (const bar of (list ?? []) as unknown[]) {
      if (!isRecord(bar) || !finite(bar.x) || !finite(bar.h)) return false;
      if (bar.w !== undefined && !finite(bar.w)) return false;
      if (!toneOk(bar.tone)) return false;
      if (Number(bar.h) !== 0) draws = true;
    }
  }
  return draws;
}

function figureDraws(block: string): boolean {
  const payload = FIGURE_JSON.exec(block)?.[1];
  if (payload === undefined) return false;
  try {
    return sceneDraws(JSON.parse(payload));
  } catch {
    return false;
  }
}

/** A step figure counts only when its JSON payload has something to show. */
function newFigureDraws(tag: string, block: string): boolean {
  const payload = FIGURE_JSON.exec(block)?.[1];
  if (payload === undefined) return false;
  try {
    const spec = JSON.parse(payload);
    if (!isRecord(spec)) return false;
    for (const field of NEW_FIGURE_FIELDS[tag] ?? []) {
      const value = spec[field];
      if (!Array.isArray(value) && !isRecord(value)) return false;
      if (Array.isArray(value) && value.length === 0) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function countVisuals(markdown: string): number {
  let fenced = 0;
  // Strip every fenced block first: an <svg> inside a ```text sample is a sample, not a figure.
  const outside = markdown.replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm, (block) => {
    const language = /^```[ \t]*([A-Za-z0-9_+-]+)/.exec(block)?.[1]?.toLowerCase();
    if (language !== undefined && VISUAL_BLOCKS.has(language)) fenced += 1;
    return "";
  });
  // A note figure is the JSON scene the reader draws; only a scene with
  // something in it counts, and its own markup is not counted twice.
  let figures = 0;
  let stepFigures = 0;
  const rest = outside
    .replace(FIGURE_BLOCK, (block) => {
      if (figureDraws(block)) figures += 1;
      return "";
    })
    .replace(NEW_FIGURE_BLOCK, (_block, tag: string, inner: string) => {
      if (newFigureDraws(tag, inner)) stepFigures += 1;
      return "";
    });
  return fenced + figures + stepFigures + (rest.match(VISUAL_ELEMENTS)?.length ?? 0);
}

const EMPTY_GAPS: TopicGaps = { missing: [], noVisuals: [], noQuiz: [] };

/** Optional mode metadata must never make an older or damaged state hide an otherwise readable topic. */
function readTopicExam(topicDir: string): TopicSummary["exam"] {
  try {
    const state = readRecord(join(topicDir, ".learning", "state.json"));
    if (!state || !isRecord(state.exam)) return undefined;
    const format = state.exam.format;
    if (format !== "oral" && format !== "written" && format !== "practical") return undefined;
    return {
      format,
      ...(typeof state.exam.practice === "string" ? { practice: state.exam.practice } : {}),
    };
  } catch {
    return undefined;
  }
}

/** Every topic folder with a plan.json under the Learnings root, with its parts as the vault holds them. */
export function listTopics(rootReal: string, runners = loadRunners()): TopicSummary[] {
  return readdirSync(rootReal, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith("_") && !e.name.startsWith(".") && !RESERVED_DIRS.has(e.name))
    .flatMap((e) => {
      const dir = join(rootReal, e.name);
      let plan;
      try {
        plan = readPlan(dir);
      } catch {
        return [];
      }
      if (!plan && !existsSync(join(dir, "codigo"))) return [];
      // One unreadable file must not take the whole gallery down: a broken topic degrades to bare rows.
      try {
        const exercises = viewExercises(dir, runners).map(({ id, titulo, lenguaje, mejor }) => ({ id, titulo, lenguaje, mejor }));
        const parts = (plan?.parts ?? []).map((p) => {
          const rich = richPage(dir, plan!, p.id) !== undefined;
          const note = partNote(dir, plan!, p.id);
          return {
            id: p.id,
            title: p.title,
            written: rich || note !== undefined,
            rich,
            hasQuiz: existsSync(join(dir, "mini-quiz", `${p.id}.json`)),
            answered: existsSync(join(dir, "mini-quiz", `${p.id}.answers.json`)),
            visuals: note === undefined ? 0 : countVisuals(readFileSync(note, "utf8")),
          };
        });
        const gaps: TopicGaps = {
          missing: parts.filter((p) => !p.written).map((p) => p.id),
          noVisuals: (plan?.parts ?? [])
            .filter((p) => p.visualsPlanned === true)
            .map((p) => parts.find((s) => s.id === p.id))
            .filter((s): s is PartSummary => s !== undefined && s.written && s.visuals === 0)
            .map((s) => s.id),
          noQuiz: parts.filter((p) => p.written && !p.hasQuiz).map((p) => p.id),
        };
        const exam = readTopicExam(dir);
        const materia = materiaForTopic(rootReal, e.name);
        return [{ id: e.name, title: plan?.topic || e.name, hasDiagnosis: existsSync(join(dir, "quiz.json")), hasFinal: readOpenFinalQuestions(dir) !== undefined, parts, exercises, gaps, materia, ...(exam ? { exam } : {}) }];
      } catch {
        return [{ id: e.name, title: plan?.topic || e.name, hasDiagnosis: false, hasFinal: false, parts: [], exercises: [], gaps: EMPTY_GAPS, materia: materiaForTopic(rootReal, e.name) }];
      }
    });
}

type WriterTicket = { release: () => void };
/** A host can hand back the ticket promise alone, or say up front that this request joined a FIFO queue. */
type TopicLockClaim = (Promise<WriterTicket> & { queued?: boolean }) | { ticket: Promise<WriterTicket>; queued?: boolean };

export interface BridgeOptions {
  root: string;
  /** Builtin layer (defaults to integrations/pi/runners.json). */
  runnersFile?: string;
  /** Machine layer; tests pass their own file, production uses $XDG_CONFIG_HOME or ~/.config/learning. */
  machineRunnersFile?: string;
  /** Environment for the $LEARNING_RUNNERS / $XDG_CONFIG_HOME lookup (tests pass an isolated one). */
  env?: NodeJS.ProcessEnv;
  /** 0 picks a free port. */
  port?: number;
  /** Loopback origins (e.g. the learning studio) allowed to embed pages and apps. */
  frameAncestors?: string[];
  publicOrigin?: string;
  publicEmbedder?: string;
  transcriber?: Transcriber;
  /** Directory of kit.css / kit.js (tests). */
  kitDir?: string;
  /** Directory of the visual engine's draw.js (tests). */
  visualsDir?: string;
  /** The shared verdict store lives in the vault's hidden cache directory by default. */
  gateVerdictsFile?: string;
  /** Override explain-check for deterministic tests. */
  gateToolPath?: string;
  /** Override the code executor for tests that cannot run Docker. */
  codeRunner?: (options: Parameters<typeof runCode>[0]) => Promise<RunResult>;
  /**
   * A secret the URL token is derived from, so a restart keeps the token and open pages keep
   * working; the token is a keyed hash, never the secret itself. Random per start when absent.
   */
  tokenSeed?: string;
  /**
   * Why a new tutor turn cannot start right now, or null when it can. A submission is a turn, so it
   * is refused with this message before anything is written for it. Kept for hosts that have one
   * process and one writer only; the studio uses `lockTopic` instead.
   */
  refuseTurn?: () => string | null;
  /**
   * A per-topic FIFO writer ticket. When present, a busy topic queues instead of being refused.
   * A claim marked `queued` is answered 202 at once and its work runs after the ticket is granted;
   * the ticket is always acquired before any answer file is written.
   */
  lockTopic?: (topic: string) => TopicLockClaim;
}

export function validatePublicOrigin(option: string, value: string | undefined): URL | undefined {
  if (value === undefined) return;
  try {
    if (!/^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/.test(value)) throw new Error("invalid origin");
    return new URL(value);
  } catch {
    throw new Error(`${option} must be a bare HTTPS origin`);
  }
}

/** A comma-separated list of bare HTTPS origins; the first one is the canonical address. */
export function parsePublicOrigins(option: string, value: string | undefined): URL[] | undefined {
  if (value === undefined) return;
  return value
    .split(",")
    .map((part) => part.trim())
    .map((origin) => validatePublicOrigin(option, origin === "" ? value : origin)!);
}

export function registerBridge(pi: ExtensionAPI, options: BridgeOptions): void {
  const publicOrigins = parsePublicOrigins("publicOrigin", options.publicOrigin);
  const embedderOrigins = parsePublicOrigins("publicEmbedder", options.publicEmbedder);
  const embedders = [...(options.frameAncestors ?? [])];
  const invalid = embedders.find((origin) => !LOOPBACK_ORIGIN.test(origin));
  if (invalid !== undefined) throw new Error(`frameAncestors accepts loopback http origins only, got ${JSON.stringify(invalid)}`);
  if (embedderOrigins !== undefined) embedders.push(...embedderOrigins.map((origin) => origin.origin));
  const pageCsp = `${PAGE_CSP}; frame-ancestors ${["'self'", ...embedders].join(" ")}`;
  const richCsp = `${RICH_CSP}; frame-ancestors ${["'self'", ...embedders].join(" ")}`;
  const kitDir = options.kitDir ?? KIT_DIR;
  const visualsDir = options.visualsDir ?? VISUALS_DIR;
  const gateOptions: GateVerdictOptions = {
    gateToolPath: options.gateToolPath,
    gateVerdictsFile: options.gateVerdictsFile ?? defaultGateVerdictsFile(options.root),
    root: options.root,
  };
  let server: Server | undefined;
  let starting: Promise<void> | undefined;
  let port = 0;
  let token = "";
  let rootReal = "";

  /** The same three layers for a page, a run and the tool: builtins < machine < topic. */
  const catalogueFor = (dir?: string): RunnerCatalogue =>
    loadCatalogue({ builtinFile: options.runnersFile, machineFile: options.machineRunnersFile, env: options.env, topicDir: dir });

  const allowedHosts = () => new Set([`127.0.0.1:${port}`, `localhost:${port}`, ...(publicOrigins ?? []).map((origin) => origin.host)]);
  const allowedOrigins = () => new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`, ...(publicOrigins ?? []).map((origin) => origin.origin)]);
  const base = () => `${publicOrigins?.[0]?.origin ?? `http://127.0.0.1:${port}`}/${token}/`;
  // Server-to-server calls (the studio's draft preview) must not travel through the
  // public TLS proxy: a self-signed certificate would fail a fetch that never
  // leaves the machine.
  const localBase = () => `http://127.0.0.1:${port}/${token}/`;

  const tokenMatches = (candidate: string) => {
    const a = Buffer.from(candidate);
    const b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  // #272: a learner's order is drawn from this bridge's token, so a reload, and a restart with the same token, draw it again.
  const orderOf = (scope: string) => (q: Question) => shownOrder(q, scope, token);
  const miniScope = (topic: string, part: string) => `mini-quiz/${topic}/${part}`;
  const diagnosisScope = (topic: string) => `diagnosis/${topic}`;
  // #276: an inline checkpoint draws its order from the page it belongs to, the same page that grades it.
  const checkpointScope = (topic: string, page: string) => `checkpoint/${topic}/${page}`;

  const topicDir = (topic: unknown): string => {
    if (!safeTopic(topic)) throw new HttpError(400, "topic must be one folder name under the Learnings root");
    const contained = resolveContained(rootReal, join(rootReal, topic));
    if (!contained.ok || !statSync(contained.targetReal).isDirectory()) throw new HttpError(404, `unknown topic: ${topic}`);
    return contained.targetReal;
  };

  const send = (res: ServerResponse, status: number, type: string, body: string | Buffer, extra: Record<string, string> = {}) => {
    res.writeHead(status, {
      "content-type": type,
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      ...extra,
    });
    res.end(body);
  };
  const sendJson = (res: ServerResponse, status: number, body: unknown) =>
    send(res, status, "application/json; charset=utf-8", JSON.stringify(body));

  const transcribeConfig = () => options.transcriber ? { transcribeUrl: `/${token}/api/transcribe` } : {};

  const transcribe = async (req: IncomingMessage, res: ServerResponse) => {
    const target = options.transcriber;
    if (!target) throw new HttpError(404, "not found");
    if (!allowedOrigins().has(String(req.headers.origin ?? ""))) throw new HttpError(403, "foreign origin");
    const type = String(req.headers["content-type"] ?? "").toLowerCase();
    if (!type.startsWith("audio/")) throw new HttpError(415, "Se necesita audio.");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size <= MAX_AUDIO_BYTES) chunks.push(chunk);
    }
    if (size > MAX_AUDIO_BYTES) throw new HttpError(413, "Audio demasiado grande.");
    if (!size) throw new HttpError(400, "El audio está vacío.");
    try {
      sendJson(res, 200, { text: await transcribeAudio(target, Buffer.concat(chunks), type) });
    } catch (error) {
      if (!(error instanceof TranscribeError)) throw error;
      throw new HttpError(error.kind === "timeout" ? 504 : 502, "No se pudo transcribir el audio.");
    }
  };

  const pageHtml = (title: string, data: Record<string, unknown>) => {
    const prefix = `/${token}/`;
    const json = JSON.stringify({ ...data, ...transcribeConfig(), submitUrl: `${prefix}submit`, home: prefix }).replace(/</g, "\\u003c");
    const scripts = CDN_SCRIPTS.map(([src, sri]) => `<script src="${src}" integrity="${sri}" crossorigin="anonymous"></script>`).join("\n");
    const escapedTitle = title.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
    const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapedTitle}</title>
<link rel="icon" href="${prefix}favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${prefix}kit/kit.css?v=${staticVersion}">
<link rel="stylesheet" href="${prefix}kit/stage.css?v=${staticVersion}">
<link rel="stylesheet" href="${prefix}kit/codestep.css?v=${staticVersion}">
<link rel="stylesheet" href="${prefix}kit/tablestep.css?v=${staticVersion}">
<link rel="stylesheet" href="${prefix}kit/guided.css?v=${staticVersion}">
<link rel="stylesheet" href="${prefix}kit/lanes.css?v=${staticVersion}">
<link rel="stylesheet" href="${prefix}app.css?v=${staticVersion}">
<link rel="stylesheet" href="${prefix}book.css?v=${staticVersion}">
${scripts}
<script src="${prefix}kit/theme.js?v=${staticVersion}"></script>
<script src="${prefix}kit/mermaid-theme.js?v=${staticVersion}"></script>
</head>
<body>
<main id="app"></main>
<script type="application/json" id="view-data">${json}</script>
<script src="${prefix}kit/dictate.js?v=${staticVersion}"></script>
<script src="${prefix}kit/visuals/draw.js?v=${staticVersion}"></script>
<script src="${prefix}kit/scene.js?v=${staticVersion}"></script>
<script src="${prefix}kit/stage.js?v=${staticVersion}"></script>
<script src="${prefix}kit/codestep.js?v=${staticVersion}"></script>
<script src="${prefix}kit/tablestep.js?v=${staticVersion}"></script>
<script src="${prefix}kit/guided.js?v=${staticVersion}"></script>
<script src="${prefix}kit/lanes.js?v=${staticVersion}"></script>
<script src="${prefix}kit/question.js?v=${staticVersion}"></script>
<script src="${prefix}kit/code-field.js?v=${staticVersion}"></script>
<script src="${prefix}kit/kit.js?v=${staticVersion}"></script>
<script src="${prefix}math.js?v=${staticVersion}"></script>
<script src="${prefix}app.js?v=${staticVersion}"></script>
<script src="${prefix}book.js?v=${staticVersion}"></script>
</body>
</html>
`;
    return html;
  };

  /**
   * A page never waits on Docker: it carries only the last cached answer. The reader asks
   * /api/runners as it loads and paints the fresh state before the learner writes anything.
   */
  const page = (res: ServerResponse, title: string, data: Record<string, unknown>, topic?: string) => {
    const list = cachedRunnerList(catalogueFor(topic ? topicDir(topic) : undefined));
    const suffix = topic ? `?topic=${encodeURIComponent(topic)}` : "";
    return send(res, 200, "text/html; charset=utf-8", pageHtml(title, {
      ...data, runnable: list.runnable, runners: list.languages, warnings: list.warnings,
      runnersUrl: `/${token}/api/runners${suffix}`,
      pullUrl: `/${token}/api/code/pull`,
    }), { "content-security-policy": pageCsp });
  };

  const indexPage = (res: ServerResponse) => {
    page(res, "Learnings", { kind: "index", topics: listTopics(rootReal, catalogueFor().runners).map(({ id, title }) => ({ id, title })) });
  };

  const topicPage = (res: ServerResponse, topic: string) => {
    const dir = topicDir(topic);
    const plan = readPlan(dir);
    if (!plan && !existsSync(join(dir, "codigo"))) throw new HttpError(404, `topic has no plan.json: ${topic}`);
    const parts = (plan?.parts ?? []).map((p) => ({ id: p.id, title: p.title, written: partNote(dir, plan!, p.id) !== undefined }));
    page(res, plan?.topic || topic, {
      kind: "topic",
      topic,
      title: plan?.topic || topic,
      exercises: viewExercises(dir, catalogueFor(dir).runners),
      topicBase: `/${token}/${encodeURIComponent(topic)}/`,
      parts,
      hasDiagnosis: existsSync(join(dir, "quiz.json")),
    }, topic);
  };

  const config = (topic: string, partId: string, plan: { parts: PlanPart[] }, dir: string) => {
    const json = JSON.stringify({
      ...transcribeConfig(), submitUrl: `/${token}/submit`,
      quizUrl: `/${token}/api/quiz?topic=${encodeURIComponent(topic)}&part=${encodeURIComponent(partId)}`,
      topic,
      part: partId,
      video: `file/${partVideo(plan, partId).split("/").map(encodeURIComponent).join("/")}`,
      audio: partAudioInfo(dir, plan, partId),
    }).replace(/</g, "\\u003c");
    // The theme boots first: the paper is chosen before any of this page paints.
    return `<script src="/${token}/kit/theme.js"></script><script>window.LEARNING_BRIDGE = ${json};</script><script src="/${token}/kit/dictate.js"></script>`;
  };

  const partPage = async (res: ServerResponse, topic: string, partId: string) => {
    const dir = topicDir(topic);
    const plan = readPlan(dir);
    // The note is what the learner reads (#265). The page the tutor wrote beside it is served only when it
    // measures as its note; otherwise the learner gets the note, its story and its interactive quiz.
    const note = plan && partNote(dir, plan, partId);
    const rich = plan && note && richPage(dir, plan, partId);
    const richBytes = rich ? readFileSync(rich) : undefined;
    // #276: an inline checkpoint is served drawn for the learner, whether the page is the note or the tutor's own.
    const checkpoints = orderOf(checkpointScope(topic, partId));
    if (plan && note && rich && richBytes && await richPageServes(rich, richBytes, note, existsSync(join(dir, "mini-quiz", `${partId}.json`)), gateOptions)) {
      let html = ensureNodeMedia(injectFirst(richBytes.toString("utf8"), config(topic, partId, plan, dir)), token);
      html = withoutQuickKeys(html, checkpoints);
      // A hand-built part page carries its own design, so it gets only the
      // reading-mode assets: the book columns and the page-turn script. It runs
      // after the body, because the script looks for the page it paginates.
      const bookAssets = `<link rel="stylesheet" href="/${token}/book.css?v=${staticVersion}"><script src="/${token}/book.js?v=${staticVersion}"></script>`;
      html = /<\/body\s*>/i.test(html) ? html.replace(/<\/body\s*>/i, () => bookAssets + "</body>") : html + bookAssets;
      const exercises = viewExercises(dir, catalogueFor(dir).runners).filter((e) => e.parte === partId);
      const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
      const catalogueList = cachedRunnerList(catalogueFor(dir));
      const hints = catalogueList.languages.filter((l) => l.state === "missing").map((l) => `<li>${escape(l.language)} · ${escape(l.size)} · <code>${escape(l.pull)}</code></li>`).join("");
      // #350: an unchecked image is not a missing one: keep the install hint, but claim neither state.
      const unchecked = catalogueList.languages.filter((l) => l.state === "unknown").map((l) => `<li>${escape(l.language)} · ${escape(l.size)} · no se pudo comprobar · <code>${escape(l.pull)}</code></li>`).join("");
      const strip = `<aside class="runners-strip"><p>Ejecutables aquí: ${escape(catalogueList.runnable.join(" · ") || "ninguno todavía")}</p>${unchecked ? `<details><summary>Ver los lenguajes que no se pudieron comprobar</summary><ul>${unchecked}</ul></details>` : ""}${hints ? `<details><summary>Ver cómo instalar los que faltan</summary><ul>${hints}</ul></details>` : ""}</aside>`;
      html = /<\/body\s*>/i.test(html) ? html.replace(/<\/body\s*>/i, () => strip + "</body>") : html + strip;
      if (exercises.length) {
        const links = exercises.map((e) => `<li><a href="/${token}/${encodeURIComponent(topic)}/codigo/${encodeURIComponent(e.id)}">${escape(e.titulo)}</a> · ${escape(e.lenguaje)} · Mejor: ${escape(e.mejor || "sin entregas")}${e.ejecutable === false ? " · no se puede ejecutar aquí" : ""}</li>`).join("");
        const section = `<section><h2>Ejercicios de código</h2><ul>${links}</ul></section>`;
        html = /<\/body\s*>/i.test(html) ? html.replace(/<\/body\s*>/i, () => section + "</body>") : html + section;
      }
      return send(res, 200, "text/html; charset=utf-8", html, { "content-security-policy": richCsp });
    }
    if (!plan || !note) throw new HttpError(404, `part ${partId} is not written yet`);
    const part = plan.parts.find((p) => p.id === partId)!;
    const questions = readQuestions(join(dir, "mini-quiz", `${partId}.json`));
    const answerFile = join(dir, "mini-quiz", `${partId}.answers.json`);
    const recorded = readAnswers(answerFile);
    // Answers written against another quiz are not a verdict on this one: the reader shows the form
    // again instead of a dead, disabled «0/0», and the exercises keep their solutions hidden until
    // the learner actually answers this quiz. The rule is the same one the submit enforces (#416).
    const openMode = Boolean(questions?.some((q) => q.open));
    const openAnswered = questions && openAnswersAnswerQuiz(recorded, questions, false);
    const answered = !openMode && questions && answersAnswerQuiz(recorded, questions, quizFingerprint(questions)) ? recorded : undefined;
    const revealSolutions = answered !== undefined;
    const orderFor = orderOf(miniScope(topic, partId));
    const noteText = obsidianToMarkdown(readFileSync(note, "utf8"), dir);
    page(res, part.title, {
      kind: "part",
      exercises: viewExercises(dir, catalogueFor(dir).runners).filter((e) => e.parte === partId),
      topic,
      part: partId,
      title: part.title,
      topicTitle: plan.topic || topic,
      topicBase: `/${token}/${encodeURIComponent(topic)}/`,
      markdown: withoutQuickKeys(questions ? withoutMiniQuiz(noteText) : noteText, checkpoints),
      quiz: questions
        ? { questions: questions.map((q) => publicQuestion(q, orderFor(q))), exercises: partExercises(dir, partId, catalogueFor(dir).runners, revealSolutions) }
        : null,
      answered: questions && !openMode ? gradeRecorded(questions, answered, orderFor) : null,
      ...(openAnswered ? { openFeedback: readOpenFeedback(dir, answerFile, questions!) } : {}),
      ...(answered?.exercises ? { answeredExercises: answered.exercises } : {}),
      demos: partDemos(dir, partId),
      video: partVideoInfo(dir, plan, partId),
      audio: partAudioInfo(dir, plan, partId),
      verdicts: readVerdicts(join(dir, "feedback", `${partId}.json`)),
    }, topic);
  };

  const quizApi = (res: ServerResponse, url: URL) => {
    const topic = url.searchParams.get("topic") ?? "";
    const partId = url.searchParams.get("part") ?? "";
    const dir = topicDir(topic);
    const plan = readPlan(dir);
    const diagnosis = partId === DIAGNOSIS;
    const final = partId === FINAL_QUIZ;
    if (!diagnosis && !final && !plan?.parts.some((p) => p.id === partId)) throw new HttpError(404, `part ${partId} is not in plan.json`);
    const questionsFile = diagnosis ? join(dir, "quiz.json") : final ? join(dir, "cuestionario-final.json") : join(dir, "mini-quiz", `${partId}.json`);
    const all = final ? readOpenFinalQuestions(dir) : readQuestions(questionsFile);
    if (!all) throw new HttpError(404, final ? `topic ${topic} has no versioned all-open final quiz` : `part ${partId} has no mini-quiz`);
    const answerFile = diagnosis ? join(dir, "quiz.answers.json") : final ? join(dir, "cuestionario-final.answers.json") : join(dir, "mini-quiz", `${partId}.answers.json`);
    const questions = diagnosis ? visibleDiagnosisQuestions(dir, all, answerFile) : all;
    const recorded = readAnswers(answerFile);
    const openMode = questions.some((q) => q.open);
    // The api/quiz payload the element reads follows the page: a stale file is no answered document (#416).
    const answered = !openMode && answersAnswerQuiz(recorded, questions, quizFingerprint(questions)) ? recorded : undefined;
    const openAnswered = openMode && (diagnosis ? Boolean(recorded?.openAnswers) : openAnswersAnswerQuiz(recorded, questions, false));
    const orderFor = final ? (_q: Question) => [] : diagnosis ? orderOf(diagnosisScope(topic)) : orderOf(miniScope(topic, partId));
    sendJson(res, 200, {
      questions: questions.map((q) => publicQuestion(q, orderFor(q))),
      ...(diagnosis || final ? {} : { exercises: partExercises(dir, partId, catalogueFor(dir).runners, answered !== undefined) }),
      ...(answered?.exercises ? { answeredExercises: answered.exercises } : {}),
      answered: openMode ? null : gradeRecorded(questions, answered, orderFor),
      ...(openAnswered ? { openFeedback: readOpenFeedback(dir, answerFile, questions) } : {}),
      verdicts: diagnosis ? readVerdicts(join(dir, "diagnostico-conceptos.json")) : final ? null : readVerdicts(join(dir, "feedback", `${partId}.json`)),
    });
  };

  const kitFile = (res: ServerResponse, name: string) => {
    // The visual engine is drawn by the same file the CLI uses, served beside
    // the kit so a note figure never carries a second copy of the renderer.
    const visual = /^visuals\/([\w-]+\.js)$/.exec(name);
    if (visual) {
      const contained = resolveContained(visualsDir, join(visualsDir, visual[1]));
      if (!contained.ok) throw new HttpError(404, "not found");
      return send(res, 200, MIME[extname(visual[1])], readFileSync(contained.targetReal), {
        "access-control-allow-origin": "*",
        "cache-control": "no-cache",
      });
    }
    if (!/^(?:fonts\/)?[\w-]+\.(js|css|woff2)$/.test(name)) throw new HttpError(404, "not found");
    const contained = resolveContained(kitDir, join(kitDir, name));
    if (!contained.ok) throw new HttpError(404, "not found");
    // A demo page is served with `sandbox allow-scripts`, which gives it the null
    // origin; without this the browser blocks the kit's fonts and the page falls back
    // to a different typeface than the notes it belongs to.
    send(res, 200, MIME[extname(name)], readFileSync(contained.targetReal), {
      "access-control-allow-origin": "*",
      // A demo page loads the kit without a version query; without this the browser
      // keeps the previous stylesheet for an hour and the page drifts from the notes.
      "cache-control": "no-cache",
    });
  };

  /** A quick explanation (`rapidos/<id>.md`): the same view, no engine and no quiz sidecar. */
  const quickPage = (res: ServerResponse, id: string) => {
    if (!safeTopic(id)) throw new HttpError(404, "not found");
    const dir = topicDir("rapidos");
    const contained = resolveContained(dir, join(dir, `${id}.md`));
    if (!contained.ok) throw new HttpError(404, `no quick note ${id}`);
    const markdown = withoutQuickKeys(obsidianToMarkdown(readFileSync(contained.targetReal, "utf8"), dir), orderOf(checkpointScope("rapidos", id)));
    const title = /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim() || id;
    page(res, title, {
      kind: "part",
      topic: "rapidos",
      part: "",
      note: id,
      title,
      topicTitle: "Rápidos",
      topicBase: `/${token}/`,
      markdown,
      quiz: null,
      answered: null,
      demos: [],
      video: null,
      verdicts: null,
    });
  };

  const finalPage = (res: ServerResponse, topic: string) => {
    const dir = topicDir(topic);
    const questions = readOpenFinalQuestions(dir);
    if (!questions) throw new HttpError(404, `topic ${topic} has no versioned all-open final quiz`);
    const plan = readPlan(dir);
    const answerFile = join(dir, "cuestionario-final.answers.json");
    const recorded = readAnswers(answerFile);
    page(res, "Cuestionario final", {
      kind: "final",
      topic,
      part: FINAL_QUIZ,
      title: "Cuestionario final",
      topicTitle: plan?.topic || topic,
      topicBase: `/${token}/${encodeURIComponent(topic)}/`,
      quiz: { questions: questions.map((q) => publicQuestion(q, [])) },
      answered: null,
      ...(recorded?.openAnswers ? { openFeedback: readOpenFeedback(dir, answerFile, questions) } : {}),
      demos: [],
      verdicts: null,
    }, topic);
  };

  const diagnosisPage = (res: ServerResponse, topic: string) => {
    const dir = topicDir(topic);
    const all = readQuestions(join(dir, "quiz.json"));
    if (!all) throw new HttpError(404, `topic ${topic} has no diagnosis quiz`);
    const plan = readPlan(dir);
    const orderFor = orderOf(diagnosisScope(topic));
    const answerFile = join(dir, "quiz.answers.json");
    const recorded = readAnswers(answerFile);
    const questions = visibleDiagnosisQuestions(dir, all, answerFile);
    const openMode = questions.some((q) => q.open);
    page(res, "Diagnóstico", {
      kind: "diagnosis",
      topic,
      title: "Diagnóstico",
      topicTitle: plan?.topic || topic,
      topicBase: `/${token}/${encodeURIComponent(topic)}/`,
      quiz: { questions: questions.map((q) => publicQuestion(q, orderFor(q))) },
      answered: openMode ? null : gradeRecorded(questions, recorded, orderFor),
      ...(openMode && recorded?.openAnswers ? { openFeedback: readOpenFeedback(dir, answerFile, questions) } : {}),
      demos: [],
      verdicts: readVerdicts(join(dir, "diagnostico-conceptos.json")),
    }, topic);
  };

  const audioView = (note: unknown): AudioSessionView => {
    const dir = audioDir(rootReal, note);
    return audioSessionView(dir, readAudioSession(dir), readAudioAnswers(dir));
  };

  const audioPage = (res: ServerResponse, note: string) => {
    const view = audioView(note);
    const audioBase = `/${token}/audios/${encodeURIComponent(note)}/`;
    page(res, view.titulo, {
      kind: "audio",
      title: view.titulo,
      topic: "audios",
      note,
      session: view,
      // Capsules travel through the file route, which answers Range requests.
      topicBase: `/${token}/audios/file/${encodeURIComponent(note)}/`,
      stateUrl: `${audioBase}estado`,
    });
  };

  const serveFile = (req: IncomingMessage, res: ServerResponse, topic: string, segments: string[]) => {
    const dir = topicDir(topic);
    if (segments.length === 0 || segments.some((s) => s === "" || s === "." || s === ".." || /[\\/\0]/.test(s))) {
      throw new HttpError(404, "not found");
    }
    let file = join(dir, ...segments);
    // A session serves its capsules and nothing else: the capsule or transcript of a block it declares.
    if (topic === "audios") file = audioCapsule(rootReal, segments);
    const contained = resolveContained(dir, file);
    if (!contained.ok) throw new HttpError(404, "not found");
    const codeDir = resolveContained(dir, join(dir, "codigo"));
    // Exercise files hold the hidden tests; the vault may sit on a case-insensitive drive.
    const target = contained.targetReal.toLowerCase();
    const requested = join(dir, ...segments).toLowerCase();
    const codeRoot = codeDir.ok ? codeDir.targetReal.toLowerCase() : join(dir, "codigo").toLowerCase();
    if (target === codeRoot || target.startsWith(codeRoot + sep)) throw new HttpError(404, "not found");
    // No route serves the question banks or the answer files, whatever the file is named (#272).
    if (holdsAnswers(dir, target, requested)) throw new HttpError(404, "not found");
    const stat = statSync(contained.targetReal);
    if (!stat.isFile()) throw new HttpError(404, "not found");
    const headers: Record<string, string> = {
      "content-type": MIME[extname(contained.targetReal).toLowerCase()] ?? "application/octet-stream",
      "accept-ranges": "bytes",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      // Demos and any other topic file run in an opaque origin: they cannot use the token routes.
      "content-security-policy": "sandbox allow-scripts",
    };
    // The reader frames a demo to the height it reports, so every demo page carries the reporter before </head> (#338).
    // The reporter is inline, so the saved copy keeps it as it keeps the demo's own script.
    if (isDemoPage(segments)) {
      const page = injectHeadLast(readFileSync(contained.targetReal, "utf8"), `<script>${readFileSync(join(KIT_DIR, "demo-height.js"), "utf8")}</script>`);
      const body = Buffer.from(page, "utf8");
      res.writeHead(200, { ...headers, "content-length": String(body.length) });
      res.end(body);
      return;
    }
    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      let start = match && match[1] !== "" ? Number(match[1]) : NaN;
      let end = match && match[2] !== "" ? Number(match[2]) : stat.size - 1;
      if (match && match[1] === "" && match[2] !== "") {
        start = Math.max(0, stat.size - Number(match[2]));
        end = stat.size - 1;
      }
      end = Math.min(end, stat.size - 1);
      if (!match || Number.isNaN(start) || start > end) {
        res.writeHead(416, { ...headers, "content-range": `bytes */${stat.size}` });
        res.end();
        return;
      }
      res.writeHead(206, { ...headers, "content-range": `bytes ${start}-${end}/${stat.size}`, "content-length": String(end - start + 1) });
      createReadStream(contained.targetReal, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { ...headers, "content-length": String(stat.size) });
    createReadStream(contained.targetReal).pipe(res);
  };

  const readBody = (req: IncomingMessage): Promise<string> =>
    new Promise((resolveBody, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size <= MAX_BODY_BYTES) chunks.push(chunk);
      });
      req.on("end", () =>
        size > MAX_BODY_BYTES ? reject(new HttpError(413, "body too large")) : resolveBody(Buffer.concat(chunks).toString("utf8")),
      );
      req.on("error", reject);
    });

  /** The learner reloads to see what was really stored; only said when something was. */
  const SAVED_HINT = "Recarga la página para ver las respuestas guardadas.";

  /** A legacy host with no topic lock refuses a second turn before any write. */
  const requireTurn = () => {
    const refused = options.refuseTurn?.();
    if (refused) throw new HttpError(409, refused);
  };

  /**
   * The topic's writer ticket, held across the reads, the answer-file write and the delivery.
   * A host without a per-topic lock keeps its old refusal; a studio queue says synchronously
   * whether this request joined it, so the bridge can answer before the ticket is granted.
   */
  const claimTopic = (topic: unknown): { ticket: Promise<WriterTicket | null>; queued: boolean } => {
    if (!options.lockTopic) {
      requireTurn();
      return { ticket: Promise.resolve(null), queued: false };
    }
    if (typeof topic !== "string") throw new HttpError(400, "topic must be a string");
    const claim = options.lockTopic(topic);
    if ("ticket" in claim) return { ticket: claim.ticket, queued: claim.queued === true };
    return { ticket: claim, queued: claim.queued === true };
  };

  /** The reader is told the work was accepted, not what it will eventually decide. */
  const queuedAck = (kind: string) => ({
    ok: true,
    queued: true,
    ...(kind === "audio" || kind === "video" || kind === "question" ? { sent: true } : {}),
  });

  const deliver = async (text: string) => {
    try {
      await pi.sendUserMessage(text, { deliverAs: "followUp" });
    } catch (err) {
      // The studio's own refusal is the answer: its Spanish message reaches the page as written.
      if (err instanceof HttpError) throw err;
      throw new HttpError(502, "No se pudo enviar al tutor; vuelve a intentarlo.");
    }
  };

  const executeCode = options.codeRunner ?? runCode;
  const openString = (raw: unknown, key: string, required: boolean, limit = MAX_TEXT_CHARS): string => {
    if (raw === undefined && !required) return "";
    if (typeof raw !== "string" || raw.length > limit || (required && raw.trim() === "")) {
      throw new HttpError(400, `${key} must be ${required ? "a non-empty " : ""}string of at most ${limit} characters`);
    }
    return raw;
  };

  /** T1's answer shape, built on the server: the browser cannot choose a submission path or a verdict. */
  const openAnswersFor = async (raw: unknown, questions: Question[], dir: string, runners: Record<string, Runner>, partial: boolean) => {
    if (!isRecord(raw) || Object.keys(raw).length === 0) throw new HttpError(400, "openAnswers must be a non-empty object");
    const byId = new Map(questions.filter((q) => q.open).map((q) => [q.id, q]));
    // Diagnosis rounds answer a subset; a mini-quiz answers every item just as its letter-keyed form did.
    if (Object.keys(raw).some((id) => !byId.has(id))) throw new HttpError(400, "openAnswers names an unknown question");
    if (!partial && Object.keys(raw).length !== byId.size) throw new HttpError(400, "every open question must be answered");
    const answers: Record<string, OpenAnswer> = {};
    const runs: Record<string, { saved: string; aprobados: number; total: number }> = {};
    for (const [id, value] of Object.entries(raw)) {
      const q = byId.get(id);
      if (!q?.open) throw new HttpError(400, `unknown open question id: ${id}`);
      if (!isRecord(value)) throw new HttpError(400, `open answer ${id} must be an object`);
      const keys = Object.keys(value);
      const allowed = ["kind", "text", "code", "explanation", "submission", "confidence", "noEvidence"];
      if (keys.some((key) => !allowed.includes(key))) throw new HttpError(400, `unknown field in open answer ${id}`);
      if (keys.includes("submission")) throw new HttpError(400, `open answer ${id} cannot name its own submission`);
      if (value.kind !== q.open.kind) throw new HttpError(400, `open answer ${id} is ${String(value.kind)}, want ${q.open.kind}`);
      const confidence = openString(value.confidence, `confidence for ${id}`, false, 40);
      if (confidence && !Object.hasOwn(CONFIDENCE, confidence)) throw new HttpError(400, `unknown confidence for ${id}`);
      const answer: OpenAnswer = { kind: value.kind as string, ...(confidence ? { confidence } : {}) };
      if (value.noEvidence === true) {
        if (keys.some((key) => ["text", "code", "explanation", "submission"].includes(key))) {
          throw new HttpError(400, `open answer ${id} declares no evidence but carries answer content`);
        }
        answers[id] = { ...answer, noEvidence: true };
        continue;
      }
      if (value.noEvidence !== undefined) throw new HttpError(400, `open answer ${id} has an invalid noEvidence value`);
      if (q.open.kind === "text") {
        answers[id] = { ...answer, text: openString(value.text, `text for ${id}`, true) };
        continue;
      }
      const code = openString(value.code, `code for ${id}`, true, MAX_CODE_CHARS);
      const explanation = openString(value.explanation, `explanation for ${id}`, true);
      let file: string;
      try { file = exerciseFile(dir, id); }
      catch (error) {
        if (error instanceof CodeRunError) throw new HttpError(400, `open question ${id} has no executable exercise`);
        throw error;
      }
      const ex = readExercise(file, viewRunners(dir, runners));
      const runner = runners[ex.lenguaje];
      if (!runner) throw new HttpError(422, `no runner for ${ex.lenguaje}`);
      const result = await executeCode({
        runner, code, tests: ex.tests, limitSeconds: ex.limite_segundos,
        ...(ex.setupFile ? { setupFileContent: readSeed(dirname(file), ex.setupFile) } : {}),
      });
      if (result.total < 1) throw new HttpError(422, `the code for ${id} could not be executed here`);
      const savedFile = saveSubmission(dirname(file), { ...result, lenguaje: ex.lenguaje, codigo: code });
      const saved = relative(dir, savedFile).split(sep).join("/");
      answers[id] = { ...answer, code, explanation, submission: saved };
      runs[id] = { saved, aprobados: result.aprobados, total: result.total };
    }
    return { answers, runs };
  };

  const openMessage = (header: string, saved: string, questions: Question[], answers: Record<string, OpenAnswer>, runs: Record<string, { saved: string; aprobados: number; total: number }>, verdictRel: string): string => {
    const lines = [header, `Respuestas desarrolladas guardadas en ${saved}. Corrígele con el contrato privado de evaluación; no hay clave de respuesta.`];
    for (const q of questions.filter((question) => answers[question.id])) {
      const answer = answers[q.id];
      lines.push(`- ${q.id}: ${q.enunciado}`);
      lines.push(`  Operación: ${q.open!.operation} · profundidad ${q.open!.depth} · centralidad ${q.open!.centrality} · conceptos ${q.open!.concepts.join(", ")}`);
      for (const cr of q.open!.criteria) lines.push(`  Criterio ${cr.id} (solo tutor): ${cr.rubric}`);
      if (answer.noEvidence) lines.push("  Respuesta: No sé todavía (sin texto, código ni explicación inventados)");
      else {
        if (answer.text) lines.push(`  Texto: ${indented(answer.text)}`);
        if (answer.code) lines.push(`  Código:\n${indented(answer.code)}`);
        if (answer.explanation) lines.push(`  Explicación: ${indented(answer.explanation)}`);
        const run = runs[q.id];
        if (run) lines.push(`  Entrega: ${run.saved} · pruebas ${run.aprobados}/${run.total}`);
      }
      if (answer.confidence) lines.push(`  Confianza del alumno (informativa): ${CONFIDENCE[answer.confidence]}`);
    }
    lines.push(`Veredicto derivado: ${verdictRel}`);
    return withOpenResponseContract(lines.join("\n"));
  };

  const pendingOpenFeedback = (answers: Record<string, OpenAnswer>): OpenFeedback[] =>
    Object.keys(answers).map((id) => ({ id, verdict: "pending", evidence: "", criteria: [], next: openNext("pending", [], {}) }));

  const openSubmit = async (
    payload: Record<string, unknown>, dir: string, header: string, saved: string,
    questions: Question[], partial: boolean, answer: (body: unknown) => void,
  ) => {
    if (questions.some((q) => !q.open)) throw new HttpError(400, "an assessment cannot mix open and multiple-choice items");
    if (payload.answers !== undefined || payload.reasoning !== undefined || payload.ownWords !== undefined) {
      throw new HttpError(400, "an open assessment takes openAnswers, not letters or reasoning by choice");
    }
    const runners = catalogueFor(dir).runners;
    const { answers, runs } = await openAnswersFor(payload.openAnswers, questions, dir, runners, partial);
    const file = join(dir, saved);
    const recorded = readAnswers(file);
    if (recorded && Object.keys(recorded.answers).length) {
      throw new HttpError(409, `A legacy answer file owns ${saved}; regenerate the assessment before answering it as open. ${SAVED_HINT}`);
    }
    const fingerprint = quizFingerprint(questions);
    if (recorded?.openAnswers) {
      const byId = new Map(questions.map((q) => [q.id, q]));
      const repeated = Object.keys(answers).find((id) => recorded.openAnswers![id]);
      if (repeated) throw new HttpError(409, `Ya respondiste ${repeated}. ${SAVED_HINT}`);
      if (!partial && recorded.quiz !== fingerprint) throw new HttpError(409, `These answers belong to another quiz. ${SAVED_HINT}`);
      if (Object.entries(recorded.openAnswers).some(([id]) => !byId.has(id) || recorded.openQuiz?.[id] !== quizFingerprint([byId.get(id)!]))) {
        throw new HttpError(409, `These answers belong to another quiz. ${SAVED_HINT}`);
      }
    }
    writeOpenAnswers(file, recorded, answers, questions);
    const verdictRel = openVerdictRel(saved);
    await deliver(openMessage(header, saved, questions, answers, runs, verdictRel));
    answer({ open: true, queued: false, results: Object.keys(answers).map((id) => ({ id, verdict: "pending" })), openFeedback: pendingOpenFeedback(answers), saved });
  };

  const writeOpenAnswers = (file: string, recorded: AnswerFile | undefined, answers: Record<string, OpenAnswer>, questions: Question[]) => {
    const openAnswers = { ...(recorded?.openAnswers ?? {}), ...answers };
    const openQuiz = { ...(recorded?.openQuiz ?? {}) };
    for (const q of questions) if (answers[q.id]) openQuiz[q.id] = quizFingerprint([q]);
    writeAtomic(file, `${JSON.stringify({
      razonamientos: recorded?.razonamientos ?? {},
      quiz: quizFingerprint(questions),
      openAnswers,
      openQuiz,
    }, null, 2)}\n`);
  };

  const codeRequest = async (
    res: ServerResponse, payload: Record<string, unknown>, submit: boolean,
    claim: { ticket: Promise<WriterTicket | null>; queued: boolean } = { ticket: Promise.resolve(null), queued: false },
  ) => {
    if (claim.queued) sendJson(res, 202, queuedAck("code"));
    const ticket = await claim.ticket;
    try {
    const dir = topicDir(payload.topic);
    const file = exerciseFile(dir, payload.exercise);
    const runners = catalogueFor(dir).runners;
    const ex = readExercise(file, viewRunners(dir, runners));
    if (typeof payload.code !== "string") throw new HttpError(400, "code must be a string");
    if (payload.input !== undefined && (typeof payload.input !== "string" || payload.input.length > 100_000)) throw new HttpError(400, "input must be a string of at most 100000 characters");
    const note = optionalText(payload, "note");
    const tests = submit ? ex.tests : payload.input !== undefined ? [{ nombre: "Entrada libre", entrada: payload.input as string }] : ex.tests.filter((t) => !t.oculto);
    const runner = runners[ex.lenguaje];
    let result: RunResult;
    if (!runner) result = unavailableRun(exerciseNotice(ex.lenguaje));
    else {
      try {
        result = await executeCode({
          runner, code: payload.code, tests, limitSeconds: ex.limite_segundos,
          ...(ex.setupFile ? { setupFileContent: readSeed(dirname(file), ex.setupFile) } : {}),
        });
      } catch (error) {
        // A missing image, a stopped daemon or an absent docker binary is a truthful notice,
        // never a dead end and never a score for tests that did not run (#344).
        if (!(error instanceof CodeRunError)) throw error;
        result = unavailableRun(failedRunNotice(ex.lenguaje, error, runners));
      }
    }
    if (!submit) return sendJson(res, 200, forPage(result));
    // The run takes seconds: a turn may have started meanwhile. A submission the studio will refuse
    // leaves no file, so the lock is asked again right before anything is written.
    requireTurn();
    const savedFile = saveSubmission(dirname(file), { ...result, lenguaje: ex.lenguaje, codigo: payload.code, ...(note ? { nota: note } : {}) });
    const saved = relative(dir, savedFile).split(sep).join("/");
    const score = result.aviso ? "sin ejecución" : `${result.aprobados}/${result.total}`;
    const lines = [`[Vista HTML · ${payload.topic} · código ${payload.exercise}]`, `Guardado: ${saved}`, `Resultado: ${score}`];
    if (result.aviso) lines.push(result.aviso);
    else lines.push(`Compilación: ${result.compilacion.ok ? "correcta" : "error"}`, result.compilacion.salida);
    for (const r of result.resultados) {
      lines.push(`${r.nombre}${r.oculto ? " (oculto)" : ""}: ${r.estado}`);
      if (r.estado !== "correcto") lines.push(`Esperado: ${r.esperado ?? ""}\nObtenido: ${r.obtenido ?? ""}\nErrores: ${r.errores ?? ""}`);
    }
    lines.push("", `\`\`\`${ex.lenguaje}\n${payload.code}\n\`\`\``);
    if (note) lines.push(quote(note));
    lines.push("Revisa la corrección según las pruebas, el enfoque, la legibilidad y los errores típicos. Inyecta la corrección en la nota del tema como de costumbre.");
    await deliver(lines.join("\n"));
    if (!claim.queued) sendJson(res, 200, { ...forPage(result), saved, score });
    } finally { ticket?.release(); }
  };

  const codeRun = async (req: IncomingMessage, res: ServerResponse) => {
    if (!allowedOrigins().has(String(req.headers.origin ?? ""))) throw new HttpError(403, "foreign origin");
    if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) throw new HttpError(415, "JSON only");
    let payload: unknown;
    try { payload = JSON.parse(await readBody(req)); } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, "body is not JSON");
    }
    if (!isRecord(payload) || Object.keys(payload).some((k) => !["topic", "exercise", "code", "input"].includes(k))) throw new HttpError(400, "unknown field");
    return codeRequest(res, payload, false);
  };

  /** The merged catalogue with this machine's image state; a GET, so it can never pull anything. */
  const runnersApi = async (res: ServerResponse, url: URL) => {
    const topic = url.searchParams.get("topic");
    const catalogue = catalogueFor(topic ? topicDir(topic) : undefined);
    sendJson(res, 200, await runnerList(catalogue));
  };

  /** A pull is always an explicit POST from a button; the state is polled with a GET. */
  const pullApi = async (req: IncomingMessage, res: ServerResponse, url: URL, post: boolean) => {
    const language = post ? undefined : url.searchParams.get("language");
    const topic = post ? undefined : url.searchParams.get("topic");
    let payload: Record<string, unknown> = {};
    if (post) {
      if (!allowedOrigins().has(String(req.headers.origin ?? ""))) throw new HttpError(403, "foreign origin");
      if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) throw new HttpError(415, "JSON only");
      const raw: unknown = JSON.parse(await readBody(req));
      if (!isRecord(raw) || Object.keys(raw).some((k) => !["language", "topic"].includes(k))) throw new HttpError(400, "unknown field");
      payload = raw;
    }
    const name = typeof payload.language === "string" ? payload.language : language;
    if (typeof name !== "string" || !/^[\w+-]+$/.test(name)) throw new HttpError(400, "language must be a runner name");
    const topicName = typeof payload.topic === "string" ? payload.topic : topic ?? undefined;
    const catalogue = catalogueFor(topicName ? topicDir(topicName) : undefined);
    const runner = catalogue.runners[name];
    if (!runner) throw new HttpError(404, `no runner is declared for «${name}»`);
    if (!post) {
      const state = pullState(name);
      return sendJson(res, 200, state ?? { language: name, image: runner.image, state: "idle", message: "", at: 0 });
    }
    sendJson(res, 200, await pullRunnerImage(name, runner));
  };

  const codePage = (res: ServerResponse, topic: string, id: string) => {
    const dir = topicDir(topic);
    const file = exerciseFile(dir, id);
    const runners = catalogueFor(dir).runners;
    const ex = readExercise(file, viewRunners(dir, runners));
    const runner = runners[ex.lenguaje];
    page(res, ex.titulo, { kind: "code", topic, title: ex.titulo,
      exercise: { ...publicExercise(ex), id, ejecutable: Boolean(runner), ...(runner ? {} : { aviso: exerciseNotice(ex.lenguaje) }) },
      file: runner?.file ?? "",
      ...readSubmissions(dirname(file)), runUrl: `/${token}/api/code/run`, topicBase: `/${token}/${encodeURIComponent(topic)}/`, topicTitle: readPlan(dir)?.topic || topic }, topic);
  };

  const audioSubmit = async (
    res: ServerResponse, payload: Record<string, unknown>,
    kind: "audio-previas" | "audio-explicacion" | "audio-desarrollo",
    claim: { ticket: Promise<WriterTicket | null>; queued: boolean },
  ) => {
    const note = optionalText(payload, "note");
    if (claim.queued) sendJson(res, 202, queuedAck(kind));
    const ticket = await claim.ticket;
    const answer = (body: unknown) => { if (!claim.queued) sendJson(res, 200, body); };
    try {
      const dir = audioDir(rootReal, note);
      const session = readAudioSession(dir);
      const file = join(dir, "respuestas.json");
      const recorded = readAudioAnswers(dir);
      const saved = `audios/${note}/respuestas.json`;
      if (kind === "audio-previas") {
        const raw = payload.answers;
        if (!isRecord(raw)) throw new HttpError(400, "answers must be an object of text by question id");
        const ids = session.bloques.flatMap((block) => block.preguntas.map((question) => question.id));
        for (const [id, text] of Object.entries(raw)) {
          if (!ids.includes(id)) throw new HttpError(400, `unknown question id: ${id}`);
          if (typeof text !== "string" || text.length > MAX_TEXT_CHARS) {
            throw new HttpError(400, `answer ${id} must be text of at most ${MAX_TEXT_CHARS} characters`);
          }
        }
        if (Object.keys(raw).length !== ids.length) throw new HttpError(400, "every question must be answered exactly once");
        if (Object.keys(recorded.previas).length > 0) throw new HttpError(409, `Ya respondiste las preguntas iniciales. ${SAVED_HINT}`);
        const answers = Object.fromEntries(ids.map((id) => [id, raw[id] as string]));
        const lines = [
          `[Vista HTML · audios · ${note} · preguntas]`,
          "Respuestas a las preguntas iniciales:",
          ...ids.flatMap((id) => [`- ${id}:`, quote(answers[id])]),
          `Escribe en audios/${note}/veredictos.json los veredictos de las preguntas iniciales: un estado (claro, dudoso o laguna) y una evidencia citada literalmente de lo que dijiste para cada concepto. Produce también la cápsula de cada bloque que no quede con todos los conceptos claros (motor de audio: skill learnings-audio, perfil capsule):`,
          ...session.bloques.map((block) => `- ${block.id}: spec tools/audio/specs/audio-${note}-${block.id}.json; entrega audios/${note}/${block.id}.m4a con transcripción audios/${note}/${block.id}.srt`),
        ];
        await storeAndDeliver(file, { ...recorded, previas: answers }, lines.join("\n"), deliver);
        answer({ saved, sent: true });
        return;
      }
      const blockId = payload.block;
      if (typeof blockId !== "string") throw new HttpError(400, "block is required");
      const block = session.bloques.find((entry) => entry.id === blockId);
      if (!block) throw new HttpError(400, `unknown block id: ${blockId}`);
      // A block with development questions is judged on those answers only, so the single
      // explanation would be stored, acknowledged and never read.
      if (kind === "audio-explicacion" && block.desarrollo) {
        throw new HttpError(400, `block ${blockId} asks desarrollo questions: send those, not an explanation`);
      }
      if (kind === "audio-desarrollo") {
        if (!block.desarrollo) throw new HttpError(400, `block ${blockId} has no desarrollo questions`);
        const raw = payload.answers;
        if (!isRecord(raw)) throw new HttpError(400, "answers must be an object of text by question id");
        const ids = block.desarrollo.map((question) => question.id);
        for (const [id, text] of Object.entries(raw)) {
          if (!ids.includes(id)) throw new HttpError(400, `unknown question id: ${id}`);
          if (typeof text !== "string" || text.length > MAX_TEXT_CHARS) {
            throw new HttpError(400, `answer ${id} must be text of at most ${MAX_TEXT_CHARS} characters`);
          }
          if (text.trim() === "") throw new HttpError(400, `answer ${id} must not be empty`);
        }
        if (Object.keys(raw).length !== ids.length) throw new HttpError(400, "every question must be answered exactly once");
        const estado = audioSessionView(dir, session, recorded).bloques.find((entry) => entry.id === blockId)!.estado;
        if (estado !== "escuchar") throw new HttpError(409, `El bloque ${blockId} no está en estado escuchar (está en ${estado}).`);
        const answers = Object.fromEntries(ids.map((id) => [id, raw[id] as string]));
        const lines = [
          `[Vista HTML · audios · ${note} · desarrollo · ${blockId}]`,
          `Preguntas de desarrollo de ${blockId}:`,
          ...ids.flatMap((id) => [`- ${id}:`, quote(answers[id])]),
          `Escribe en audios/${note}/veredictos.json los veredictos de desarrollo de este bloque en desarrollo: uno por concepto, con bloque, codigo, estado (claro, dudoso o laguna), evidencia citada literalmente de la respuesta a su pregunta y corrección de dos o tres líneas.`,
        ];
        await storeAndDeliver(file, { ...recorded, desarrollo: { ...(recorded.desarrollo ?? {}), [blockId]: answers } }, lines.join("\n"), deliver);
        answer({ saved, sent: true });
        return;
      }
      const text = optionalText(payload, "text").trim();
      if (text === "") throw new HttpError(400, "text must not be empty");
      const estado = audioSessionView(dir, session, recorded).bloques.find((entry) => entry.id === blockId)!.estado;
      if (estado !== "escuchar") throw new HttpError(409, `El bloque ${blockId} no está en estado escuchar (está en ${estado}).`);
      const lines = [
        `[Vista HTML · audios · ${note} · explicación · ${blockId}]`,
        `Explicación de ${blockId}:`,
        quote(text),
        `Escribe en audios/${note}/veredictos.json un veredicto por concepto de este bloque: estado (claro, dudoso o laguna), evidencia citada literalmente de lo que dijiste y corrección de dos o tres líneas.`,
      ];
      await storeAndDeliver(file, { ...recorded, explicaciones: { ...recorded.explicaciones, [blockId]: text } }, lines.join("\n"), deliver);
      answer({ saved, sent: true });
    } finally { ticket?.release(); }
  };

  const submit = async (req: IncomingMessage, res: ServerResponse) => {
    if (!allowedOrigins().has(String(req.headers.origin ?? ""))) throw new HttpError(403, "foreign origin");
    if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) throw new HttpError(415, "JSON only");
    const raw = await readBody(req);
    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      throw new HttpError(400, "body is not JSON");
    }
    if (!isRecord(payload) || typeof payload.kind !== "string" || !(payload.kind in ALLOWED_KEYS)) {
      throw new HttpError(400, "unknown kind");
    }
    const kind = payload.kind;
    const unknownKey = Object.keys(payload).find((key) => !ALLOWED_KEYS[kind].has(key));
    if (unknownKey) throw new HttpError(400, `unknown field: ${unknownKey}`);
    const audioKind = kind === "audio-previas" || kind === "audio-explicacion" || kind === "audio-desarrollo";
    if (audioKind && payload.topic !== "audios") throw new HttpError(400, "topic must be audios");
    const claim = claimTopic(payload.topic);
    if (audioKind) return audioSubmit(res, payload, kind, claim);
    if (kind === "code") return codeRequest(res, payload, true, claim);
    if (claim.queued) sendJson(res, 202, queuedAck(kind));
    // The topic's writer owns the answer file from here until the delivery is accepted.
    const ticket = await claim.ticket;
    const answer = (body: unknown) => { if (!claim.queued) sendJson(res, 200, body); };
    try {
    const dir = topicDir(payload.topic);
    const topic = payload.topic as string;
    const plan = readPlan(dir);
    const partId = payload.part;
    if (partId !== undefined && (typeof partId !== "string" ||
      !(partId === FINAL_QUIZ && kind === "final" || plan?.parts.some((p) => p.id === partId)))) {
      throw new HttpError(400, "part is not in plan.json");
    }
    // Both request branches name a file of a part, so a plan is needed; an absent
    // plan already threw above whenever a part was named.
    const partPlan = plan ?? { parts: [] };

    if (kind === "audio") {
      if (typeof partId !== "string") throw new HttpError(400, "part is required");
      if (!isAudioStyle(payload.style)) {
        throw new HttpError(400, `style must be one of ${AUDIO_STYLES.join(", ")}`);
      }
      const header = ["Vista HTML", topic, partId, `audio · ${payload.style}`].join(" · ");
      await deliver(
        `[${header}]\nLa persona pide el audio de esta parte en estilo ${payload.style}: escríbelo y prodúcelo con el motor de audio (skill learnings-audio), con la spec en tools/audio/specs/${topic}-${partId}-${payload.style}.json y la entrega en ${audioFile(partPlan, partId, payload.style)}.`,
      );
      answer({ sent: true });
      return;
    }

    if (kind === "video") {
      if (typeof partId !== "string") throw new HttpError(400, "part is required");
      const header = ["Vista HTML", topic, partId, "video"].join(" · ");
      await deliver(
        `[${header}]\nLa persona pide el video de esta parte: prodúcelo con el pipeline de learnings-video (video-distill.md) y guárdalo en ${partVideo(partPlan, partId)}.`,
      );
      answer({ sent: true });
      return;
    }

    if (kind === "question") {
      const text = optionalText(payload, "text");
      if (text.trim() === "") throw new HttpError(400, "text must not be empty");
      const demo = payload.demo;
      if (demo !== undefined && (typeof demo !== "string" || !/^[\w.-]+\.html$/.test(demo))) {
        throw new HttpError(400, "demo must be a demo file name");
      }
      const header = ["Vista HTML", topic, partId, "pregunta", demo && `demo ${demo}`].filter(Boolean).join(" · ");
      await deliver(`[${header}]\nPregunta de la persona:\n${quote(text)}`);
      answer({ sent: true });
      return;
    }

    if (kind === "quick-quiz") {
      // #276: the page holds no key, so the bridge grades the pick against the checkpoint the tutor wrote.
      const id = optionalText(payload, "id");
      if (id === "") throw new HttpError(400, "id is required for quick-quiz");
      const chosen = optionalText(payload, "chosen").toUpperCase();
      if (!CHOICES.has(chosen)) throw new HttpError(400, "chosen must be one of A, B, C, D, E");
      const noteId = optionalText(payload, "note");
      const quick = topic === "rapidos";
      let found: Map<string, QuickCheckpoint>;
      let saved: string;
      let page_ = "";
      if (quick) {
        if (noteId === "" || !safeTopic(noteId)) throw new HttpError(400, "note is required for a quick note");
        const rapidos = topicDir("rapidos");
        const contained = resolveContained(rapidos, join(rapidos, `${noteId}.md`));
        if (!contained.ok) throw new HttpError(404, `no quick note ${noteId}`);
        found = pageCheckpoints(readFileSync(contained.targetReal, "utf8"));
        saved = `rapidos/${noteId}.answers.json`;
        page_ = noteId;
      } else {
        if (typeof partId !== "string") throw new HttpError(400, "part is required");
        if (!plan) throw new HttpError(404, `part ${partId} has no page with checkpoints`);
        const index = plan.parts.findIndex((p) => p.id === partId);
        const rich = richPage(dir, plan, partId);
        const noteFile = partNote(dir, plan, partId);
        if (!rich && !noteFile) throw new HttpError(404, `part ${partId} has no page with checkpoints`);
        // The learner's page is the tutor's page when that one serves and the note otherwise: both can carry checkpoints.
        found = new Map([
          ...(noteFile ? pageCheckpoints(readFileSync(noteFile, "utf8")) : []),
          ...(rich ? pageCheckpoints(readFileSync(rich, "utf8")) : []),
        ]);
        saved = `explicaciones/Parte ${index + 1} - ${plan.parts[index]!.slug}.qq.answers.json`;
        page_ = partId;
      }
      const checkpoint = found.get(id);
      if (!checkpoint) throw new HttpError(404, `no checkpoint ${id} on this page`);
      const question = asQuestion(checkpoint);
      const orderFor = orderOf(checkpointScope(topic, page_));
      if (!(chosen in question.options)) throw new HttpError(400, `invalid option for ${id}`);
      const graded = grade(question, tutorLetter(question, orderFor(question), chosen));
      const shown = shownAnswer(question, orderFor(question), graded);
      const file = quick ? join(rootReal, saved) : join(dir, saved);
      const recorded = readAnswers(file) ?? { answers: {}, razonamientos: {} };
      // A checkpoint is answered once: a reload of the same page shows the verdict it already got.
      if (checkpoint.id in recorded.answers) throw new HttpError(409, `Ya respondiste este punto de la explicación. ${SAVED_HINT}`);
      writeAnswers(file, { answers: { ...recorded.answers, [checkpoint.id]: graded.chosen }, razonamientos: recorded.razonamientos });
      const said = checkpoint.explicacion?.trim() ?? "";
      const por_que = shown.ok
        ? (said === "" ? "Acierto" : `Acierto: ${said}`)
        : `Fallo (eligió ${shown.chosen}, correcta: ${shown.correct}): ${said === "" ? "No consolidó el concepto." : said}`;
      const tele = recordQuizTelemetry(rootReal, {
        id: checkpoint.id,
        punto: checkpoint.punto,
        categoria: checkpoint.categoria,
        pregunta: checkpoint.pregunta,
        respuesta_alumno: shown.chosen,
        respuesta_correcta: shown.correct,
        ok: shown.ok,
        por_que,
        tema: topic,
        ...(quick ? {} : { parte: partId }),
      });
      const header = ["Vista HTML", topic, page_, "quiz rápido", checkpoint.punto].filter(Boolean).join(" · ");
      const lines = [
        `[${header}]`,
        `Pregunta: ${checkpoint.pregunta}`,
        `Resultado: ${shown.ok ? "✔ Correcto" : "✘ Incorrecto"} (Eligió: ${shown.chosen} «${shown.chosenText}», Correcta: ${shown.correct} «${shown.correctText}»)`,
        `Categoría: ${checkpoint.categoria}`,
      ];
      if (said !== "") lines.push(`Explicación: ${said}`);
      lines.push(`Guardado en ${saved}`);
      await deliver(lines.join("\n"));
      answer({ id: checkpoint.id, chosen: shown.chosen, correct: shown.correct, ok: shown.ok, explicacion: said, saved, telemetry: tele });
      return;
    }

    if (kind === "final") {
      if (partId !== FINAL_QUIZ) throw new HttpError(400, `part must be ${FINAL_QUIZ}`);
      const questions = readOpenFinalQuestions(dir);
      if (!questions) throw new HttpError(404, `topic ${topic} has no versioned all-open final quiz`);
      return openSubmit(payload, dir, `[Vista HTML · ${topic} · ${FINAL_QUIZ} · cuestionario final]`, "cuestionario-final.answers.json", questions, false, answer);
    }

    if (kind === "mini-quiz") {
      if (typeof partId !== "string") throw new HttpError(400, "part is required");
      const questions = readQuestions(join(dir, "mini-quiz", `${partId}.json`));
      if (!questions) throw new HttpError(400, `part ${partId} has no mini-quiz`);
      if (questions.some((q) => q.open)) {
        return openSubmit(payload, dir, `[Vista HTML · ${topic} · ${partId} · mini-quiz]`, `mini-quiz/${partId}.answers.json`, questions, false, answer);
      }
      const orderFor = orderOf(miniScope(topic, partId));
      const answers = checkAnswers(payload.answers, questions, true, orderFor);
      const reasoning = optionalReasoning(payload.reasoning, answers);
      const ownWords = optionalText(payload, "ownWords");
      const runners = catalogueFor(dir).runners;
      const declared = partExercises(dir, partId, runners);
      const exercises = exerciseAnswers(payload.exercises, declared);
      const saved = `mini-quiz/${partId}.answers.json`;
      const file = join(dir, saved);
      // What decides «already answered» is the quiz on disk, not a file existing: a regeneration replaces
      // the quiz and archives the answers that answered the old one, so the learner answers the new quiz
      // here. Only answers that answer this very quiz are a second answer (#416).
      const fingerprint = quizFingerprint(questions);
      if (answersAnswerQuiz(readAnswers(file), questions, fingerprint)) {
        throw new HttpError(409, `Ya respondiste el mini-quiz de esta parte. ${SAVED_HINT}`);
      }
      const ordered = Object.fromEntries(questions.map((q) => [q.id, answers[q.id]]));
      writeAnswers(file, {
        quiz: fingerprint,
        answers: ordered,
        razonamientos: Object.fromEntries(questions.map((q) => [q.id, reasoning[q.id]])),
        ...(Object.keys(exercises).length ? { exercises } : {}),
      });
      const graded = questions.map((q) => grade(q, ordered[q.id]));
      const shown = questions.map((q, i) => shownAnswer(q, orderFor(q), graded[i]));
      const lines = quizMessage(`[Vista HTML · ${topic} · ${partId} · mini-quiz]`, saved, shown, reasoning);
      if (ownWords.trim()) lines.push("", "Vuelco con mis palabras:", quote(ownWords));
      lines.push(...exerciseMessage(declared, exercises));
      await deliver(lines.join("\n"));
      const exerciseSolutions = Object.fromEntries(partExercises(dir, partId, runners, true)
        .flatMap((ex) => typeof ex.solucion === "string" ? [[ex.id, ex.solucion]] : []));
      answer({
        results: shown.map(({ id, chosen, correct, ok }) => ({ id, chosen, correct, ok })),
        score: `${graded.filter((r) => r.ok).length}/${graded.length}`,
        saved,
        ...(Object.keys(exerciseSolutions).length ? { exerciseSolutions } : {}),
      });
      return;
    }

    const all = readQuestions(join(dir, "quiz.json"));
    if (!all) throw new HttpError(400, `topic ${topic} has no diagnosis quiz`);
    if (all.some((q) => q.open)) {
      const questions = visibleDiagnosisQuestions(dir, all, join(dir, "quiz.answers.json"));
      return openSubmit(payload, dir, `[Vista HTML · ${topic} · diagnóstico]`, "quiz.answers.json", questions, true, answer);
    }
    const questions = all;
    const orderFor = orderOf(diagnosisScope(topic));
    const answers = checkAnswers(payload.answers, questions, false, orderFor);
    const reasoning = optionalReasoning(payload.reasoning, answers);
    const saved = "quiz.answers.json";
    const file = join(dir, saved);
    const recorded = readAnswers(file) ?? { answers: {}, razonamientos: {} };
    const repeated = Object.keys(answers).find((id) => id in recorded.answers);
    if (repeated) throw new HttpError(409, `Ya respondiste esa pregunta del diagnóstico. ${SAVED_HINT}`);
    writeAnswers(file, {
      answers: { ...recorded.answers, ...answers },
      razonamientos: { ...recorded.razonamientos, ...reasoning },
    });
    const asked = questions.filter((q) => q.id in answers);
    const graded = asked.map((q) => grade(q, answers[q.id]));
    const shown = asked.map((q, i) => shownAnswer(q, orderFor(q), graded[i]));
    await deliver(quizMessage(`[Vista HTML · ${topic} · diagnóstico]`, saved, shown, reasoning).join("\n"));
    answer({ results: shown.map(({ id, chosen, correct, ok }) => ({ id, chosen, correct, ok })), score: `${graded.filter((r) => r.ok).length}/${graded.length}`, saved });
    } finally { ticket?.release(); }
  };

  // A draft preview draws what the author is typing without touching the vault: the
  // studio posts the body, gets a URL, and points its preview frame at it. Keys are
  // random capabilities that expire, and nothing here is ever written to disk. The
  // author sees the same reader page, so a broken deck still previews and only
  // «Guardar» can write.
  const drafts = new Map<string, { html: string; at: number }>();
  const DRAFT_TTL_MS = 2 * 60 * 60 * 1000;
  const DRAFT_MAX_CHARS = 200_000;
  const pruneDrafts = () => {
    const now = Date.now();
    for (const [key, entry] of drafts) if (now - entry.at > DRAFT_TTL_MS) drafts.delete(key);
  };
  const draftPost = async (req: IncomingMessage, res: ServerResponse) => {
    // A browser always sends Origin on a POST, so a missing one is the studio's own
    // server call; anything from a page must still come from an allowed origin.
    if (req.headers.origin !== undefined && !allowedOrigins().has(String(req.headers.origin))) throw new HttpError(403, "foreign origin");
    if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) throw new HttpError(415, "JSON only");
    let payload: unknown;
    try { payload = JSON.parse(await readBody(req)); } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, "body is not JSON");
    }
    if (!isRecord(payload) || Object.keys(payload).some((k) => !["title", "body"].includes(k))) throw new HttpError(400, "unknown field");
    const markdown = payload.body;
    if (typeof markdown !== "string") throw new HttpError(400, "body must be a string");
    if (markdown.length > DRAFT_MAX_CHARS) throw new HttpError(413, "draft too long");
    const written = typeof payload.title === "string" ? payload.title.trim() : "";
    const title = written || /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim() || "Borrador";
    pruneDrafts();
    const key = randomBytes(16).toString("hex");
    drafts.set(key, {
      html: pageHtml(title, { kind: "part", topic: "rapidos", part: "", title, topicTitle: "Rápidos", topicBase: `/${token}/`, markdown, quiz: null, answered: null, demos: [], app: null, verdicts: null }),
      at: Date.now(),
    });
    sendJson(res, 200, { url: `/${token}/borrador/${key}` });
  };
  const draftPage = (res: ServerResponse, key: string) => {
    pruneDrafts();
    const entry = drafts.get(key);
    if (!entry) throw new HttpError(404, "no draft");
    send(res, 200, "text/html; charset=utf-8", entry.html, { "content-security-policy": pageCsp, "cache-control": "no-store" });
  };

  const route = async (req: IncomingMessage, res: ServerResponse) => {
    if (!allowedHosts().has(String(req.headers.host ?? ""))) throw new HttpError(403, "host not allowed");
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    let segments: string[];
    try {
      segments = url.pathname.split("/").slice(1).map(decodeURIComponent);
    } catch {
      throw new HttpError(404, "not found");
    }
    if (!tokenMatches(segments[0] ?? "")) throw new HttpError(404, "not found");
    const rest = segments.slice(1);
    if (rest.length > 0 && rest[rest.length - 1] === "") rest.pop();

    if (req.method === "POST") {
      if (rest.join("/") === "api/transcribe") return transcribe(req, res);
      if (rest.join("/") === "api/code/run") return codeRun(req, res);
      if (rest.join("/") === "api/code/pull") return pullApi(req, res, url, true);
      if (rest.length === 1 && rest[0] === "submit") return submit(req, res);
      if (rest.length === 2 && rest[0] === "api" && rest[1] === "draft") return draftPost(req, res);
      throw new HttpError(404, "not found");
    }
    if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "method not allowed");
    if (rest.length === 0) return indexPage(res);
    if (rest[0] === "kit" && rest.length >= 2) return kitFile(res, rest.slice(1).join("/"));
    if (rest.length === 2 && rest[0] === "api" && rest[1] === "quiz") return quizApi(res, url);
    if (rest.length === 2 && rest[0] === "api" && rest[1] === "runners") return runnersApi(res, url);
    if (rest.length === 3 && rest[0] === "api" && rest[1] === "code" && rest[2] === "pull") return pullApi(req, res, url, false);
    if (rest.length === 2 && rest[0] === "borrador") return draftPage(res, rest[1]);
    if (rest.length === 1 && (rest[0] === "app.js" || rest[0] === "app.css" || rest[0] === "book.js" || rest[0] === "book.css" || rest[0] === "math.js" || rest[0] === "favicon.svg")) {
      return send(res, 200, MIME[extname(rest[0])], readFileSync(join(VIEW_DIR, rest[0])), { "cache-control": "no-cache" });
    }
    const [topic, second, ...more] = rest;
    if (second === undefined) return topicPage(res, topic);
    if (topic === "audios") {
      if (more.length === 0) return audioPage(res, second);
      if (more.length === 1 && more[0] === "estado") return sendJson(res, 200, audioView(second));
    }
    if (second === "codigo" && more.length === 1) return codePage(res, topic, more[0]);
    // A page under the topic links the kit relatively (../../../kit/kit.js), so served
    // through the reader it lands on <topic>/kit/... (and <topic>/file/kit/... from a
    // deeper demo). Both must answer, or the page's decks stay undrawn placeholders.
    if (second === "kit" && more.length >= 1) return kitFile(res, more.join("/"));
    if (second === "file") {
      if (more[0] === "kit" && more.length >= 2) return kitFile(res, more.slice(1).join("/"));
      return serveFile(req, res, topic, more);
    }
    if (topic === "rapidos" && more.length === 0) return quickPage(res, second);
    if (more.length > 0) throw new HttpError(404, "not found");
    if (second === FINAL_QUIZ) return finalPage(res, topic);
    if (second === DIAGNOSIS) return diagnosisPage(res, topic);
    return partPage(res, topic, second);
  };

  const start = async () => {
    if (server) return;
    starting ??= new Promise<void>((resolveStart, reject) => {
      const contained = resolveContained(options.root, options.root);
      if (!contained.ok) return reject(new Error(contained.reason));
      rootReal = contained.rootReal;
      token = options.tokenSeed === undefined ? randomBytes(32).toString("hex") : createHmac("sha256", options.tokenSeed).update("learning-bridge-token").digest("hex");
      const candidate = createServer((req, res) => {
        route(req, res).catch((err: unknown) => {
          const status = err instanceof HttpError ? err.status : err instanceof CodeRunError ? 422 : 500;
          if (!res.headersSent) sendJson(res, status, { error: (err as Error).message });
          else res.destroy();
        });
      });
      candidate.once("error", (err) => {
        starting = undefined;
        reject(err);
      });
      candidate.listen(options.port ?? 0, "127.0.0.1", () => {
        port = (candidate.address() as { port: number }).port;
        server = candidate;
        resolveStart();
      });
    });
    await starting;
  };

  const stop = async () => {
    const current = server;
    server = undefined;
    starting = undefined;
    if (!current) return;
    current.closeAllConnections();
    await new Promise<void>((done) => current.close(() => done()));
  };

  pi.on("session_shutdown", stop);

  const viewError = (detail: string) => ({
    content: [{ type: "text" as const, text: `learning_view: ${detail}` }],
    details: { error: detail },
    structuredContent: { error: detail },
    isError: true,
  });

  pi.registerTool({
    name: "learning_view",
    label: "Learning HTML view",
    description:
      "Start (once per session) the local interactive HTML view of the Learnings vault and return its URL: index of topics, a topic, one written part (note, video, demos, live mini-quiz) the diagnosis quiz (part = \"quiz\") or a code exercise (part = \"codigo/<id>\"). " +
      "The result also names the languages that can run on this machine: prefer one of them for a code exercise. If the topic needs another language, declare it in the topic's runners.json (image, file, run, optional setup) and offer the learner the one-line docker pull this result lists. " +
      "The learner's quiz answers are stored in the answers file the engine reads (never overwriting recorded answers) and arrive in this chat as a message starting with [Vista HTML · ...], together with reasoning, own words, exercises or questions.",
    promptSnippet: "Get the interactive HTML view URL of a Learnings topic or part",
    promptGuidelines: [
      "After a part, a mini-quiz or a diagnosis round is written, call learning_view for it and give the learner the URL as the place to watch, try the demos and answer.",
      "A message starting with [Vista HTML · ...] is the learner's own submission: treat it exactly like answers typed in the chat; the answers file it names is already written.",
      "For an exercise that must be graded here, choose a language in the result's runnable list; the reader shows the exact docker pull line for the ones that are missing, and says «no se pudo comprobar» for the ones whose image could not be probed.",
    ],
    // SAFETY: plain JSON Schema object; the host only reads it as a TypeBox-compatible schema.
    parameters: {
      type: "object",
      properties: {
        topic: { type: "string", description: "Topic folder name directly under the Learnings root; omit for the index." },
        part: { type: "string", description: "Part id from plan.json (p1, p2, ...) or \"quiz\" for the diagnosis, or codigo/<id> for code; requires topic." },
      },
      additionalProperties: false,
    } as unknown as TSchema,
    // SAFETY: open JSON Schema object, read by the host as a TypeBox-compatible schema.
    outputSchema: { type: "object", additionalProperties: true } as unknown as TSchema,
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const session = resolveContained(options.root, ctx.cwd);
      if (!session.ok) return viewError(`session cwd is outside the Learnings root — ${session.reason}`);
      const { topic, part } = params as { topic?: unknown; part?: unknown };
      if (part !== undefined && topic === undefined) return viewError("part requires topic");
      let path: string;
      try {
        path = viewPath(session.rootReal, topic, part);
      } catch (err) {
        return viewError((err as Error).message);
      }
      try {
        await start();
      } catch (err) {
        return viewError(`could not start the view server: ${(err as Error).message}`);
      }
      const url = base() + path;
      // The tool is not a page render: one short, cached Docker check makes the first call
      // already truthful, without ever pulling anything.
      const list = await runnerList(catalogueFor(typeof topic === "string" ? topicDir(topic) : undefined));
      const runnable = list.runnable.join(", ") || "ninguno todavía";
      return {
        content: [{ type: "text" as const, text: `Vista HTML: ${url}\nEjecutables aquí: ${runnable}` }],
        details: { url, runnable: list.runnable, warnings: list.warnings },
        // SAFETY: a plain listing of records; every field is JSON as written.
        structuredContent: { url, base: base(), localBase: localBase(), runnable: list.runnable, runners: list.languages, warnings: list.warnings } as unknown as AgentToolResult["structuredContent"],
        isError: false,
      };
    },
  });
}
