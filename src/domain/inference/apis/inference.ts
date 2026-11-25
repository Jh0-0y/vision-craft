import type {
  NewPredict,
  NewPredictVideo,
  Picked,
  PickedVideo,
  PredictOutcome,
  VideoFrames,
  VideoOutcome,
} from "@/domain/inference/apis/inference.dto";
import call from "@/shared/api";

import { Channel } from "@tauri-apps/api/core";

/** Rust opens the file dialog and copies the image in; `null` when the user cancels. */
export const pickProbeImage = () => call<Picked | null>("pick_probe_image");

export const predictImage = (newPredict: NewPredict) =>
  call<PredictOutcome>("predict_image", { new: newPredict });

/** Rust opens the dialog, copies the video in and converts it when needed (`onProgress` 0..1;
 * `stopProbeVideo` stops that). `null` when the user cancels. */
export const pickProbeVideo = (onProgress: (share: number) => void) => {
  const progress = new Channel<number>();
  progress.onmessage = onProgress;
  return call<PickedVideo | null>("pick_probe_video", { progress });
};

export const stopProbeVideo = () => call<void>("stop_probe_video");

/** Resolves when the job ends; frames come to `onFrames` meanwhile (`stopJob` stops it). */
export const predictVideo = (
  newPredict: NewPredictVideo,
  onFrames: (m: VideoFrames) => void,
) => {
  const frames = new Channel<VideoFrames>();
  frames.onmessage = onFrames;
  return call<VideoOutcome>("predict_video", { new: newPredict, frames });
};

/** Save Result… (F26): a save dialog, then the original with these boxes as a PNG. `false` when
 * cancelled. `color` is the box's `--category-N` as `#RRGGBB`. */
export async function saveResult(args: {
  imageId: string;
  name: string;
  boxes: { xyxy: [number, number, number, number]; color: string }[];
}) {
  return call<boolean>("save_result", args);
}

/** Show in Finder / Explorer for the last saved result. */
export async function revealResult() {
  return call<void>("reveal_result");
}
