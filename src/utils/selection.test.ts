import assert from "node:assert/strict";
import { test } from "node:test";

import { NO_SELECTION, all, click, marquee, within } from "./selection.ts";

const order = ["a", "b", "c", "d", "e"];
const plain = { toggle: false, shift: false };
const ids = (s: { ids: Set<string> }) => [...s.ids].sort();

void test("click picks one, ⌘ toggles, Shift takes a range from the anchor", () => {
  let s = click(NO_SELECTION, order, "b", plain);
  assert.deepEqual(ids(s), ["b"]);
  s = click(s, order, "d", { toggle: false, shift: true });
  assert.deepEqual(ids(s), ["b", "c", "d"]);
  // The anchor stays: a shorter range replaces the longer one.
  s = click(s, order, "c", { toggle: false, shift: true });
  assert.deepEqual(ids(s), ["b", "c"]);
  // Range backwards.
  s = click(s, order, "a", { toggle: false, shift: true });
  assert.deepEqual(ids(s), ["a", "b"]);
  s = click(s, order, "e", { toggle: true, shift: false });
  assert.deepEqual(ids(s), ["a", "b", "e"]);
  s = click(s, order, "a", { toggle: true, shift: false });
  assert.deepEqual(ids(s), ["b", "e"]);
  // ⌘⇧ adds a range from the new anchor (a) without dropping e.
  s = click(s, order, "c", { toggle: true, shift: true });
  assert.deepEqual(ids(s), ["a", "b", "c", "e"]);
  s = click(s, order, "d", plain);
  assert.deepEqual(ids(s), ["d"]);
});

void test("Shift with no anchor picks one", () => {
  const s = click(NO_SELECTION, order, "c", { toggle: false, shift: true });
  assert.deepEqual(ids(s), ["c"]);
});

void test("drag box replaces or adds; all; within", () => {
  const base = click(NO_SELECTION, order, "a", plain);
  assert.deepEqual(ids(marquee(base, ["c", "d"], false)), ["c", "d"]);
  assert.deepEqual(ids(marquee(base, ["c", "d"], true)), ["a", "c", "d"]);
  assert.deepEqual(ids(all(order)), order);
  assert.deepEqual(within(all(order), ["e", "x", "b"]), ["e", "b"]);
});
