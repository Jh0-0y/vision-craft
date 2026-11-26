import { useEffect, useState } from "react";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  cancelExport,
  cancelImport,
  exportDataset,
  exportSummary,
  chooseDataset,
  createDataset,
  getProject,
  deleteImages,
  importDropped,
  importYolo,
  listDatasets,
  listImages,
  pickImages,
  previewDropped,
  pickYoloFolder,
  previewDroppedYolo,
  renameDataset,
} from "@/domain/dataset/apis/dataset";
import type {
  ClassTarget,
  Dataset,
  ExportFormat,
  ExportProgress,
  ExportSpec,
  ExportSummary,
  Exported,
  ImageItem,
  ImagesPreview,
  ImportEvent,
  Project,
  YoloPreview,
} from "@/domain/dataset/apis/dataset.dto";
import { EXPORT_EVENT, IMPORT_EVENT } from "@/domain/dataset/apis/dataset.dto";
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

/** Deletes images; the dialog that asks shows its own error (`meta.ownError`). */
export function useDeleteImages(session: string) {
  const queryClient = useQueryClient();

  const { mutate, isPending, error, reset } = useMutation<
    number,
    AppError,
    { datasetId: string; imageIds: string[] }
  >({
    mutationKey: ["dataset", "delete"],
    mutationFn: deleteImages,
    meta: { ownError: true },
    // Sets and scores lose the images too (their counts change). Not awaited: the deleted
    // image's own queries fail and retry, and the caller (closing the dialog) must not wait.
    onSuccess: () => {
      void queryClient.invalidateQueries({
        predicate: (q) => q.queryKey[1] === session,
      });
    },
  });

  return { remove: mutate, isDeleting: isPending, error, reset };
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
    { datasetId: string | null; zip: boolean; dropped?: boolean }
  >({
    mutationKey: ["dataset", "pickYoloFolder"],
    mutationFn: ({ datasetId, zip, dropped }) =>
      dropped
        ? previewDroppedYolo(datasetId)
        : pickYoloFolder({ datasetId, zip }),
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
      targets: (ClassTarget | null)[];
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

/** UI-19 footer counts for the sheet as it is; off while no class is chosen. */
export function useExportSummary(session: string, spec: ExportSpec | null) {
  const { data, isFetching } = useQuery<ExportSummary, AppError>({
    queryKey: [...datasetKey(session), "export", spec],
    queryFn: () => exportSummary(spec!),
    enabled: spec !== null,
    placeholderData: (prev) => prev,
  });

  return { summary: spec ? data : undefined, isFetching };
}

/** Writes an export; `progress` while it runs (null before the first event). */
export function useExport() {
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const { mutate, isPending, error, reset } = useMutation<
    Exported | null,
    AppError,
    { spec: ExportSpec; format: ExportFormat }
  >({
    mutationKey: ["dataset", "export"],
    mutationFn: exportDataset,
    onSettled: () => setProgress(null),
  });

  useEffect(() => {
    const unlisten = listen<ExportProgress>(EXPORT_EVENT, (e) =>
      setProgress(e.payload),
    );
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  return {
    start: mutate,
    isExporting: isPending,
    progress: isPending ? progress : null,
    error,
    reset,
    cancel: () => void cancelExport(),
  };
}
