import type { ImageItem } from "@/domain/dataset/apis/dataset.dto";
import { useDeleteImages } from "@/domain/dataset/queries/dataset";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { errorMessage } from "@/utils/errorMessage";

/** ADR-014: asks before deleting images for good, like deleting a class. */
export default function DeleteImagesDialog({
  session,
  datasetId,
  images,
  onClose,
  onDeleted,
}: Readonly<{
  session: string;
  datasetId: string;
  images: ImageItem[];
  onClose: () => void;
  onDeleted: () => void;
}>) {
  const { t } = useI18n();
  const im = t.images;
  const { remove, isDeleting, error } = useDeleteImages(session);
  const n = images.length;
  const labeled = images.filter((i) => i.labelState !== "none").length;
  const why =
    error &&
    (error.code === "JOB_BUSY" ? im.deleteBusy : errorMessage(error, t.errors));

  return (
    <Dialog
      kind="alert"
      title={im.deleteTitle(n)}
      description={why ?? im.deleteText(n, labeled)}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t.datasets.cancel}</Button>
          <Button
            variant="destructive"
            busy={isDeleting}
            disabled={!!why}
            onClick={() =>
              remove(
                { datasetId, imageIds: images.map((i) => i.id) },
                { onSuccess: onDeleted },
              )
            }
          >
            {im.deleteConfirm(n)}
          </Button>
        </>
      }
    />
  );
}
