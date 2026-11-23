import type { ImportOutcome } from "@/domain/model_import/apis/model_import.dto";
import call from "@/shared/api";

/** Rust opens the file dialog and checks the copy; `null` when the user cancels. */
export const importModel = () => call<ImportOutcome | null>("import_model");
