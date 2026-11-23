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
} from "@/domain/inference/apis/inference.dto";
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
