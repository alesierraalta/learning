// The audio spec: one part, one style. A new note needs a spec file, never an
// engine change. The narration is the recording: every turn's text is exactly
// what the voice says, so a changed line is a new take, not a caption over an
// old one.
import { readFileSync } from "node:fs";

export const STYLES = ["debate", "entrevista", "charla", "formal"];

// The names a spec may use, each with the id the engine actually speaks: the
// table is the only place a name turns into a voice. Alvaro and Elvira are the
// vault's Spanish (Spain) edge-tts voices; Alex, Dora and Santa are Kokoro's
// Spanish ones, so a capsule names the voices the learner picked by ear. Nico
// and Vera are Chatterbox clones: their id names the engine and the reference
// clip, because a cloned voice is identified by that clip and not by a model
// voice, and the take's `voice` is what keeps two clones out of one cache slot.
export const VOICES = {
  Alvaro: "es-ES-AlvaroNeural",
  Elvira: "es-ES-ElviraNeural",
  Alex: "em_alex",
  Dora: "ef_dora",
  Santa: "em_santa",
  Nico: "chatterbox:hombre",
  Vera: "chatterbox:mujer",
};

export const RATE = "-4%";
// Measured on delivered audio: 2 893 words of Alvaro + Elvira at -4% rendered
// 1 132.8 s, of which 1 092.9 s is speech — 159 words a minute, not 145. The
// estimate is a budget, so it is calibrated once here instead of per spec.
export const WORDS_PER_MINUTE = 158;
export const TARGET_MINUTES = 20;
// Below 12 minutes it is a fragment, not a podcast; above 28 it is a lecture.
export const MINUTE_WINDOW = [12, 28];

const PART_PROFILE = { capsule: false, label: "a part's audio", target: TARGET_MINUTES, range: [8, 35], window: MINUTE_WINDOW };
const CAPSULE_PROFILE = { capsule: true, label: "a capsule", target: 6, range: [5, 8], window: [4, 9] };

/** Target, allowed target range and render window for one spec. */
export function resolveProfile(spec) {
  return spec.capsule === true ? CAPSULE_PROFILE : PART_PROFILE;
}

const DEFAULT_VOICES = {
  debate: { A: "Alvaro", B: "Elvira" },
  entrevista: { A: "Elvira", B: "Alvaro" },
  charla: { A: "Alvaro", B: "Elvira" },
  formal: { A: "Alvaro" },
};

/** Speaker letter -> { name, voice }. An explicit `voices` map overrides the style. */
export function resolveVoices(spec) {
  const declared = spec.voices || DEFAULT_VOICES[spec.style] || {};
  return Object.fromEntries(
    Object.entries(declared).map(([speaker, name]) => [speaker, { name, voice: VOICES[name] || name }]),
  );
}

// The id's shape names the engine that can speak it: edge-tts speaks its
// xx-XX-XxxNeural voices, Kokoro its two-letter ef_/em_ names, Chatterbox its
// `chatterbox:<clip>` clones. A value that is none of them is a label nobody
// defined: no engine can record it, and a report would name an id that does not
// exist.
function engineOf(voice) {
  if (/^[a-z]{2,3}-[A-Z]{2,3}-[A-Za-z]+Neural$/.test(voice)) return "edge-tts";
  if (/^(?:ef|em)_[a-z]+$/.test(voice)) return "kokoro";
  if (/^chatterbox:[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(voice)) return "chatterbox";
  return null;
}

export function readSpec(path) {
  let spec;
  try {
    spec = JSON.parse(readFileSync(path, "utf8"));
  } catch (cause) {
    throw new Error(`${path} is not a valid spec JSON: ${cause.message}`, { cause });
  }
  const problems = validate(spec);
  if (problems.length) throw new Error(`${path}:\n  - ${problems.join("\n  - ")}`);
  return spec;
}

const words = (text) => String(text ?? "").trim().split(/\s+/).filter(Boolean).length;

export function validate(spec) {
  const problems = [];
  const profile = resolveProfile(spec);
  if (spec.capsule !== undefined && typeof spec.capsule !== "boolean") problems.push("capsule must be a boolean");
  // A capsule is made for one learner out of their own blocks, in the voices
  // they picked: a missing map would record the style's default roster instead.
  if (spec.capsule === true && !spec.voices) problems.push("a capsule declares the learner's voices: add a voices map");
  for (const key of ["part", "title", "topic"]) {
    if (!spec[key]) problems.push(`missing "${key}"`);
  }
  if (!STYLES.includes(spec.style)) problems.push(`style must be one of ${STYLES.join(", ")}`);
  const minutes = spec.minutes ?? profile.target;
  const [min, max] = profile.range;
  if (!Number.isInteger(minutes) || minutes < min || minutes > max) {
    problems.push(`${profile.capsule ? "capsule " : ""}minutes must be an integer between ${min} and ${max}`);
  }
  if (!spec.chapters || !Array.isArray(spec.chapters) || !spec.chapters.length) {
    problems.push("missing chapters");
    return problems;
  }
  const voices = resolveVoices(spec);
  const speakers = Object.keys(voices).sort();
  // One spec is recorded by one synthesizer, so its voices come from one engine:
  // a mixed map is a spec no command can record.
  const engines = new Set();
  for (const [speaker, entry] of Object.entries(voices)) {
    if (!entry.voice) {
      problems.push(`speaker ${speaker} names no voice`);
      continue;
    }
    const engine = engineOf(entry.voice);
    if (!engine) {
      problems.push(
        `speaker ${speaker} names ${entry.voice}, which is neither a known voice (${Object.keys(VOICES).join(", ")}) nor an engine id`,
      );
      continue;
    }
    engines.add(engine);
  }
  if (engines.size > 1) {
    problems.push(
      `${speakers.join(" and ")} are recorded by different engines (${[...engines].sort().join(", ")}): one spec is one synthesizer`,
    );
  }
  if (spec.style === "formal" && speakers.length !== 1) {
    problems.push("formal is one voice explaining: declare exactly one speaker");
  }
  if (spec.style !== "formal" && speakers.length < 2) {
    problems.push(`${spec.style} is a conversation: declare two speakers`);
  }
  if (spec.style !== "formal" && speakers.length === 2 && voices.A.voice === voices.B.voice) {
    problems.push(`${spec.style} needs two different voices: A and B both use ${voices.A.voice}`);
  }
  let total = 0;
  const used = new Set();
  // The speaker rule is about the audio, not the structure: a chapter mark is a
  // pause, so the voice that closes one chapter may not open the next.
  let previous = null;
  spec.chapters.forEach((chapter, ci) => {
    const where = `chapter ${ci}`;
    if (!chapter || !chapter.title) {
      problems.push(`${where} has no title`);
      return;
    }
    if (!Array.isArray(chapter.segments) || !chapter.segments.length) {
      problems.push(`${where} has no segments`);
      return;
    }
    const chapterSpeakers = new Set();
    chapter.segments.forEach((segment, si) => {
      const at = `${where} "${chapter.title}" segment ${si}`;
      if (!segment || typeof segment.speaker !== "string") {
        problems.push(`${at} has no speaker`);
        return;
      }
      if (!voices[segment.speaker]) problems.push(`${at} uses undeclared speaker "${segment.speaker}"`);
      const count = words(segment.text);
      total += count;
      if (count < 6) problems.push(`${at} is too short to be a turn`);
      if (count > 130) problems.push(`${at} is ${count} words; split it into turns`);
      used.add(segment.speaker);
      chapterSpeakers.add(segment.speaker);
      if (spec.style !== "formal" && previous === segment.speaker) {
        problems.push(`${at} repeats speaker "${segment.speaker}": merge the turn or answer it`);
      }
      previous = segment.speaker;
    });
    if (speakers.length > 1 && chapterSpeakers.size < 2) {
      problems.push(`${where} "${chapter.title}" has one voice: a conversation needs both`);
    }
  });
  if (spec.style === "formal" && used.size > 1) {
    problems.push("formal is one voice: segments use more than one speaker");
  }
  // The floor is its own rule: one more problem must not hide it.
  if (total < 200) {
    problems.push(`only ${total} words: ${profile.label} is not a summary`);
  }
  return problems;
}

export { words };
