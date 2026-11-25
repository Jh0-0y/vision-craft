import assert from "node:assert/strict";
import { test } from "node:test";

import { create } from "zustand";
import { immer } from "zustand/middleware/immer";

import type { Shape } from "../apis/labeling.dto.ts";
import type { LabelEditorState } from "./editor.state.ts";
import createLabelEditorSlice, { originOf } from "./slice.ts";

const box = (classId: string, x: number): Shape => ({
  classId,
  kind: "box",
  x,
  y: 0,
  w: 10,
  h: 10,
});

void test("a box keeps its place as opened through edits (F14)", () => {
  const store = create<LabelEditorState>()(
    // The slice uses `set` and `get` of its own part; the root store type is not needed here.
    immer((set, get, api) =>
      (
        createLabelEditorSlice as never as (...a: unknown[]) => LabelEditorState
      )(set, get, api),
    ),
  );
  const s = () => store.getState();
  s().openLabels("img", {
    rev: 1,
    shapes: [box("a", 0), box("b", 20), box("c", 40)],
    negative: false,
  } as never);
  const shapes = () => s().editor.doc.shapes;
  const moved = (i: number, x: number) => ({
    ...s().editor.doc,
    shapes: shapes().map((b, j) => (j === i ? { ...b, x } : b)),
  });

  s().editLabels(moved(1, 25));
  assert.equal(originOf(shapes()[1]), 1, "moved in place");
  // Delete the first box: the others keep their origins.
  s().editLabels({ ...s().editor.doc, shapes: shapes().slice(1) });
  assert.deepEqual(shapes().map(originOf), [1, 2]);
  // A drawn box has none; moving it keeps none.
  s().editLabels({ ...s().editor.doc, shapes: [...shapes(), box("a", 60)] });
  s().editLabels(moved(2, 70));
  assert.deepEqual(shapes().map(originOf), [1, 2, undefined]);
  // Undo brings back objects that already know their origin.
  s().undoLabels();
  s().undoLabels();
  s().undoLabels();
  assert.deepEqual(shapes().map(originOf), [0, 1, 2]);
});
