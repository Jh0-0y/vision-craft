import assert from "node:assert/strict";
import { test } from "node:test";

import type { MonitorJob, Usage } from "../domain/monitor/apis/monitor.dto.ts";
import {
  elapsed,
  fraction,
  gib,
  memPct,
  pct,
  warnToAnnounce,
} from "./monitor.ts";

const job = (o: Partial<MonitorJob> = {}): MonitorJob => ({
  kind: "train",
  id: "r1",
  done: 12,
  total: 100,
  unit: "epoch",
  elapsedSecs: 842,
  stopping: false,
  ...o,
});

void test("gib: one decimal, whole when it is whole", () => {
  assert.equal(gib(12_992_000_000), "12.1");
  assert.equal(gib(17_179_869_184), "16");
});

void test("pct / memPct: null when a side wasn't read", () => {
  assert.equal(pct(68, 100), 68);
  assert.equal(pct(null, 100), null);
  assert.equal(pct(1, 0), null);
  assert.equal(memPct(null), null);
  const u = { memUsed: 1, memTotal: 3 } as Usage;
  assert.equal(memPct(u), 33);
});

void test("fraction: 0 before the first progress", () => {
  assert.equal(fraction(job()), 0.12);
  assert.equal(fraction(job({ done: null, total: null })), 0);
});

void test("elapsed: mm:ss, h:mm:ss over an hour", () => {
  assert.equal(elapsed(842), "14:02");
  assert.equal(elapsed(4442), "1:14:02");
});

void test("warnToAnnounce: once per job", () => {
  assert.equal(warnToAnnounce(true, job(), new Set()), "r1");
  assert.equal(warnToAnnounce(true, job(), new Set(["r1"])), null);
  assert.equal(warnToAnnounce(false, job(), new Set()), null);
  assert.equal(warnToAnnounce(true, null, new Set()), null);
});
