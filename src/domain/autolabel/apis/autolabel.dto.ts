/** Mirrors `autolabel` (src-tauri/src/domain/autolabel/). */
import type { ClassTarget } from "@/domain/dataset/apis/dataset.dto";

export type Scope = "selected" | "unlabeled" | "notReviewed" | "all";

export type ModelRef =
  { kind: "pretrained"; file: string } | { kind: "model"; id: string };

export interface TileOpts {
  size: number;
  /** 0..0.5 of the tile. */
  overlap: number;
  mergeIou: number;
  /** Edge Margin, 0~64 px of the tile; left out = off. */
  edgeMargin?: number;
}

export interface PickedModel {
  weights: ModelRef;
  tile: TileOpts | null;
  /** Full mode's Image Size; null = the model's trained size. */
  imgsz: number | null;
  /** One per model class; null drops it. */
  classes: (ClassTarget | null)[];
}

export interface NewAutolabel {
  datasetId: string;
  scope: Scope;
  imageIds: string[];
  addToHuman: boolean;
  redoReviewed: boolean;
  models: PickedModel[];
  conf: number;
  wbfIou: number;
  perClassMax: number | null;
  /** null = Auto. */
  batch: number | null;
}

/** Counts of one scope; the button and the run use the same split. */
export interface Groups {
  none: number;
  auto: number;
  autoReviewed: number;
  human: number;
  humanMixed: number;
}

export interface Tally {
  done: number;
  written: number;
  boxes: number;
  /** Finished images the models found no box in. */
  empty: number;
  stale: number;
  errors: number;
}

export interface Started {
  id: string;
  total: number;
}

/** `job://progress` of an autolabel run. */
export interface AutolabelProgress {
  autolabelId?: string;
  stage?: "model" | "write";
  done?: number;
  total?: number;
  tally?: Tally;
}

/** `job://status` of an autolabel run (the final one carries `tally` and `stopped`). */
export interface AutolabelStatus {
  autolabelId?: string;
  status: { state: string; code?: string };
  stopped?: boolean;
  tally?: Tally;
}

/** Images a run takes: the same sum as Rust's `targets`. */
export function targetCount(
  g: Groups,
  o: { addToHuman: boolean; redoReviewed: boolean },
) {
  return (
    g.none +
    g.auto +
    (o.redoReviewed ? g.autoReviewed : 0) +
    (o.addToHuman ? g.human : 0)
  );
}
