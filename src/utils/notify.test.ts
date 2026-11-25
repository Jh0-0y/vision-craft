import assert from "node:assert/strict";
import { test } from "node:test";

import {
  addNote,
  dayGroup,
  pushCapped,
  toastMs,
  toggleInbox,
} from "./notify.ts";

void test("toastMs: 4 s, 8 s with buttons or on failure", () => {
  assert.equal(toastMs({}), 4000);
  assert.equal(toastMs({ tone: "ok", actions: [] }), 4000);
  assert.equal(toastMs({ tone: "info" }), 4000);
  assert.equal(toastMs({ tone: "ok", actions: [1] }), 8000);
  assert.equal(toastMs({ tone: "err" }), 8000);
});

void test("pushCapped keeps the newest first", () => {
  assert.deepEqual(pushCapped([2, 1], 3, 3), [3, 2, 1]);
  assert.deepEqual(pushCapped([3, 2, 1], 4, 3), [4, 3, 2]);
  const hundred = Array.from({ length: 100 }, (_, i) => i);
  assert.equal(pushCapped(hundred, -1, 100).length, 100);
  assert.equal(pushCapped(hundred, -1, 100)[0], -1);
});

void test("dayGroup by local day", () => {
  const now = new Date(2026, 10, 25, 9, 0).getTime();
  assert.equal(dayGroup(new Date(2026, 10, 25, 0, 1).getTime(), now), "today");
  assert.equal(
    dayGroup(new Date(2026, 10, 24, 23, 59).getTime(), now),
    "yesterday",
  );
  assert.equal(dayGroup(new Date(2026, 10, 23, 12).getTime(), now), "earlier");
});

void test("bell dot only for a note that came while the inbox was closed", () => {
  const n = (id: number) => ({ id, unread: true });
  let box = {
    notes: [] as { id: number; unread: boolean }[],
    dot: false,
    open: false,
  };
  assert.equal(box.dot, false);
  box = addNote(box, n(1));
  assert.equal(box.dot, true);
  box = toggleInbox(box, true);
  assert.equal(box.dot, false);
  assert.equal(box.notes[0].unread, true);
  box = addNote(box, n(2));
  assert.equal(box.dot, false, "seen while open");
  box = toggleInbox(box, false);
  assert.deepEqual(
    box.notes.map((x) => x.unread),
    [false, false],
  );
  assert.equal(box.dot, false);
  for (let i = 0; i < 120; i++) box = addNote(box, n(10 + i));
  assert.equal(box.notes.length, 100);
  assert.equal(box.dot, true);
});
