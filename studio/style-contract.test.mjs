// The stylesheet is the one place a control's shape and a state's colour live, so a
// class the view emits and the stylesheet never draws is a name that lies: the node
// renders with the browser's own control or with nothing at all. These three pins
// come from the TSP sweep over `studio/ui/studio.js` (see the plan at
// odd/tsp/…): each one names the class the view emits and the rule that must exist.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const css = await readFile(new URL("./ui/studio.css", import.meta.url), "utf8");

/** A selector only counts when it carries at least one declaration, not when it is named in a comment. */
const drawn = (selector) => {
  const pattern = new RegExp(`(^|[},])\\s*[^{}]*\\${selector}\\s*(,[^{}]*)?\\{[^}]*:[^}]*\\}`, "m");
  return pattern.test(css);
};

test("the home audio row opens with a drawn control, not the browser's own button", () => {
  assert.ok(drawn(".audio-open"), "studio.js renders <button class=\"audio-open\"> in the home audio list; studio.css must draw it");
});

test("the tutor fieldset is drawn like every other block of the settings page", () => {
  assert.ok(drawn(".tutor-choice"), "studio.js renders <fieldset class=\"tutor-choice\"> next to the .preference fieldsets; studio.css must draw it");
});

test("an interrupted task says its state with one visible treatment", () => {
  assert.ok(drawn(".interrupted"), "studio.js renders class=\"next-cta interrupted\" and tasks-ui.test.mjs locates it; studio.css must draw the interrupted state");
});
