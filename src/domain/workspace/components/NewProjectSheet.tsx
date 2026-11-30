import { useState } from "react";

import styles from "@/domain/workspace/components/Workspace.module.css";
import {
  useNewProject,
  usePickProjectLocation,
  useProjectLocation,
} from "@/domain/workspace/queries/workspace";
import { setJustMade } from "@/domain/workspace/store/justMade";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import {
  Band,
  Group,
  Row,
  focusFirstInvalid,
} from "@/shared/components/ui/DialogParts";
import { TextInput } from "@/shared/components/ui/Field";
import Segmented from "@/shared/components/ui/Segmented";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import type { AppError } from "@/shared/api/common.dto";
import { useStore } from "@/shared/store/rootStore";
import { errorMessage } from "@/utils/errorMessage";

/** UI-05: makes `<Location>/<Name>` and opens it. With YOLO Folder the new project's first
 * screen opens the labeled-data import (ADR-012 decision 5). */
export default function NewProjectSheet({
  yolo,
  onClose: close,
}: Readonly<{ yolo: boolean; onClose: () => void }>) {
  // hooks
  const { t } = useI18n();
  const dismissError = useStore((s) => s.dismissError);
  // Only this sheet's own Create failure, not one left in the store from elsewhere (H19c).
  const [error, setError] = useState<AppError | null>(null);
  const onClose = () => {
    if (error) dismissError();
    close();
  };
  const p = t.project;
  const [name, setName] = useState<string>(p.defaultName);
  const [picked, setPicked] = useState<string | null>(null);
  const [start, setStart] = useState<"empty" | "yolo">(yolo ? "yolo" : "empty");

  // queries
  const defaultLocation = useProjectLocation();
  const { create, isLoading } = useNewProject();
  const { pickLocation, isLoading: isPicking } = usePickProjectLocation();

  const location = picked ?? defaultLocation ?? "";
  const sep = location.includes("\\") ? "\\" : "/";
  const noName = name.trim() === "";
  const submit = (dialog: HTMLElement | null) => {
    // D9: an empty name keeps Create on; it lands on the field.
    if (focusFirstInvalid(dialog)) return;
    // A second Create clears the last failure's band (and the store's copy of it).
    if (error) {
      dismissError();
      setError(null);
    }
    // Set before the switch: the new project's screen mounts as soon as it opens.
    setJustMade({ firstRun: true, yolo: start === "yolo" });
    create(
      { location, name: name.trim() },
      {
        onSuccess: onClose,
        onError: (e) => {
          setJustMade({ firstRun: false, yolo: false });
          setError(e);
        },
      },
    );
  };

  return (
    <Dialog
      size="md"
      title={p.sheetTitle}
      description={p.lead}
      onClose={onClose}
      busy={isLoading}
      status={
        noName
          ? { text: t.dialog.toFix(1), tone: "danger" }
          : error
            ? { text: p.createFailed, tone: "danger" }
            : null
      }
      footer={
        <>
          <Button disabled={isLoading} onClick={onClose}>
            {p.cancel}
          </Button>
          <Button
            variant="primary"
            disabled={location === ""}
            busy={isLoading}
            onClick={(e) => submit(e.currentTarget.closest("dialog"))}
          >
            {p.create}
          </Button>
        </>
      }
    >
      {error && (
        <Band
          tone="danger"
          title={p.createFailTitle}
          action={
            <Button
              variant="plain"
              onClick={() => {
                dismissError();
                setError(null);
              }}
            >
              {t.errors.dismiss}
            </Button>
          }
        >
          {errorMessage(error, t.errors)}
        </Band>
      )}
      <Group title={p.projectGroup}>
        <Row label={p.name} error={noName && p.nameEmpty}>
          <TextInput
            aria-label={p.name}
            aria-invalid={noName || undefined}
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
          />
        </Row>
        <Row
          label={p.location}
          help={
            location ? (
              <>
                {p.willMake}{" "}
                <span className={styles.pathLine} data-selectable>
                  {location}
                  {sep}
                  {name.trim()}
                </span>
              </>
            ) : (
              p.pickLocation
            )
          }
        >
          <div className={styles.location}>
            <TextInput
              icon="folder"
              aria-label={p.location}
              value={location}
              placeholder={p.noLocation}
              readOnly
            />
            <Button
              busy={isPicking}
              onClick={() =>
                pickLocation(undefined, {
                  onSuccess: (l) => l && setPicked(l),
                })
              }
            >
              {p.choose}
            </Button>
          </div>
        </Row>
      </Group>
      <Band tone="neutral">{p.syncNote}</Band>
      <Group title={p.startWith}>
        <Row label={p.startWay} help={p.yoloHelp}>
          <Segmented
            label={p.startWith}
            value={start}
            options={[
              { value: "empty", label: p.startEmpty },
              { value: "yolo", label: p.startYolo },
            ]}
            onChange={setStart}
          />
        </Row>
      </Group>
    </Dialog>
  );
}
