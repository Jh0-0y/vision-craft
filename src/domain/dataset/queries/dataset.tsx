import { useEffect, useState } from "react";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  cancelImport,
  createDataset,
  hideImages,
  importDropped,
  listDatasets,
  listImages,
  pickAndImport,
  renameDataset,
} from "@/domain/dataset/apis/dataset";
import type {
  Dataset,
  ImageItem,
  ImportEvent,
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

export function usePickAndImport() {
  const { mutate, isPending } = useMutation<string | null, AppError, string>({
    mutationKey: ["dataset", "pickAndImport"],
    mutationFn: pickAndImport,
  });

  return { pickAndImport: mutate, isLoading: isPending };
}

export function useImportDropped() {
  const { mutate } = useMutation<string | null, AppError, string>({
    mutationKey: ["dataset", "importDropped"],
    mutationFn: importDropped,
  });

  return { importDropped: mutate };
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
      }
    });

    return () => {
      void unlisten.then((fn) => fn());
    };
  }, [queryClient, session]);

  return { event, dismiss: () => setEvent(null) };
}
