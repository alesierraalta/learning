#!/usr/bin/env python3
"""Synthesise an audio spec's turns with a Chatterbox Multilingual voice clone.

The cache is the one render.mjs already reads: <key>.mp3 and <key>.json per
turn, keyed by voice, rate and exact text as in synth.py and kokoro.py. The
voice is the engine-qualified id — `chatterbox:hombre`, not `Nico` — because a
cloned voice is identified by its reference clip, and the take's `voice` is what
keeps two clones from sharing one cache slot.

    python3 tools/audio/chatterbox.py --spec <spec.json> --out <cache dir>

Kokoro pays a second per turn; Chatterbox pays minutes to load the model, so
every turn of the spec is spoken in ONE child process fed a JSON job list. A
cache that is already complete starts no process at all.

Chatterbox gives no word timings, so `boundaries_source` says the boundaries are
spread over the measured duration by word count: they are estimated, not timed.
"""
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile

# The cache-key rules, the encoder and the estimator are the ones the other two
# engines already share; only the speaking differs.
from kokoro import duration, encode_mp3, estimate_boundaries
from synth import DEFAULT_VOICES, RATE, turns

# The names a spec may use, and the id each one speaks. The id names the engine
# and the reference clip: <references>/<clip>.wav (or .mp3) is that voice.
VOICES = {"Nico": "chatterbox:hombre", "Vera": "chatterbox:mujer"}
# A spec may also name the id itself, and both spellings are accepted; the
# allowlist is this table, so an id nobody defined is refused before any load.
ACCEPTED = ", ".join(f"{name} ({voice})" for name, voice in VOICES.items())
DEFAULT_PYTHON = "/home/ale/voz/chatterbox/bin/python"
DEFAULT_REFERENCES = os.path.expanduser("~/.cache/learning-audio/voices/chatterbox")
LANGUAGE = "es"

# Run in the venv that owns Chatterbox, so this script itself needs no ML
# packages. One process: the model is loaded once, then every job is spoken.
WORKER = """
import json
import sys

import torchaudio
from chatterbox.mtl_tts import ChatterboxMultilingualTTS

with open(sys.argv[1], encoding="utf-8") as handle:
    jobs = json.load(handle)
model = ChatterboxMultilingualTTS.from_pretrained(device="cpu")
for index, job in enumerate(jobs, 1):
    wav = model.generate(job["text"], language_id=job["language"], audio_prompt_path=job["reference"])
    torchaudio.save(job["wav"], wav, model.sr)
    print(f'[{index}/{len(jobs)}] spoke {job["key"]} {job["voice"]} {job["wav"]}', flush=True)
"""
PROGRESS = re.compile(r"\[[^\]]*\] spoke (\S+) (\S+) (\S+)$")


def declared_voices(spec: dict) -> set:
    declared = spec.get("voices") or DEFAULT_VOICES[spec["style"]]
    return set(declared.values())


def reference_for(references: str, voice: str) -> str:
    """The clip that defines a cloned voice, or an error naming where to put it.

    A cloned voice has no installed id to fall back on, so a missing clip is not
    a wrong voice: it is a file that must exist before the model is loaded.
    """
    clip = voice.split(":", 1)[1]
    wanted = os.path.join(references, f"{clip}.wav")
    for extension in ("wav", "mp3"):
        path = os.path.join(references, f"{clip}.{extension}")
        if os.path.exists(path):
            return path
    raise RuntimeError(
        f"missing voice reference {wanted} (or {clip}.mp3) for {voice}: "
        f"save a short Spanish clip of that voice as {clip}.wav in {references}"
    )


def is_cached(out: str, key: str, voice: str, text: str) -> bool:
    mp3 = os.path.join(out, f"{key}.mp3")
    meta = os.path.join(out, f"{key}.json")
    if not (os.path.exists(mp3) and os.path.exists(meta)):
        return False
    try:
        with open(meta, encoding="utf-8") as handle:
            written = json.load(handle)
    except (OSError, json.JSONDecodeError):
        return False
    return written.get("text") == text and written.get("voice") == voice


def speak(python: str, jobs: list, work: str, on_turn) -> None:
    """Load the model once, speak every job, and keep each take as it arrives.

    Storing inside the loop is the resume contract: a worker that dies on the
    fifth turn leaves the earlier takes in the cache, so the next run speaks
    only what is missing instead of all of it again.
    """
    script = os.path.join(work, "jobs.json")
    with open(script, "w", encoding="utf-8") as handle:
        json.dump(jobs, handle, ensure_ascii=False)
    process = subprocess.Popen([python, "-c", WORKER, script], stdout=subprocess.PIPE, text=True)
    stream = process.stdout
    spoke = 0
    try:
        if stream is not None:
            for line in stream:
                sys.stdout.write(line)
                sys.stdout.flush()
                match = PROGRESS.search(line.strip())
                if not match:
                    continue
                on_turn(*match.groups())
                spoke += 1
    finally:
        if stream is not None:
            stream.close()
        process.wait()
    if process.returncode != 0:
        stopped = jobs[spoke] if spoke < len(jobs) else jobs[-1]
        raise RuntimeError(
            f"chatterbox stopped at {spoke}/{len(jobs)} turn(s) on {stopped['key']} ({stopped['voice']}) "
            f"with exit {process.returncode}; the interpreter's own error is above"
        )


def store(key: str, voice: str, text: str, wav: str, out: str) -> None:
    mp3 = os.path.join(out, f"{key}.mp3")
    meta = os.path.join(out, f"{key}.json")
    encode_mp3(wav, mp3)
    boundaries = estimate_boundaries(text, duration(mp3))
    # `rate` is the shared cache-key constant; Chatterbox has no rate setting.
    written = {
        "key": key,
        "voice": voice,
        "rate": RATE,
        "text": text,
        "boundaries": boundaries,
        "boundaries_source": "estimated:proportional word count, not Chatterbox word timings",
    }
    temporary = f"{meta}.part"
    try:
        with open(temporary, "w", encoding="utf-8") as handle:
            json.dump(written, handle, ensure_ascii=False)
        os.replace(temporary, meta)
    except OSError as error:
        if os.path.exists(temporary):
            os.unlink(temporary)
        raise RuntimeError(f"cannot write the boundaries for {key} in {out}: {error}") from error


def main() -> int:
    parser = argparse.ArgumentParser(description="Synthesise an audio spec by cloning a Spanish voice with Chatterbox.")
    parser.add_argument("--spec", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--force", action="store_true", help="re-synthesise even when the cache matches")
    parser.add_argument("--dry-run", action="store_true", help="list the turns without loading the model")
    parser.add_argument(
        "--references",
        default=os.environ.get("CHATTERBOX_REFERENCES", DEFAULT_REFERENCES),
        help="directory holding one <clip>.wav (or .mp3) per cloned voice",
    )
    parser.add_argument(
        "--python",
        default=os.environ.get("CHATTERBOX_PYTHON", DEFAULT_PYTHON),
        help="interpreter with chatterbox-tts and torchaudio",
    )
    args = parser.parse_args()

    try:
        with open(args.spec, encoding="utf-8") as handle:
            spec = json.load(handle)
    except (OSError, json.JSONDecodeError) as error:
        print(f"cannot prepare {args.spec}: {error}", file=sys.stderr)
        return 2

    known = set(VOICES) | set(VOICES.values())
    unknown = sorted(declared_voices(spec) - known)
    if unknown:
        print(f"unknown voice(s) {', '.join(unknown)}; accepted: {ACCEPTED}", file=sys.stderr)
        return 2

    planned = list(turns(spec, RATE, VOICES))
    if args.dry_run:
        print(f"{len(planned)} turn(s) -> {args.out}")
        for key, voice, _ in planned:
            print(f"  {key} {voice}")
        return 0

    try:
        os.makedirs(args.out, exist_ok=True)
    except OSError as error:
        print(f"cannot prepare {args.out}: {error}", file=sys.stderr)
        return 2

    pending = [turn for turn in planned if args.force or not is_cached(args.out, *turn)]
    counts = {"new": 0, "kept": len(planned) - len(pending)}
    if pending:
        jobs = []
        try:
            # Every reference is checked before the model is loaded: a missing
            # clip must not cost minutes of loading first.
            for key, voice, text in pending:
                jobs.append({"key": key, "voice": voice, "text": text, "language": LANGUAGE, "reference": reference_for(args.references, voice)})
            text_by_key = {job["key"]: job["text"] for job in jobs}

            def keep(key: str, voice: str, wav: str) -> None:
                store(key, voice, text_by_key[key], wav, args.out)
                counts["new"] += 1
                print(f"[{counts['new']}/{len(jobs)}] wrote {key} {voice}", flush=True)

            with tempfile.TemporaryDirectory(prefix="chatterbox-") as work:
                for job in jobs:
                    job["wav"] = os.path.join(work, f"{job['key']}.wav")
                speak(args.python, jobs, work, keep)
        except Exception as error:  # stop at the first failure and keep the cache
            print(f"failed: {error}", file=sys.stderr)
            print(f"{counts['new']} new, {counts['kept']} kept before the failure", file=sys.stderr)
            return 1
    print(f"{counts['new']} new, {counts['kept']} kept, {len(planned)} total")
    return 0


if __name__ == "__main__":
    sys.exit(main())
