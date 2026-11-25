import type {
  LabelEditor,
  LabelEditorState,
} from "@/domain/labeling/store/editor.state";
import type { BoundState } from "@/shared/store/rootStore";

import type { SlicePattern } from "zustand";

const HISTORY_LIMIT = 200;

const closed: LabelEditor = {
  imageId: null,
  baseRev: null,
  doc: { shapes: [], negative: false },
  base: [],
  past: [],
  future: [],
  version: 0,
  savedVersion: 0,
  selected: null,
};

const createLabelEditorSlice: SlicePattern<LabelEditorState, BoundState> = (
  set,
) => ({
  editor: closed,
  openLabels: (imageId, labels) =>
    set(
      (state) => {
        state.editor = {
          ...closed,
          imageId,
          baseRev: labels.rev,
          doc: { shapes: labels.shapes, negative: labels.negative },
          base: labels.shapes,
        };
      },
      false,
      "labeling/open",
    ),
  closeLabels: () =>
    set(
      (state) => {
        state.editor = closed;
      },
      false,
      "labeling/close",
    ),
  editLabels: (doc, selected) =>
    set(
      (state) => {
        const e = state.editor;
        e.past.push(e.doc);
        if (e.past.length > HISTORY_LIMIT) {
          e.past.shift();
        }
        e.future = [];
        e.doc = doc;
        e.version += 1;
        if (selected !== undefined) {
          e.selected = selected;
        }
      },
      false,
      "labeling/edit",
    ),
  undoLabels: () =>
    set(
      (state) => {
        const e = state.editor;
        const prev = e.past.pop();
        if (prev) {
          e.future.push(e.doc);
          e.doc = prev;
          e.version += 1;
          e.selected = null;
        }
      },
      false,
      "labeling/undo",
    ),
  redoLabels: () =>
    set(
      (state) => {
        const e = state.editor;
        const next = e.future.pop();
        if (next) {
          e.past.push(e.doc);
          e.doc = next;
          e.version += 1;
          e.selected = null;
        }
      },
      false,
      "labeling/redo",
    ),
  selectShape: (index) =>
    set(
      (state) => {
        state.editor.selected = index;
      },
      false,
      "labeling/select",
    ),
  labelsSaved: (imageId, rev, version) =>
    set(
      (state) => {
        // A save that finishes after the image changed must not touch the new one.
        if (state.editor.imageId === imageId) {
          state.editor.baseRev = rev;
          state.editor.savedVersion = version;
        }
      },
      false,
      "labeling/saved",
    ),
});

export default createLabelEditorSlice;
