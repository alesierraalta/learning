// The third synthesiser writes the cache render.mjs reads, exactly like synth.py
// and kokoro.py: one <key>.mp3 and one <key>.json per turn, the same key, the
// same estimated boundaries. It differs in one thing that cannot regress: the
// model is loaded once and every turn is spoken in that single process, because
// one load costs minutes.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { turnKey } from "../lib/timeline.mjs";
import { tempDir } from "./fixtures.mjs";

const CHATTERBOX = new URL("../chatterbox.py", import.meta.url).pathname;
const ROOT = new URL("../../../", import.meta.url).pathname;

// Fake Chatterbox interpreter: ignore the worker code, read the JSON job list and
// write a silent two-second wav for every turn, in this one process. The launch
// log is how a test sees how many processes the engine started.
const STUB = `#!/usr/bin/env python3
import json, os, sys, wave
log = os.environ.get("CHATTERBOX_LAUNCH_LOG")
if log:
    with open(log, "a", encoding="utf-8") as handle:
        handle.write("launch\\n")
jobs = json.load(open(sys.argv[-1], encoding="utf-8"))
for index, job in enumerate(jobs, 1):
    if os.environ.get("CHATTERBOX_FAIL_AFTER") == str(index):
        sys.exit(1)
    with wave.open(job["wav"], "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(24000)
        out.writeframes(b"\\x00\\x00" * 48000)
    print(f'[{index}/{len(jobs)}] spoke {job["key"]} {job["voice"]} {job["wav"]}', flush=True)
`;

/** A silent two-second wav, standing in for the reference clip of a cloned voice. */
function writeReference(dir, name) {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  const frames = Buffer.alloc(48000 * 2);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + frames.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24);
  header.writeUInt32LE(24000 * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(frames.length, 40);
  writeFileSync(path, Buffer.concat([header, frames]));
  return path;
}

let dir;
let stub;

before(() => {
  dir = tempDir("audio-chatterbox-");
  stub = join(dir, "fake-python");
  writeFileSync(stub, STUB);
  chmodSync(stub, 0o755);
});

after(() => rmSync(dir, { recursive: true, force: true }));

function specOf(overrides = {}) {
  return {
    part: "p1",
    title: "Voz clonada",
    topic: "rl",
    style: "debate",
    voices: { A: "Nico", B: "Vera" },
    chapters: [
      {
        title: "Apertura",
        segments: [
          { speaker: "A", text: "primera voz explica el concepto con palabras claras" },
          { speaker: "B", text: "segunda voz responde con otro ejemplo sencillo" },
        ],
      },
    ],
    ...overrides,
  };
}

/** The engine-qualified id of each speaker, which is also the cache's voice. */
const IDS = { A: "chatterbox:hombre", B: "chatterbox:mujer" };

function writeSpec(name, spec) {
  const path = join(dir, name);
  writeFileSync(path, JSON.stringify(spec));
  return path;
}

/** A references directory holding both clones, unless a test wants it incomplete. */
function references(name, clips = ["hombre.wav", "mujer.wav"]) {
  const folder = join(dir, name);
  mkdirSync(folder, { recursive: true });
  for (const clip of clips) writeReference(folder, clip);
  return folder;
}

function chatterbox(...args) {
  return spawnSync("python3", [CHATTERBOX, ...args], { encoding: "utf8", cwd: ROOT });
}

function seconds(file) {
  const out = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file], { encoding: "utf8" });
  return Number(out.trim());
}

test("T5 a dry run lists every turn and writes no cache", () => {
  const spec = writeSpec("dry.json", specOf());
  const out = join(dir, "dry-cache");
  const result = chatterbox("--spec", spec, "--out", out, "--dry-run", "--python", stub);
  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.trim().split("\n");
  assert.equal(lines[0], `2 turn(s) -> ${out}`);
  assert.ok(lines.includes(`  ${turnKey(IDS.A, specOf().chapters[0].segments[0].text)} ${IDS.A}`), result.stdout);
  assert.ok(lines.includes(`  ${turnKey(IDS.B, specOf().chapters[0].segments[1].text)} ${IDS.B}`), result.stdout);
  assert.equal(existsSync(out), false);
});

test("T5 an unknown voice is refused and names the accepted ones", () => {
  const spec = writeSpec("unknown.json", specOf({ voices: { A: "michelle", B: "Vera" } }));
  const out = join(dir, "unknown-cache");
  const result = chatterbox("--spec", spec, "--out", out, "--references", references("unknown-refs"), "--python", stub);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /michelle/);
  assert.match(result.stderr, /Nico/);
  assert.match(result.stderr, /Vera/);
  assert.match(result.stderr, /chatterbox:hombre/);
  assert.equal(existsSync(out), false);
});

test("T5 a run writes one recording and one boundaries file per turn", () => {
  const spec = specOf();
  const path = writeSpec("cache.json", spec);
  const out = join(dir, "cache");
  const result = chatterbox("--spec", path, "--out", out, "--references", references("cache-refs"), "--python", stub);
  assert.equal(result.status, 0, result.stderr);

  const expected = [];
  for (const segment of spec.chapters[0].segments) {
    const voice = IDS[segment.speaker];
    const key = turnKey(voice, segment.text);
    expected.push(`${key}.json`, `${key}.mp3`);
    const written = JSON.parse(readFileSync(join(out, `${key}.json`), "utf8"));
    assert.equal(written.key, key);
    assert.equal(written.voice, voice, "the take names the engine-qualified id, not the plain name");
    assert.equal(written.rate, "-4%");
    assert.equal(written.text, segment.text);
    assert.match(written.boundaries_source, /estimated/);
    assert.match(written.boundaries_source, /not Chatterbox/);
  }
  assert.deepEqual(readdirSync(out).sort(), expected.sort());
});

test("T5 every turn is spoken by one process, not one process per turn", () => {
  const spec = writeSpec("single.json", specOf());
  const out = join(dir, "single-cache");
  const log = join(dir, "single-launches.log");
  const result = spawnSync(
    "python3",
    [CHATTERBOX, "--spec", spec, "--out", out, "--references", references("single-refs"), "--python", stub],
    { encoding: "utf8", cwd: ROOT, env: { ...process.env, CHATTERBOX_LAUNCH_LOG: log } },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(log, "utf8").trim().split("\n").length, 1, "the model is loaded once for the whole spec");
  // The worker's own per-turn progress reaches the person watching the run.
  assert.match(result.stdout, new RegExp(`spoke \\S+ ${IDS.A}`));
  assert.match(result.stdout, new RegExp(`spoke \\S+ ${IDS.B}`));
});

test("T5 estimated boundaries rise to the measured end of each turn", () => {
  const spec = specOf();
  const path = writeSpec("boundaries.json", spec);
  const out = join(dir, "boundaries-cache");
  const result = chatterbox("--spec", path, "--out", out, "--references", references("boundaries-refs"), "--python", stub);
  assert.equal(result.status, 0, result.stderr);

  for (const segment of spec.chapters[0].segments) {
    const key = turnKey(IDS[segment.speaker], segment.text);
    const written = JSON.parse(readFileSync(join(out, `${key}.json`), "utf8"));
    const words = segment.text.trim().split(/\s+/);
    assert.equal(written.boundaries.length, words.length);
    const end = Math.round(seconds(join(out, `${key}.mp3`)) * 1000) / 1000;
    let previous = -1;
    written.boundaries.forEach((boundary, index) => {
      assert.equal(boundary.w, words[index]);
      assert.ok(boundary.t > previous, `boundary ${index} does not advance`);
      assert.ok(boundary.d >= 0);
      assert.ok(boundary.t + boundary.d <= end + 0.001);
      previous = boundary.t;
    });
    const last = written.boundaries.at(-1);
    assert.equal(Math.round((last.t + last.d) * 1000) / 1000, end);
    assert.equal(written.boundaries[0].t, 0);
  }
});

test("T5 a second run keeps the cache and never loads the model again", () => {
  const spec = writeSpec("keep.json", specOf());
  const out = join(dir, "keep-cache");
  const refs = references("keep-refs");
  const log = join(dir, "keep-launches.log");
  const first = spawnSync("python3", [CHATTERBOX, "--spec", spec, "--out", out, "--references", refs, "--python", stub], {
    encoding: "utf8",
    cwd: ROOT,
    env: { ...process.env, CHATTERBOX_LAUNCH_LOG: log },
  });
  assert.equal(first.status, 0, first.stderr);
  assert.equal(readFileSync(log, "utf8").trim().split("\n").length, 1);

  const second = spawnSync("python3", [CHATTERBOX, "--spec", spec, "--out", out, "--references", refs, "--python", stub], {
    encoding: "utf8",
    cwd: ROOT,
    env: { ...process.env, CHATTERBOX_LAUNCH_LOG: log },
  });
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /0 new, 2 kept, 2 total/);
  assert.equal(readFileSync(log, "utf8").trim().split("\n").length, 1, "a kept cache costs no model load");
});

test("T5 --force re-synthesises a cached turn", () => {
  const spec = writeSpec("force.json", specOf());
  const out = join(dir, "force-cache");
  const refs = references("force-refs");
  const log = join(dir, "force-launches.log");
  const env = { ...process.env, CHATTERBOX_LAUNCH_LOG: log };
  const args = ["python3", CHATTERBOX, "--spec", spec, "--out", out, "--references", refs, "--python", stub];
  assert.equal(spawnSync(args[0], args.slice(1), { encoding: "utf8", cwd: ROOT, env }).status, 0);
  const forced = spawnSync(args[0], [...args.slice(1), "--force"], { encoding: "utf8", cwd: ROOT, env });
  assert.equal(forced.status, 0, forced.stderr);
  assert.match(forced.stdout, /2 new, 0 kept, 2 total/);
  assert.equal(readFileSync(log, "utf8").trim().split("\n").length, 2);
});

test("T5 a missing reference fails with the file it looked for", () => {
  const spec = writeSpec("missing.json", specOf());
  const out = join(dir, "missing-cache");
  const refs = references("missing-refs", ["mujer.wav"]);
  const result = chatterbox("--spec", spec, "--out", out, "--references", refs, "--python", stub);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, new RegExp(join(refs, "hombre.wav").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(result.stderr, new RegExp(refs.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(readdirSync(out).filter((name) => name.startsWith(".") === false).length, 0);
});

test("T5 a cloned voice accepts an mp3 reference as well as a wav", () => {
  const spec = writeSpec("mp3.json", specOf());
  const out = join(dir, "mp3-cache");
  const refs = join(dir, "mp3-refs");
  writeReference(refs, "mujer.wav");
  writeReference(refs, "hombre.wav");
  // Only an mp3 exists under the name the engine must fall back to.
  rmSync(join(refs, "hombre.wav"));
  writeFileSync(join(refs, "hombre.mp3"), "not really an mp3: the stub never reads it");
  const result = chatterbox("--spec", spec, "--out", out, "--references", refs, "--python", stub);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readdirSync(out).filter((name) => name.endsWith(".mp3")).length, 2);
});

test("T5 the engine id is accepted where a learner's name is", () => {
  const spec = writeSpec("ids.json", specOf({ voices: { A: "chatterbox:mujer", B: "chatterbox:hombre" } }));
  const out = join(dir, "ids-cache");
  const result = chatterbox("--spec", spec, "--out", out, "--dry-run", "--python", stub);
  assert.equal(result.status, 0, result.stderr);
  // The same id either way, so the same turn keys: an id never buys a second take.
  assert.ok(result.stdout.includes(`  ${turnKey("chatterbox:mujer", specOf().chapters[0].segments[0].text)} chatterbox:mujer`), result.stdout);
  assert.equal(existsSync(out), false);
});

test("T5 a worker that dies mid-run keeps the takes it already spoke", () => {
  const spec = specOf();
  const path = writeSpec("resume.json", spec);
  const out = join(dir, "resume-cache");
  const result = spawnSync(
    "python3",
    [CHATTERBOX, "--spec", path, "--out", out, "--references", references("resume-refs"), "--python", stub],
    { encoding: "utf8", cwd: ROOT, env: { ...process.env, CHATTERBOX_FAIL_AFTER: "2" } },
  );
  assert.equal(result.status, 1, "a mid-run failure is an error, never a silent success");
  assert.deepEqual(readdirSync(out).filter((name) => name.endsWith(".json")).length, 1, "the take spoken before the failure stays cached, so the next run resumes");
});
