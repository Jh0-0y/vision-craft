import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MAX_ZOOM,
  addShape,
  duplicateShape,
  moveRect,
  rectFrom,
  resizeRect,
  stepIndex,
  zoomStep,
} from "./labelEdit.ts";

void test("rectFrom", () => {
  assert.deepEqual(rectFrom({ x: 30, y: 40 }, { x: 10, y: 5 }, 100, 50), {
    x: 10,
    y: 5,
    w: 20,
    h: 35,
  });
  // Clamped to the image.
  assert.deepEqual(rectFrom({ x: -5, y: 45 }, { x: 120, y: 60 }, 100, 50), {
    x: 0,
    y: 45,
    w: 100,
    h: 5,
  });
  assert.equal(rectFrom({ x: 1, y: 1 }, { x: 2, y: 30 }, 100, 50), null);
  assert.equal(rectFrom({ x: 110, y: 1 }, { x: 130, y: 30 }, 100, 50), null);
});

void test("moveRect keeps the box inside", () => {
  const r = { x: 10, y: 10, w: 20, h: 20 };
  assert.deepEqual(moveRect(r, 5, -3, 100, 50), { x: 15, y: 7, w: 20, h: 20 });
  assert.deepEqual(moveRect(r, 500, 500, 100, 50), {
    x: 80,
    y: 30,
    w: 20,
    h: 20,
  });
  assert.deepEqual(moveRect(r, -50, -50, 100, 50), {
    x: 0,
    y: 0,
    w: 20,
    h: 20,
  });
});

void test("resizeRect keeps the opposite corner", () => {
  const r = { x: 10, y: 10, w: 20, h: 20 };
  assert.deepEqual(resizeRect(r, "se", { x: 40, y: 45 }, 100, 50), {
    x: 10,
    y: 10,
    w: 30,
    h: 35,
  });
  assert.deepEqual(resizeRect(r, "nw", { x: 0, y: 5 }, 100, 50), {
    x: 0,
    y: 5,
    w: 30,
    h: 25,
  });
  // Dragging past the fixed corner flips the box.
  assert.deepEqual(resizeRect(r, "ne", { x: 5, y: 40 }, 100, 50), {
    x: 5,
    y: 30,
    w: 5,
    h: 10,
  });
  assert.equal(resizeRect(r, "se", { x: 10, y: 10 }, 100, 50), null);
});

void test("addShape clears negative in the same step", () => {
  const box = { classId: "c", kind: "box" as const, x: 0, y: 0, w: 5, h: 5 };
  const r = addShape({ shapes: [], negative: true }, box);
  assert.deepEqual(r, {
    doc: { shapes: [box], negative: false },
    clearedNegative: true,
  });
  assert.equal(
    addShape({ shapes: [], negative: false }, box).clearedNegative,
    false,
  );
});

void test("stepIndex", () => {
  const s = ["labeled", "none", "negative", "none"];
  assert.equal(stepIndex(s, 0, 1), 1);
  assert.equal(stepIndex(s, 0, -1), null);
  assert.equal(stepIndex(s, 3, 1), null);
  assert.equal(stepIndex(s, 1, 1, true), 3);
  assert.equal(stepIndex(s, 3, 1, true), null);
  assert.equal(stepIndex(s, 3, -1), 2);
});

void test("zoomStep", () => {
  assert.equal(zoomStep(1, 1), 1.25);
  assert.equal(zoomStep(1.25, -1), 1);
  assert.equal(zoomStep(MAX_ZOOM, 1), MAX_ZOOM);
});

void test("duplicateShape", () => {
  const box = { classId: "c", kind: "box" as const, x: 89, y: 0, w: 10, h: 10 };
  const doc = duplicateShape({ shapes: [box], negative: false }, 0, 100, 50);
  assert.equal(doc.shapes.length, 2);
  // 3% right and down, pushed back inside the 100-wide image.
  assert.deepEqual(doc.shapes[1], { ...box, x: 90, y: 1.5 });
});
