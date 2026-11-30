// The defect the engine has to be unable to repeat: a capsule recorded with the
// default roster because its spec never named the voices the learner chose.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const SPECS = join(import.meta.dirname, "..", "specs");

function capsules() {
  return readdirSync(SPECS)
    .filter((name) => name.endsWith(".json"))
    .map((name) => ({ name, spec: JSON.parse(readFileSync(join(SPECS, name), "utf8")) }))
    .filter(({ spec }) => spec.capsule === true);
}

test("every capsule spec in the repository names the voices it must speak with", () => {
  const all = capsules();
  assert.ok(all.length > 0, "the sweep is meant to guard the capsules that exist");
  assert.deepEqual(
    all.filter(({ spec }) => !spec.voices).map(({ name }) => name),
    [],
    "a capsule without a voices map is recorded with the default roster instead of the learner's voices",
  );
});
