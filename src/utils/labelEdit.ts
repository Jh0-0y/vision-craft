// Type-only imports: erased at runtime, so node --test needs no alias resolution.
import type { Shape } from "@/domain/labeling/apis/labeling.dto";

/** What one undo step restores: the boxes and the negative flag of one image. */
export interface LabelDoc {
  shapes: Shape[];
  negative: boolean;
}

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Corner = "nw" | "ne" | "sw" | "se";

/** Drags shorter than this (image pixels) are clicks, not boxes. */
const MIN_SIDE = 2;

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(Math.max(v, lo), hi);

/** Box spanned by two points, clamped to the image. `null` when too small to be a drag. */
export function rectFrom(
  a: Point,
  b: Point,
  width: number,
  height: number,
): Rect | null {
  const x1 = clamp(Math.min(a.x, b.x), 0, width);
  const y1 = clamp(Math.min(a.y, b.y), 0, height);
  const x2 = clamp(Math.max(a.x, b.x), 0, width);
  const y2 = clamp(Math.max(a.y, b.y), 0, height);
  if (x2 - x1 < MIN_SIDE || y2 - y1 < MIN_SIDE) {
    return null;
  }

  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** Moves a box by (dx, dy) without changing its size or leaving the image. */
export function moveRect(
  r: Rect,
  dx: number,
  dy: number,
  width: number,
  height: number,
): Rect {
  return {
    ...r,
    x: clamp(r.x + dx, 0, width - r.w),
    y: clamp(r.y + dy, 0, height - r.h),
  };
}

/** Drags one corner to `p`; the opposite corner stays. `null` when the box would vanish. */
export function resizeRect(
  r: Rect,
  corner: Corner,
  p: Point,
  width: number,
  height: number,
): Rect | null {
  const fixed = {
    x: corner.endsWith("w") ? r.x + r.w : r.x,
    y: corner.startsWith("n") ? r.y + r.h : r.y,
  };

  return rectFrom(fixed, p, width, height);
}

/** Adds a box. A negative image stops being negative in the same step (S06 ③). */
export function addShape(
  doc: LabelDoc,
  shape: Shape,
): { doc: LabelDoc; clearedNegative: boolean } {
  return {
    doc: { shapes: [...doc.shapes, shape], negative: false },
    clearedNegative: doc.negative,
  };
}

/** Next (`dir` 1) or previous (-1) image index; with `unlabeledOnly`, the next one not labeled
 * yet. `null` at the end of the list. */
export function stepIndex(
  states: readonly string[],
  from: number,
  dir: 1 | -1,
  unlabeledOnly = false,
): number | null {
  for (let i = from + dir; i >= 0 && i < states.length; i += dir) {
    if (!unlabeledOnly || states[i] === "none") {
      return i;
    }
  }

  return null;
}

/** Zoom limits, as screen pixels per image pixel. */
export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 8;

/** Pan (image center from stage center, screen px) kept so the image can't be dragged away
 * (H8): an image smaller than the stage stays inside it, a larger one keeps covering it. */
export function clampPan(
  pan: Point,
  image: { w: number; h: number },
  stage: { w: number; h: number },
): Point {
  const lx = Math.abs(stage.w - image.w) / 2;
  const ly = Math.abs(stage.h - image.h) / 2;

  return { x: clamp(pan.x, -lx, lx), y: clamp(pan.y, -ly, ly) };
}

/** One ⌘+ (`dir` 1) or ⌘− (-1) step from `scale`, 1.25× at a time, kept within the limits. */
export function zoomStep(scale: number, dir: 1 | -1): number {
  return clamp(dir > 0 ? scale * 1.25 : scale / 1.25, MIN_ZOOM, MAX_ZOOM);
}

/** ⌘D: a copy of box `i` moved 3% of the image down-right (kept inside it), added at the end. */
export function duplicateShape(
  doc: LabelDoc,
  i: number,
  width: number,
  height: number,
): LabelDoc {
  const s = doc.shapes[i];
  const copy = {
    ...s,
    ...moveRect(s, width * 0.03, height * 0.03, width, height),
  };

  return { ...doc, shapes: [...doc.shapes, copy] };
}

/** Same place and class (F14: a box moved back is not "edited"). */
export function sameBox(a: Shape, b: Shape | undefined) {
  return (
    !!b &&
    a.classId === b.classId &&
    a.x === b.x &&
    a.y === b.y &&
    a.w === b.w &&
    a.h === b.h
  );
}
