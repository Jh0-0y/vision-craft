import { useState } from "react";

import { useMutation, useQueryClient } from "@tanstack/react-query";

/** Read app-wide (`useIsMutating`): the prediction outlives the tab that started it. */
export const PREDICT_KEY = ["inference", "predict"];

import {
  pickProbeImage,
  predictImage,
} from "@/domain/inference/apis/inference";
import type {
  NewPredict,
  Picked,
  PredictOutcome,
  ProbeImage,
} from "@/domain/inference/apis/inference.dto";
import type { Match } from "@/domain/validation/apis/validation.dto";
import type { AppError } from "@/shared/api/common.dto";

export function usePickProbe() {
  const { mutateAsync, isPending } = useMutation<Picked | null, AppError>({
    mutationFn: pickProbeImage,
  });
  return { pick: mutateAsync, isPending };
}

export function usePredict(session: string) {
  const queryClient = useQueryClient();
  const { mutateAsync, isPending, data, error, reset } = useMutation<
    PredictOutcome,
    AppError,
    NewPredict
  >({
    mutationKey: PREDICT_KEY,
    mutationFn: predictImage,
    // The job may have scrubbed an imported model (`cleaned`).
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["run", session, "models"] }),
  });
  return { predict: mutateAsync, isPending, outcome: data, error, reset };
}

/** What the inference tab shows; kept above the tabs so a running prediction and its result
 * survive leaving the tab (P5 review). `shown` is one request's result; another model, image
 * or slice setting hides it. */
export interface InferView {
  modelId: string;
  image: ProbeImage | null;
  slice: boolean;
  match: Match;
  threshold: number;
  shown: { key: string; outcome: PredictOutcome } | null;
}

export function useInference(session: string) {
  const predictor = usePredict(session);
  const [view, setView] = useState<InferView>({
    modelId: "",
    image: null,
    slice: false,
    match: "ios",
    threshold: 0.5,
    shown: null,
  });
  const set = (part: Partial<InferView>) => setView((v) => ({ ...v, ...part }));
  return { predictor, view, set };
}
export type Inference = ReturnType<typeof useInference>;
