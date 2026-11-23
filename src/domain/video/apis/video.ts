import type { Picked, VideoOutcome } from "@/domain/video/apis/video.dto";
import call from "@/shared/api";

/** Opens the file picker in Rust; `null` when cancelled. */
export async function pickVideo(datasetId: string) {
  return call<Picked | null>("pick_video", { datasetId });
}

/** Resolves when the job ends; progress comes as `VIDEO_PROGRESS`, `stopJob` stops it. */
export async function importVideo(videoId: string, every: number) {
  return call<VideoOutcome>("import_video", { videoId, every });
}

export async function discardVideo(videoId: string) {
  return call<void>("discard_video", { videoId });
}
