---
name: learnings-audio
description: Turn a Learnings part into a 20-minute episode — debate, interview, chat or one-voice explanation — with the engine in tools/audio.
---

# Authoring an audio part

Trigger: "genera el audio de la parte 3", "haz el podcast de esta explicación",
"quiero la parte en formato debate", "un audio de 20 minutos de esto".

The engine (`tools/audio/`) does the voices, the pacing, the chapters and the
transcript. You write **one spec**: the words, in turns, with a style. Read
`tools/audio/README.md` before your first spec; it is the contract.

## 1. Read the note, then decide the shape

Read the whole part note (`<topic>/explicaciones/Parte N - <slug>.md`). Its
`##` headings are your chapters, in that order — a listener should be able to
name the same sections as a reader. Do not reorder them to make a better story;
reorder the note instead, in the note.

Pick the style from what the user asked, and from what the note supports:

| style | when it works | shape of a turn |
| --- | --- | --- |
| `debate` | the part has claims with limits, trade-offs, "it depends" | A states, B pushes with the counter-case or the edge, A refines |
| `entrevista` | the part is new to the listener; questions are the syllabus | A asks 8–15 words, B answers 60–120 |
| `charla` | the part is a tour with many moving pieces | both build on each other, 40–90 words each |
| `formal` | the user wants a lecture, or the part is procedure | one voice, 90–130 words, explicit signposts |

## 2. Budget the words before writing them

Speech runs at about **158 words a minute** for Alvaro and Elvira at −4% — measured,
not assumed: the delivered RL Parte 1 debate rendered 2 893 words as 18:53, gaps included.
A 20-minute episode is therefore **about 3 000 words**, and a part with six chapters
needs about 500 words each. (Older versions of this skill used 145 and produced a
17-minute episode: the estimate is a budget, so it is calibrated on real audio.)
Write the budget down first: a spec that undershoots is padded with filler, and a
spec that overshoots is cut badly.

```bash
node tools/audio/render.mjs --spec <spec> --dry-run
```

Run this after every chapter you write. The command prints each chapter's
word count and the estimate it derives from it, and refuses a spec outside
12–28 minutes (4–9 for a capsule). You want to land at 18–22 and be told so by
the numbers, not by your sense of length.

## 3. Write turns, not paragraphs

- A turn is what one person says between two other people speaking. If a turn
  needs a colon and a bullet list, it is two turns.
- `debate` and `charla` alternate: never two consecutive turns by the same
  speaker, and both voices appear in every chapter.
- `entrevista` never lets A answer their own question.
- `formal` may have one speaker throughout, but still changes its move every
  turn: claim, mechanism, example, limit, next.

Do not write the speaker's name into the text, do not write "(pausa)", do not
narrate sound effects. The only punctuation that reaches the voice is the
punctuation you write: a comma is a breath, a full stop is a beat, a dash is a
cut. Numbers are read as numbers — write "0,9" or "noventa por ciento" the way
you want it heard, and never "1e-3".

## 4. Ground every claim in the note

This is the rule that makes the audio worth listening to:

- every claim, number, formula and example exists in the note, in the same
  sense; you may expand an example the note gives, never invent one;
- a formula is spoken, then named: "el retorno descontado, suma de las
  recompensas por el factor de descuento elevado al paso";
- a table or a figure is described by what it shows, not by its position: "en
  la tercera iteración la política ya elige la puerta correcta";
- if the note is thin on a chapter, the episode is thinner there: say less, do
  not fill the gap with general knowledge.

When the note and the user's framing disagree, the note wins and you say so.

## 5. Produce it

```bash
python3 tools/audio/synth.py --spec <spec> --out ~/.cache/learning-audio/<name>
node tools/audio/render.mjs --spec <spec> --audio ~/.cache/learning-audio/<name> \
  --out "<topic>/explicaciones/adjuntos/audio/Parte N - <slug> - <style>.m4a" \
  --srt "<topic>/explicaciones/adjuntos/audio/Parte N - <slug> - <style>.srt"
```

Synthesis needs the venv with `edge-tts` (on the VPS); rendering needs only
`ffmpeg`. If the voice cache lives on another machine, pass
`--remote user@host:path` to the renderer instead of copying by hand.

### Free offline voices (Kokoro)

edge-tts remains the default. For the learner's free, offline voices create
the venv once with `python3 -m venv ~/.cache/kokoro-venv` and
`~/.cache/kokoro-venv/bin/pip install kokoro soundfile`. A spec names the
voice, never the engine id: `Dora` (`ef_dora`, female), `Alex` (`em_alex`) or
`Santa` (`em_santa`, male) in the `voices` map, and the one shared table turns
each name into the id its engine speaks. A capsule's `voices` map is not
optional — the learner picked those voices by ear, so `validate` refuses a
capsule without one. Then run:

```bash
python3 tools/audio/kokoro.py --spec <spec> --out ~/.cache/learning-audio/<name>
```

The command writes the same cache the renderer reads; `--force` and
`--dry-run` work as in `synth.py`, and any other voice name is refused with
the accepted list. Quality sits below a commercial engine: this buys free,
offline synthesis, not more natural voices. Kokoro gives no word timings, so
each `<key>.json` marks `boundaries_source` as estimated: words are spread
over the measured audio and the last one ends with the turn. The `.srt` is
approximate, not an alignment.

### Cloned voices (Chatterbox)

Chatterbox Multilingual clones a voice from a reference clip: it is local, MIT
and the most natural of the free engines, and it costs CPU, so it runs on the
mini PC and not on the VPS. The venv lives at `~/voz/chatterbox`; the spec names
`Nico` (`chatterbox:hombre`) or `Vera` (`chatterbox:mujer`), and nothing else
changes — one spec is still one engine, so a pair mixing a clone with `Alex` or
`Alvaro` is refused.

```bash
python3 tools/audio/chatterbox.py --spec <spec> --out ~/.cache/learning-audio/<name>
```

Each clone needs its clip at `~/.cache/learning-audio/voices/chatterbox/`:
`hombre.wav` for Nico, `mujer.wav` for Vera (`.mp3` also works). The clips in use
are synthetic Spanish references until real ones exist; replacing the content of
a clip keeps its id, so re-record with `--force` or the old take stays in the
cache. The model loads once per run and speaks every turn of the spec in that
one process, so a full spec costs one load and a cached run costs none. The
command writes the same cache the renderer reads, and each JSON marks
`boundaries_source` as estimated: Chatterbox returns no word timings.

## 6. Verify, then report

1. the render printed a duration inside 18–22 minutes and the chapter count
   matches the note's sections;
2. `ffprobe -v error -show_chapters <file>` names those chapters;
3. the `.srt` first and last cues land where a listener hears them;
4. the part page shows the new style as a player with its download.

Report the file, the duration, the style and the number of turns. If any check
fails, fix the spec and re-render — never hand-edit the `.m4a` or the `.srt`.

## 7. Capsules for the audio study mode

The `audio` study mode plays one 5–8 minute capsule per block that was not
already known. Author its spec at `tools/audio/specs/audio-<sesion>-<bloque>.json`
with `"capsule": true`, the block id in `part` and the session id in `topic`.
`minutes` is 5–8 (default 6); the render window is 4–9, and an estimate outside
5–8 minutes renders with a warning: rebalance it. Once rendered, the file is
measured as well: a capsule whose real duration leaves 5–8 minutes is reported on
stderr, compared in seconds, so a 4.96-minute render is not excused by its
rounded “5 min” line. Write **one chapter per
concept** of the block, in the order the concepts appear in `sesion.json`.
Grounding is the same rule as for a part's audio: every claim, number and
example comes from that session's sources. A thin source makes a shorter
capsule, never general knowledge or filler.

```bash
python3 tools/audio/synth.py --spec tools/audio/specs/audio-<sesion>-<bloque>.json \
  --out ~/.cache/learning-audio/audio-<sesion>-<bloque>
node tools/audio/render.mjs --spec tools/audio/specs/audio-<sesion>-<bloque>.json \
  --audio ~/.cache/learning-audio/audio-<sesion>-<bloque> \
  --out "audios/<sesion>/<bloque>.m4a" \
  --srt "audios/<sesion>/<bloque>.srt"
```

Check the estimate with the `--dry-run` form of the render command before
synthesis. The delivery is `audios/<sesion>/<bloque>.m4a` with its `.srt` beside
it, where the bridge reads it.
