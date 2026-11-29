# The audio engine

One part of a note becomes one listenable episode: a debate, an interview, a
conversation between two voices, or a single voice explaining. The engine owns
the mechanics — voices, pacing, chapters, loudness, transcript — and takes the
words from a JSON spec the tutor writes from the note.

```
spec.json ──synth.py──▶ <key>.mp3 + <key>.json   (per turn, cached, on the VPS)
                          │
                          └──render.mjs──▶ .m4a (48 kHz mono, −16 LUFS, chapters)
                                            .srt (the same words, timed)
```

Nothing is generated twice: a turn's cache key is the hash of its voice, the
rate and its exact words, so editing one line re-records one turn.

## Commands

```bash
# 1. Ask what the spec will cost, before recording a single word.
node tools/audio/render.mjs --spec tools/audio/specs/rl-p1-debate.json --dry-run

# 2. Record the turns. Needs edge-tts: run it where the venv lives.
python3 tools/audio/synth.py --spec tools/audio/specs/rl-p1-debate.json \
  --out ~/.cache/learning-audio/rl-p1-debate

# 3. Assemble. Needs only ffmpeg.
node tools/audio/render.mjs --spec tools/audio/specs/rl-p1-debate.json \
  --audio ~/.cache/learning-audio/rl-p1-debate \
  --out "content/<topic>/explicaciones/adjuntos/audio/Parte 1 - <slug> - debate.m4a" \
  --srt "content/<topic>/explicaciones/adjuntos/audio/Parte 1 - <slug> - debate.srt"
```

`--remote user@host:dir` fetches a missing take over scp, so the recording step
can stay on the machine that owns the voice cache. `--date YYYY-MM-DD` pins the
metadata date; `--work` keeps the intermediate wavs somewhere explicit.

## The spec

```json
{
  "part": "p1",
  "title": "Agentes que actúan",
  "topic": "aprendizaje-por-refuerzo",
  "style": "debate",
  "minutes": 20,
  "chapters": [
    { "title": "Qué es un agente", "segments": [
      { "speaker": "A", "text": "…" },
      { "speaker": "B", "text": "…" }
    ]}
  ]
}
```

`style` is one of `debate`, `entrevista`, `charla`, `formal`. `voices` overrides
the style's roster:

| style | A | B |
| --- | --- | --- |
| `debate` | Alvaro | Elvira |
| `entrevista` | Elvira | Alvaro |
| `charla` | Alvaro | Elvira |
| `formal` | Alvaro | — |

`A` is the host or the explainer, so `entrevista` opens with Elvira asking and
Alvaro answering. A capsule always declares its `voices` map: the learner chose
those voices by ear, so the style's default roster is never a substitute and
`validate` refuses a capsule without the map.

## Free offline voices (Kokoro)

`synth.py` and edge-tts stay the default. For the free, offline voices install
the venv once:

```bash
python3 -m venv ~/.cache/kokoro-venv
~/.cache/kokoro-venv/bin/pip install kokoro soundfile
```

Declare one of the three Spanish voices in the spec's `voices` map — `Dora`
(`ef_dora`, female), `Alex` (`em_alex`) or `Santa` (`em_santa`, male) — and run
the other synth. The spec names the voice, not the engine id: `Alex` and `Dora`
are the two voices the audio mode's capsules speak in.

```bash
python3 tools/audio/kokoro.py --spec <spec> --out ~/.cache/learning-audio/<name>
```

It writes the same `<key>.mp3` and `<key>.json` cache `render.mjs` reads, so
the render command is unchanged; `rate` in the JSON is the shared cache-key
constant, not a Kokoro speed setting. Each take is lifted towards -16 LUFS
before encoding because raw Kokoro audio is quiet enough to fail the renderer's
level gate. `--force` and `--dry-run` work as in
`synth.py`; `--python` or `KOKORO_PYTHON` selects another interpreter (the
tests use it for a silent stub). Any other voice name is refused with the
accepted list. Kokoro loads voices on demand and offers no cheap installed-voice
listing, so that list lives in `VOICES` in `kokoro.py`.

Quality sits below a commercial engine: this is the free, offline option, not
a claim of more natural voices. Kokoro returns no word timings, so each JSON
says `"boundaries_source": "estimated:proportional word count, not Kokoro word
timings"`. The words are spread over the measured duration of the recording,
with the last boundary at the end of the turn; the resulting `.srt` is
approximate, not a measured alignment.

## Cloned voices (Chatterbox)

Chatterbox Multilingual (MIT, about 500M parameters, fully local) speaks in a
voice cloned from a reference clip. It is the closest to a commercial engine of
the free options and the one chosen by ear, at the price of CPU: it runs on the
mini PC, not on the VPS. The venv lives outside this repository, because the
engine never depends on it:

```bash
python3 -m venv ~/voz/chatterbox                       # the documented default
~/voz/chatterbox/bin/pip install chatterbox-tts torchaudio
```

Declare `Nico` or `Vera` in the spec's `voices` map and run the third synth:

```bash
python3 tools/audio/chatterbox.py --spec <spec> --out ~/.cache/learning-audio/<name> \
  --references ~/.cache/learning-audio/voices/chatterbox
```

| name | id, and the take's `voice` | reference clip |
| --- | --- | --- |
| `Nico` | `chatterbox:hombre` | `<references>/hombre.wav` |
| `Vera` | `chatterbox:mujer` | `<references>/mujer.wav` |

A cloned voice has no installed id: it **is** its clip. So the cache cannot key
on the plain name — two different clips would collide — and each take records
the engine-qualified id instead, `chatterbox:hombre`. The clip is `.wav` or
`.mp3`; a missing one is refused before the model is loaded, with the file it
looked for and the directory it looked in. The one spec is still one engine: a
spec mixing `Nico` with `Alex` or `Alvaro` does not validate.

The two clips used today are **synthetic Spanish references**, not recordings of
a person; a real clip of a real Spanish voice replaces them without touching a
spec. Replacing the *content* of a clip is the one change the cache cannot see
— the id, and therefore the key, stays the same — so re-run with `--force` (or
empty the cache) when a clip changes, or the old take keeps playing.

The model is loaded **once per run** and every turn is spoken in that single
child process, because one load costs minutes: a run pays it once, a cached run
pays nothing, and `--force` pays it again. Budget minutes for the load on the
12-core mini PC and seconds per turn; that CPU cost is why this engine records
there and not on the VPS, while `render.mjs` still runs wherever ffmpeg is.
`--python` (or `CHATTERBOX_PYTHON`) selects another interpreter and
`CHATTERBOX_REFERENCES` moves the clips. The test suite uses `--python` for a
fake interpreter and never loads the model.

It writes the same `<key>.mp3` and `<key>.json` cache `render.mjs` reads, with
the same lift towards -16 LUFS, and Chatterbox returns no word timings, so each
JSON says `"boundaries_source": "estimated:proportional word count, not
Chatterbox word timings"`. The words are spread over the measured duration of
the take and the last boundary ends with it: the `.srt` is approximate.

## Capsules

The `audio` study mode plays one capsule per block that was not already known.
Its spec lives at `tools/audio/specs/audio-<sesion>-<bloque>.json`, declares
`"capsule": true`, and puts the block id in `part` and the session id in
`topic`. `minutes` is an integer 5–8 (default 6), the render window is 4–9, and
there is one chapter per concept of the block. Every claim comes from that
session's sources, under the same grounding rule as a part's audio: no outside
knowledge, and a thin source makes a shorter capsule instead of filler.

```bash
python3 tools/audio/synth.py --spec tools/audio/specs/audio-<sesion>-<bloque>.json \
  --out ~/.cache/learning-audio/audio-<sesion>-<bloque>
node tools/audio/render.mjs --spec tools/audio/specs/audio-<sesion>-<bloque>.json \
  --audio ~/.cache/learning-audio/audio-<sesion>-<bloque> \
  --out "audios/<sesion>/<bloque>.m4a" \
  --srt "audios/<sesion>/<bloque>.srt"
```

The delivery is `audios/<sesion>/<bloque>.m4a` and its `.srt` beside it.

Rules the renderer enforces, all of them before any recording is loaded:

- every turn is 6–130 words; longer is a monologue, shorter is a sound bite;
- a conversation needs both voices in every chapter and never repeats a
  speaker on consecutive turns — two turns by the same voice are one turn;
- `formal` declares exactly one speaker;
- the whole part is at least 200 words, and its estimate must land between 12
  and 28 minutes of speech (the target is `minutes`, default 20, ±2 min warns);
  a capsule uses a 4–9 minute window and a `minutes` target of 5–8, default 6,
  and an estimate outside 5–8 minutes warns.

A part under 12 minutes is not a podcast; split the spec into one spec per
part rather than padding it.

## What the output carries

- AAC 128 kbit/s, 48 kHz, mono, `loudnorm=I=-16:TP=-1.5:LRA=11` plus a limiter
  below that ceiling, because AAC overshoots what it is encoded with — the level
  a phone and a car stereo both agree on. The render measures the finished file
  with `ebur128` and refuses a true peak above −1.4 dBFS or a loudness more than
  0.7 LUFS off −16;
- one chapter per `chapters[]` entry, titled with the spec's own title;
- an `.srt` built from the synthesiser's word boundaries, so the transcript is
  the audio and not a second copy of the script;
- `<work>/report.json`: the measured duration, loudness and true peak, the
  turns, the cues, the voices (each with its name and the engine id that spoke),
  and the estimated-vs-actual minutes, so a delivery can be audited later.

## Failure modes

| message | meaning |
| --- | --- |
| `missing N recording(s)` | the synthesiser never ran for these turns, or ran elsewhere: run it, or pass `--remote` |
| `stale recordings` | a take exists under that key but says other words: something wrote the cache by hand, so delete it and synthesise again |
| `must land between 12 and 28 minutes` | the part is too short or too long; rebalance chapters, do not stretch sentences |
| `must land between 4 and 9 minutes` | the capsule is outside the study-mode window; rebalance its concept chapters |
| `capsule must be a boolean` | `capsule` was set to a string or another non-boolean value |
| `edge-tts is not installed` | `synth.py` needs the venv that has `edge-tts`; install it there, not here |
| `neither a known voice nor an engine id` | the spec names a label nobody defined: use a name from the voices table, or a real engine id |
| `are recorded by different engines` | one spec is recorded by one synthesizer: keep every voice on the same engine |
| `missing voice reference` | a Chatterbox clone has no clip yet: save `<references>/<clip>.wav` (or `.mp3`), the message names the file and the directory |

Synthesis stops at the first network error and keeps the cache, so re-running
resumes where it stopped instead of re-recording the whole part.

## Files

- `lib/spec.mjs` — the spec's contract: styles, voices, `validate`, `readSpec`.
- `lib/timeline.mjs` — pure planning: turn order, silence, chapters, cues,
  duration estimate, SRT.
- `lib/audio.mjs` — the recorded cache: load, verify the words, measure.
- `synth.py` — edge-tts, one take per turn, boundaries per take.
- `kokoro.py` — free offline voices into the same cache, with estimated boundaries.
- `chatterbox.py` — cloned voices into the same cache, one model load per run.
- `render.mjs` — the one command that produces the `.m4a` and the `.srt`.
- `test/` — the suites; they need `ffmpeg`, never the network or a real voice.
