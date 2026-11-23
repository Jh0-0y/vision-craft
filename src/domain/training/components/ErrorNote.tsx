import { Note } from "@/shared/components/ui/Feedback";
import type { AppError } from "@/shared/api/common.dto";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { errorMessage } from "@/utils/errorMessage";

export default function ErrorNote({ error }: Readonly<{ error: AppError }>) {
  const { t } = useI18n();
  return <Note tone="danger">{errorMessage(error, t.errors)}</Note>;
}
