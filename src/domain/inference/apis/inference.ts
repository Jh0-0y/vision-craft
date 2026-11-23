import type {
  NewPredict,
  Picked,
  PredictOutcome,
} from "@/domain/inference/apis/inference.dto";
import call from "@/shared/api";

/** Rust opens the file dialog and copies the image in; `null` when the user cancels. */
export const pickProbeImage = () => call<Picked | null>("pick_probe_image");

export const predictImage = (newPredict: NewPredict) =>
  call<PredictOutcome>("predict_image", { new: newPredict });
