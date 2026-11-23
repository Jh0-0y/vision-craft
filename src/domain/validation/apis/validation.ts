import type { NewVal, ValScore } from "@/domain/validation/apis/validation.dto";
import call from "@/shared/api";

/** Returns the validation job ID; status comes as `job://status` with `valId`. */
export const startValidation = (newVal: NewVal) =>
  call<string>("start_validation", { new: newVal });

/** A model's finished validations, newest first. */
export const listValScores = (modelId: string) =>
  call<ValScore[]>("list_val_scores", { modelId });
