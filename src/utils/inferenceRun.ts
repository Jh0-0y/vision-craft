import type { Match } from "@/domain/validation/apis/validation.dto";

/** The settings one inference ran with (H23b): its result and progress belong to them, whatever
 * the fields say now. `input` is the image or video ID. */
export interface Ran {
  input: string;
  modelId: string;
  slice: boolean;
  /** Image Size (Full) or Tile Size (Tiled). */
  size: number;
  /** Tiled only. */
  overlap: number;
  match: Match;
  threshold: number;
  conf: number;
}

/** Which fields differ from the run (D5 S4 dots). A field of the other mode does not count; the
 * mode itself does. */
export function changed(ran: Ran, now: Omit<Ran, "input">) {
  const mode = ran.slice !== now.slice;
  const tiled = !mode && now.slice;
  const d = {
    model: ran.modelId !== now.modelId,
    mode,
    size:
      !mode &&
      (ran.size !== now.size || (tiled && ran.overlap !== now.overlap)),
    conf: ran.conf !== now.conf,
    merge:
      tiled && (ran.match !== now.match || ran.threshold !== now.threshold),
  };
  return { ...d, any: Object.values(d).some(Boolean) };
}

/** The "this result" line (D5 7): `Full · 640px · Confidence 0.25`, or with the tile's overlap
 * and merge. */
export function summary(ran: Ran, overlapWord: string) {
  const parts = ran.slice
    ? [
        "Tiled",
        `${ran.size}px`,
        `${overlapWord} ${ran.overlap}px`,
        `Confidence ${ran.conf.toFixed(2)}`,
        `${ran.match === "ios" ? "IoS" : "IoU"} ${ran.threshold.toFixed(2)}`,
      ]
    : ["Full", `${ran.size}px`, `Confidence ${ran.conf.toFixed(2)}`];
  return parts.join(" · ");
}
