/** Mirrors `labeling::Shape`: a box in pixels of the upright (EXIF-applied) image. */
export interface Shape {
  classId: string;
  kind: "box";
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Mirrors `labeling::Labels`. `rev` is `null` before the first save. */
export interface Labels {
  rev: number | null;
  negative: boolean;
  shapes: Shape[];
}

/** Mirrors `labeling::Class`. `color` is a palette slot. */
export interface LabelClass {
  id: string;
  name: string;
  color: number;
  imageCount: number;
  boxCount: number;
}

/** Mirrors `labeling::ReviewResult`. */
export interface ReviewResult {
  changed: number;
  /** Images without labels have nothing to review. */
  unlabeled: number;
}

export interface NegativeResult {
  changed: number;
  /** Images with boxes cannot be marked negative. */
  refused: number;
}
