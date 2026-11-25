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
  /** UI-13: the engine or FFmpeg is not installed. */
  | { step: "missing"; datasetId: string }
  | {
      step: "rejected";
      datasetId: string;
      picked: Extract<Picked, { kind: "rejected" }>;
    }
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
      /** The video's file name, for the end toast. */
      name: string | null;
      outcome: VideoOutcome | null;
      error: AppError | null;
    };

/** One video import at a time: pick → UI-12 → extract (band) → toast. Lives above the grid. */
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

  const fail = (error: AppError, datasetId: string | null) =>
    setState(
      datasetId &&
        (error.code === "ENGINE_MISSING" || error.code === "FFMPEG_MISSING")
        ? { step: "missing", datasetId }
        : {
            step: "finished",
            datasetId: null,
            name: null,
            outcome: null,
            error,
          },
    );

  const pick = (datasetId: string) => {
    // One at a time: a second ⇧⌘I would drop the band and leave a copy behind (PM review C-1).
    if (["picking", "picked", "running"].includes(state.step)) {
      return;
    }
    open(datasetId);
  };

  /** UI-12 Choose…: drops the staged copy and picks another file. */
  const pickAgain = () => {
    if (state.step !== "picked" && state.step !== "rejected") {
      return;
    }
    if (state.step === "picked") {
      void discardVideo(state.info.videoId);
    }
    open(state.datasetId);
  };

  const open = (datasetId: string) => {
    setState({ step: "picking" });
    pickVideo(datasetId).then(
      (p) =>
        setState(
          !p
            ? { step: "idle" }
            : p.kind === "rejected"
              ? { step: "rejected", datasetId, picked: p }
              : { step: "picked", datasetId, info: p },
        ),
      (e: AppError) => fail(e, datasetId),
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
          setState({
            step: "finished",
            datasetId,
            name: info.originalName,
            outcome,
            error: null,
          }),
        (error: AppError) => {
          // A call that never reached Rust leaves the copy staged.
          void discardVideo(info.videoId);
          fail(error, null);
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

  return { state, pick, pickAgain, start, stop: () => void stopJob(), close };
}

export type VideoImport = ReturnType<typeof useVideoImport>;
