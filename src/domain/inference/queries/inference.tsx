import { useRef, useState } from "react";

import { useMutation, useQueryClient } from "@tanstack/react-query";

/** Read app-wide (`useIsMutating`): the prediction outlives the tab that started it. */
export const PREDICT_KEY = ["inference", "predict"];

import {
  pickProbeImage,
  pickProbeVideo,
  predictImage,
  predictVideo,
  stopProbeVideo,
} from "@/domain/inference/apis/inference";
import type {
  NewPredict,
  NewPredictVideo,
  Picked,
  PredictOutcome,
  ProbeImage,
  ProbeVideo,
  VideoBox,
  VideoOutcome,
} from "@/domain/inference/apis/inference.dto";
import type { Match } from "@/domain/validation/apis/validation.dto";
import { stopJob } from "@/domain/training/apis/training";
import type { AppError } from "@/shared/api/common.dto";
import type { Ran } from "@/utils/inferenceRun";
import { MAX_BOXES, keepFrames } from "@/utils/video";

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
 * survive leaving the tab (P5 review). Settings apply to the next run only (H23b). */
export interface InferView {
  modelId: string;
  media: "image" | "video";
  image: ProbeImage | null;
  video: ProbeVideo | null;
  slice: boolean;
  match: Match;
  threshold: number;
  /** Full Image Size; `null` = the model's Trained Size. */
  fullSize: number | null;
  /** Tiled Tile Size, kept apart from Image Size (B5); `null` = the set's or the model's. */
  tileSize: number | null;
  /** Overlap in px (0 … half the tile); `null` = the start value for the Tile Size (PM H12). */
  overlap: number | null;
  conf: number;
  /** D5 6: Tile Merging is open; kept across tabs (C2). */
  mergeOpen: boolean;
  /** The image run and what it gave; `outcome` is null while it runs. */
  shown: { ran: Ran; outcome: PredictOutcome | null } | null;
}

export function useInference(session: string) {
  const predictor = usePredict(session);
  const [view, setView] = useState<InferView>({
    modelId: "",
    media: "image",
    image: null,
    video: null,
    slice: false,
    match: "iou",
    threshold: 0.5,
    fullSize: null,
    tileSize: null,
    overlap: null,
    // D6b 3: the inference screen alone starts at 0.5 (Auto-label and Validation keep 0.25).
    conf: 0.5,
    mergeOpen: false,
    shown: null,
  });
  const set = (part: Partial<InferView>) => setView((v) => ({ ...v, ...part }));
  return { predictor, view, set, video: useVideoRun(session) };
}

/** One video run (S16): `frames.current[i]` holds frame i's boxes as they come, in order. `ran`
 * is its settings; a newer run replaces the object, so old messages miss it. */
export interface VideoRun {
  ran: Ran;
  ready: number;
  total: number;
  fps: number | null;
  names: string[];
  outcome: VideoOutcome | null;
  /** Stopped by the screen at {@link MAX_BOXES}, or at a frame past `MAX_IMAGE_BOXES` (H24). */
  tooMany: boolean;
}

/** A broken file: the frames that came before are dropped (vc-ai plan, `predict-video`). */
const BROKEN = ["frame_count", "too_many_frames"];

function useVideoRun(session: string) {
  const queryClient = useQueryClient();
  const frames = useRef<VideoBox[][]>([]);
  const boxCount = useRef(0);
  // The frame on screen, kept here so a tab switch comes back to it.
  const at = useRef(0);
  const [run, setRun] = useState<VideoRun | null>(null);
  // Share 0..1 while a picked video is copied, checked and converted; null otherwise.
  const [preparing, setPreparing] = useState<number | null>(null);
  const { mutateAsync, isPending } = useMutation<
    VideoOutcome,
    AppError,
    { request: NewPredictVideo; ran: Ran }
  >({
    mutationKey: PREDICT_KEY,
    mutationFn: ({ request, ran }) =>
      predictVideo(request, (m) => {
        if (boxCount.current > MAX_BOXES) return;
        boxCount.current = keepFrames(
          frames.current,
          boxCount.current,
          m.frames,
        );
        if (boxCount.current > MAX_BOXES) {
          // `stop_job` itself cannot fail; if the call is lost the run goes on to its end
          // and every later message is dropped above, so there is nothing more to do.
          stopJob().catch(() => {});
          setRun((r) => (r?.ran === ran ? { ...r, tooMany: true } : r));
          return;
        }
        setRun((r) =>
          r?.ran === ran
            ? {
                ...r,
                ready: frames.current.length,
                total: m.total,
                fps: m.fps ?? r.fps,
                names: m.names ?? r.names,
              }
            : r,
        );
      }),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["run", session, "models"] }),
  });

  const start = (request: NewPredictVideo, ran: Ran) => {
    frames.current = [];
    boxCount.current = 0;
    at.current = 0;
    setRun({
      ran,
      ready: 0,
      total: 0,
      fps: null,
      names: [],
      outcome: null,
      tooMany: false,
    });
    void mutateAsync({ request, ran }).then(
      (outcome) => {
        const broken =
          outcome.kind === "failed" &&
          BROKEN.includes(String(outcome.failure.reason));
        if (broken) frames.current = [];
        setRun((r) =>
          r?.ran === ran
            ? {
                ...r,
                outcome,
                ready: frames.current.length,
                names: outcome.kind === "done" ? outcome.names : r.names,
              }
            : r,
        );
      },
      () => setRun((r) => (r?.ran === ran ? null : r)),
    );
  };

  const pick = () => {
    setPreparing(0);
    return pickProbeVideo(setPreparing).finally(() => setPreparing(null));
  };

  return {
    frames,
    lastFrame: () => at.current,
    keepFrame: (k: number) => {
      at.current = k;
    },
    run,
    clear: () => setRun(null),
    isPending,
    preparing,
    pick,
    start,
    stopPreparing: () => void stopProbeVideo(),
  };
}
export type Inference = ReturnType<typeof useInference>;
