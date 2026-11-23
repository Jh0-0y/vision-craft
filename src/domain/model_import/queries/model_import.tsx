import { useMutation, useQueryClient } from "@tanstack/react-query";

import { importModel } from "@/domain/model_import/apis/model_import";
import type { ImportOutcome } from "@/domain/model_import/apis/model_import.dto";
import type { AppError } from "@/shared/api/common.dto";

export function useImportModel(session: string) {
  const queryClient = useQueryClient();
  const { mutateAsync, isPending } = useMutation<
    ImportOutcome | null,
    AppError
  >({
    mutationFn: importModel,
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["run", session, "models"] }),
  });
  return { importModel: mutateAsync, isPending };
}
