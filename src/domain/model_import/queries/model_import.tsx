import { useMutation, useQueryClient } from "@tanstack/react-query";

/** Read app-wide (`useIsMutating`) while the worker checks the file. */
export const IMPORT_KEY = ["model", "import"];

import { importModel } from "@/domain/model_import/apis/model_import";
import type { ImportOutcome } from "@/domain/model_import/apis/model_import.dto";
import type { AppError } from "@/shared/api/common.dto";

export function useImportModel(session: string) {
  const queryClient = useQueryClient();
  const { mutateAsync, isPending } = useMutation<
    ImportOutcome | null,
    AppError
  >({
    mutationKey: IMPORT_KEY,
    mutationFn: importModel,
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["run", session, "models"] }),
  });
  return { importModel: mutateAsync, isPending };
}
