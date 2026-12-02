import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  createClass,
  deleteClass,
  getImageFilePath,
  getLabels,
  listClasses,
  mergeClass,
  renameClass,
  saveLabels,
  setClassColor,
  setNegative,
  setReviewed,
} from "@/domain/labeling/apis/labeling";
import type {
  LabelClass,
  Labels,
  NegativeResult,
  ReviewResult,
  Shape,
} from "@/domain/labeling/apis/labeling.dto";
import type { AppError } from "@/shared/api/common.dto";

// Image lists and counts live under ["dataset", session]; labels change them too.
const datasetKey = (session: string) => ["dataset", session];
const classesKey = (session: string) => ["labeling", session, "classes"];

/** Labels are read fresh each time an image opens: another window may have saved since. */
export function useLabels(session: string, imageId: string) {
  const { data, isError, refetch } = useQuery<Labels>({
    queryKey: ["labeling", session, "labels", imageId],
    queryFn: () => getLabels(imageId),
    staleTime: 0,
    gcTime: 0,
  });

  return { labels: data, isError, refetch };
}

/** Asked only when the image can't be opened (UI-21 ②). */
export function useImageFilePath(
  session: string,
  imageId: string,
  enabled: boolean,
) {
  const { data } = useQuery<string | null>({
    queryKey: ["labeling", session, "path", imageId],
    queryFn: () => getImageFilePath(imageId),
    enabled,
  });

  return { path: data ?? null };
}

export function useClasses(session: string, datasetId: string) {
  const { data, isLoading } = useQuery<LabelClass[]>({
    queryKey: [...classesKey(session), datasetId],
    queryFn: () => listClasses(datasetId),
    enabled: datasetId !== "",
  });

  return { classes: data ?? [], isLoading };
}

/** Refreshes lists, counts and classes after labels changed. */
function useInvalidateLabels(session: string) {
  const queryClient = useQueryClient();

  return () => {
    void queryClient.invalidateQueries({ queryKey: datasetKey(session) });
    void queryClient.invalidateQueries({ queryKey: classesKey(session) });
  };
}

export function useSaveLabels(session: string) {
  const invalidate = useInvalidateLabels(session);

  const { mutateAsync, isPending, error, reset } = useMutation<
    number,
    AppError,
    {
      imageId: string;
      baseRev: number | null;
      shapes: Shape[];
      negative: boolean;
      reviewed: boolean | null;
    }
  >({
    mutationKey: ["labeling", "save"],
    mutationFn: saveLabels,
    // The labeling screen shows its own band with Retry; a failed save never leaves that screen.
    meta: { ownError: true },
    onSuccess: invalidate,
  });

  return { save: mutateAsync, isSaving: isPending, error, reset };
}

export function useSetNegative(session: string) {
  const invalidate = useInvalidateLabels(session);

  const { mutate } = useMutation<
    NegativeResult,
    AppError,
    { datasetId: string; imageIds: string[]; negative: boolean }
  >({
    mutationKey: ["labeling", "setNegative"],
    mutationFn: setNegative,
    onSuccess: invalidate,
  });

  return { setNegative: mutate };
}

export function useSetReviewed(session: string) {
  const invalidate = useInvalidateLabels(session);

  const { mutate, isPending } = useMutation<
    ReviewResult,
    AppError,
    { datasetId: string; imageIds: string[]; reviewed: boolean }
  >({
    mutationKey: ["labeling", "setReviewed"],
    mutationFn: setReviewed,
    onSuccess: invalidate,
  });

  return { setReviewed: mutate, isSettingReviewed: isPending };
}

export function useCreateClass(session: string) {
  const invalidate = useInvalidateLabels(session);

  const { mutate, isPending } = useMutation<
    LabelClass,
    AppError,
    { datasetId: string; name: string }
  >({
    mutationKey: ["labeling", "createClass"],
    mutationFn: createClass,
    onSuccess: invalidate,
  });

  return { create: mutate, isLoading: isPending };
}

export function useRenameClass(session: string) {
  const invalidate = useInvalidateLabels(session);

  const { mutate } = useMutation<
    null,
    AppError,
    { classId: string; name: string }
  >({
    mutationKey: ["labeling", "renameClass"],
    mutationFn: renameClass,
    onSuccess: invalidate,
  });

  return { rename: mutate };
}

export function useSetClassColor(session: string) {
  const invalidate = useInvalidateLabels(session);

  const { mutate } = useMutation<
    null,
    AppError,
    { classId: string; color: number }
  >({
    mutationKey: ["labeling", "setClassColor"],
    mutationFn: setClassColor,
    onSuccess: invalidate,
  });

  return { setColor: mutate };
}

export function useDeleteClass(session: string) {
  const invalidate = useInvalidateLabels(session);

  const { mutate } = useMutation<number, AppError, string>({
    mutationKey: ["labeling", "deleteClass"],
    mutationFn: deleteClass,
    onSuccess: invalidate,
  });

  return { remove: mutate };
}

export function useMergeClass(session: string) {
  const invalidate = useInvalidateLabels(session);

  const { mutate } = useMutation<
    number,
    AppError,
    { from: string; into: string }
  >({
    mutationKey: ["labeling", "mergeClass"],
    mutationFn: mergeClass,
    onSuccess: invalidate,
  });

  return { merge: mutate };
}
