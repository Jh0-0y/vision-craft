import { useEffect, useState } from "react";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  cancelImport,
  chooseDataset,
  createDataset,
  getProject,
  hideImages,
  importDropped,
  importYolo,
  listDatasets,
  listImages,
  pickImages,
  previewDropped,
  pickYoloFolder,
  renameDataset,
} from "@/domain/dataset/apis/dataset";
import type {
  ClassTarget,
  Dataset,
  ImageItem,
  ImagesPreview,
  ImportEvent,
  Project,
  YoloPreview,
} from "@/domain/dataset/apis/dataset.dto";
import { IMPORT_EVENT } from "@/domain/dataset/apis/dataset.dto";
import type { AppError } from "@/shared/api/common.dto";

import { listen } from "@tauri-apps/api/event";

// The media session is in every key, so opening another workspace never shows old rows.
const datasetKey = (session: string) => ["dataset", session];
const listKey = (session: string) => ["dataset", session, "list"];

export function useDatasets(session: string) {
  const { data, isLoading } = useQuery<Dataset[]>({
    queryKey: listKey(session),
    queryFn: listDatasets,
  });

  return { datasets: data ?? [], isLoading };
}

export function useProject(session: string) {
  const { data } = useQuery<Project>({
    queryKey: [...datasetKey(session), "project"],
    queryFn: getProject,
  });

  return data;
}

export function useChooseDataset(session: string) {
  const queryClient = useQueryClient();

  const { mutate, isPending } = useMutation<Dataset, AppError, string>({
    mutationKey: ["dataset", "choose"],
    mutationFn: chooseDataset,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: datasetKey(session) }),
  });

  return { choose: mutate, isLoading: isPending };
}

export function useCreateDataset(session: string) {
  const queryClient = useQueryClient();

  const { mutate, isPending } = useMutation<Dataset, AppError, string>({
    mutationKey: ["dataset", "create"],
    mutationFn: createDataset,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: listKey(session) }),
  });

  return { create: mutate, isLoading: isPending };
}

export function useRenameDataset(session: string) {
  const queryClient = useQueryClient();

  const { mutate, isPending } = useMutation<
    null,
    AppError,
    { id: string; name: string }
  >({
    mutationKey: ["dataset", "rename"],
    mutationFn: renameDataset,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: listKey(session) }),
  });

  return { rename: mutate, isLoading: isPending };
}

export function useImages(session: string, datasetId: string, search: string) {
  const { data, isLoading } = useQuery<ImageItem[]>({
    queryKey: ["dataset", session, "images", datasetId, search],
    queryFn: () => listImages(datasetId, search),
    // Typing in search keeps the old list instead of flashing the skeleton (S03d).
    placeholderData: (prev, prevQuery) =>
      prevQuery?.queryKey[3] === datasetId ? prev : undefined,
  });

  return { images: data ?? [], isLoading };
}

export function useHideImages(session: string) {
  const queryClient = useQueryClient();

  const { mutate, isPending } = useMutation<
    number,
    AppError,
    { datasetId: string; imageIds: string[] }
  >({
    mutationKey: ["dataset", "hide"],
    mutationFn: hideImages,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: datasetKey(session) }),
  });

  return { hide: mutate, isLoading: isPending };
}

/** Picks image files, or counts a drop (`dropped`), for the Import Images sheet. */
export function usePickImages() {
  const { mutate, isPending } = useMutation<
    ImagesPreview | null,
    AppError,
    { datasetId: string; dropped: boolean }
  >({
    mutationKey: ["dataset", "pickImages"],
    mutationFn: ({ datasetId, dropped }) =>
      dropped ? previewDropped(datasetId) : pickImages(datasetId),
  });

  return { pickImages: mutate, isPicking: isPending };
}

export function useImportDropped() {
  const { mutate, isPending } = useMutation<string | null, AppError, string>({
    mutationKey: ["dataset", "importDropped"],
    mutationFn: importDropped,
  });

  return { importDropped: mutate, isStarting: isPending };
}

export function usePickYoloFolder() {
  const { mutate, isPending } = useMutation<
    YoloPreview | null,
    AppError,
    string | null
  >({
    mutationKey: ["dataset", "pickYoloFolder"],
    mutationFn: pickYoloFolder,
  });

  return { pickYoloFolder: mutate, isReading: isPending };
}

export function useImportYolo() {
  const queryClient = useQueryClient();
  const { mutate, isPending } = useMutation<
    string,
    AppError,
    {
      datasetId: string;
      targets: ClassTarget[];
      negativeWhenMissing: boolean;
      replaceLabels: boolean;
      reviewed: boolean;
      newDataset: boolean;
    }
  >({
    mutationKey: ["dataset", "importYolo"],
    mutationFn: importYolo,
    // A dataset made for a failed start is gone again.
    onError: () => queryClient.invalidateQueries({ queryKey: ["dataset"] }),
  });

  return { importYolo: mutate, isLoading: isPending };
}

export function useCancelImport() {
  const { mutate } = useMutation<null, AppError>({
    mutationKey: ["dataset", "cancelImport"],
    mutationFn: cancelImport,
  });

  return { cancelImport: mutate };
}

/** Latest `dataset://import` event (any window may have started it). Lists refresh when it ends. */
export function useImportProgress(session: string) {
  const queryClient = useQueryClient();
  const [event, setEvent] = useState<ImportEvent | null>(null);

  useEffect(() => {
    const unlisten = listen<ImportEvent>(IMPORT_EVENT, (e) => {
      setEvent(e.payload);
      if (e.payload.finished) {
        void queryClient.invalidateQueries({ queryKey: datasetKey(session) });
        // A YOLO import adds classes and labels.
        void queryClient.invalidateQueries({ queryKey: ["labeling", session] });
      }
    });

    return () => {
      void unlisten.then((fn) => fn());
    };
  }, [queryClient, session]);

  return { event, dismiss: () => setEvent(null) };
}
