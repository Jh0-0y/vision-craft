import type { ImageItem } from "@/domain/dataset/apis/dataset.dto";
import { useDeleteImages } from "@/domain/dataset/queries/dataset";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Band, DeleteConseq } from "@/shared/components/ui/DialogParts";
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
  const jobBusy = error?.code === "JOB_BUSY";

  return (
    <Dialog
      size="alert"
      warn="danger"
      title={im.deleteTitle(n)}
      busy={isDeleting}
      onClose={onClose}
      footer={
        <>
          <Button disabled={isDeleting} onClick={onClose}>
            {t.datasets.cancel}
          </Button>
          <Button
            variant="destructive"
            busy={isDeleting}
            disabled={!!error}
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
    >
      {error && (
        <Band
          tone={jobBusy ? "warning" : "danger"}
          title={jobBusy ? t.dialog.busyTitle : errorMessage(error, t.errors)}
        >
          {jobBusy && t.dialog.busyText}
        </Band>
      )}
      <DeleteConseq
        gone={[im.deleteGone(n, labeled), im.deleteGoneSets]}
        keep={[im.deleteKeep]}
        note={!error && t.dialog.cantUndo}
      />
    </Dialog>
  );
}
