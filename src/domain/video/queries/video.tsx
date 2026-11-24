import { useEffect, useState } from "react";

import { useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";

import {
  discardVideo,
  importVideo,
  pickVideo,
} from "@/domain/video/apis/video";
import {
  type Picked,
  VIDEO_PROGRESS,
  type VideoInfo,
  type VideoOutcome,
  type VideoProgress,
} from "@/domain/video/apis/video.dto";
import { stopJob } from "@/domain/training/apis/training";
import type { AppError } from "@/shared/api/common.dto";
import type { ExtractOptions } from "@/utils/video";

export type VideoStep =
  | { step: "idle" }
  | { step: "picking" }
  /** S18a-video: the engine or ffmpeg is not installed. */
  | { step: "missing" }
  | { step: "rejected"; picked: Extract<Picked, { kind: "rejected" }> }
  | { step: "picked"; datasetId: string; info: VideoInfo }
  | {
      step: "running";
      datasetId: string;
      info: VideoInfo;
      progress: VideoProgress | null;
    }
  | {
      step: "finished";
      datasetId: string | null;
      outcome: VideoOutcome | null;
      error: AppError | null;
    };

/** One video import at a time: pick → S04 → extract (H04 band) → result. Lives above the grid. */
export function useVideoImport(session: string) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<VideoStep>({ step: "idle" });

  useEffect(() => {
    const unlisten = listen<VideoProgress>(VIDEO_PROGRESS, (e) =>
      setState((s) =>
        s.step === "running" && s.info.videoId === e.payload.videoId
          ? { ...s, progress: e.payload }
          : s,
      ),
    );

    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  const fail = (error: AppError) =>
    setState(
      error.code === "ENGINE_MISSING" || error.code === "FFMPEG_MISSING"
        ? { step: "missing" }
        : { step: "finished", datasetId: null, outcome: null, error },
    );

  const pick = (datasetId: string) => {
    // One at a time: a second ⇧⌘I would drop the band and leave a copy behind (PM review C-1).
    if (["picking", "picked", "running"].includes(state.step)) {
      return;
    }
    setState({ step: "picking" });
    pickVideo(datasetId).then(
      (p) =>
        setState(
          !p
            ? { step: "idle" }
            : p.kind === "rejected"
              ? { step: "rejected", picked: p }
              : { step: "picked", datasetId, info: p },
        ),
      fail,
    );
  };

  const start = (extract: ExtractOptions) => {
    if (state.step !== "picked") {
      return;
    }
    const { datasetId, info } = state;
    setState({ step: "running", datasetId, info, progress: null });
    importVideo(info.videoId, extract)
      .then(
        (outcome) =>
          setState({ step: "finished", datasetId, outcome, error: null }),
        (error: AppError) => {
          // A call that never reached Rust leaves the copy staged.
          void discardVideo(info.videoId);
          fail(error);
        },
      )
      .finally(() =>
        queryClient.invalidateQueries({ queryKey: ["dataset", session] }),
      );
  };

  const close = () => {
    if (state.step === "picked") {
      void discardVideo(state.info.videoId);
    }
    setState({ step: "idle" });
  };

  return { state, pick, start, stop: () => void stopJob(), close };
}

export type VideoImport = ReturnType<typeof useVideoImport>;
