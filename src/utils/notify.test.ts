import assert from "node:assert/strict";
import { test } from "node:test";

import {
  addNote,
  dayGroup,
  jobPct,
  leftParts,
  pushCapped,
  stackJobs,
  toastMs,
  toggleInbox,
} from "./notify.ts";

void test("toastMs: 4 s, 8 s with buttons or for a job's end, failures stay", () => {
  assert.equal(toastMs({}), 4000);
  assert.equal(toastMs({ tone: "ok", actions: [] }), 4000);
  assert.equal(toastMs({ tone: "info" }), 4000);
  assert.equal(toastMs({ tone: "ok", actions: [1] }), 8000);
  assert.equal(toastMs({ tone: "info", job: true }), 8000);
  assert.equal(toastMs({ tone: "err" }), undefined);
  assert.equal(toastMs({ tone: "err", job: true }), undefined);
});

void test("stackJobs: the newest two show, the rest fold into the more line", () => {
  assert.deepEqual(stackJobs([], false), { more: [], shown: [] });
  assert.deepEqual(stackJobs(["a"], false), { more: [], shown: ["a"] });
  assert.deepEqual(stackJobs(["a", "b"], false), {
    more: [],
    shown: ["a", "b"],
  });
  assert.deepEqual(stackJobs(["a", "b", "c", "d"], false), {
    more: ["a", "b"],
    shown: ["c", "d"],
  });
  assert.deepEqual(stackJobs(["a", "b", "c"], true), {
    more: [],
    shown: ["a", "b", "c"],
  });
});

void test("jobPct: null while the size is unknown", () => {
  assert.equal(jobPct(null, 10), null);
  assert.equal(jobPct(3, 0), null);
  assert.equal(jobPct(42, 120), 35);
  assert.equal(jobPct(120, 120), 100);
  assert.equal(jobPct(130, 120), 100);
});

void test("leftParts: soon under a minute, hours past sixty minutes", () => {
  assert.deepEqual(leftParts(12), { soon: true, h: 0, m: 0 });
  assert.deepEqual(leftParts(180), { soon: false, h: 0, m: 3 });
  assert.deepEqual(leftParts(720), { soon: false, h: 0, m: 12 });
  assert.deepEqual(leftParts(4800), { soon: false, h: 1, m: 20 });
  assert.deepEqual(leftParts(3590), { soon: false, h: 1, m: 0 });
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
