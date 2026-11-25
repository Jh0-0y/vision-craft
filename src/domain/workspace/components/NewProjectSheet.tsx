import { useState } from "react";

import styles from "@/domain/workspace/components/Workspace.module.css";
import {
  useNewProject,
  usePickProjectLocation,
  useProjectLocation,
} from "@/domain/workspace/queries/workspace";
import { setJustMade } from "@/domain/workspace/store/justMade";
import ErrorAlert from "@/shared/components/error/ErrorAlert";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Field, TextInput } from "@/shared/components/ui/Field";
import Segmented from "@/shared/components/ui/Segmented";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { useStore } from "@/shared/store/rootStore";

/** UI-05: makes `<Location>/<Name>` and opens it. With YOLO Folder the new project's first
 * screen opens the labeled-data import (ADR-012 decision 5). */
export default function NewProjectSheet({
  yolo,
  onClose: close,
}: Readonly<{ yolo: boolean; onClose: () => void }>) {
  // hooks
  const { t } = useI18n();
  const dismissError = useStore((s) => s.dismissError);
  // A failure shown in the sheet goes with it.
  const onClose = () => {
    dismissError();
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
  const ready = name.trim() !== "" && location !== "";
  const submit = () => {
    // Set before the switch: the new project's screen mounts as soon as it opens.
    setJustMade({ firstRun: true, yolo: start === "yolo" });
    create(
      { location, name: name.trim() },
      {
        onSuccess: onClose,
        onError: () => setJustMade({ firstRun: false, yolo: false }),
      },
    );
  };

  return (
    <Dialog
      title={p.sheetTitle}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{p.cancel}</Button>
          <Button
            variant="primary"
            disabled={!ready}
            busy={isLoading}
            onClick={submit}
          >
            {p.create}
          </Button>
        </>
      }
    >
      <ErrorAlert />
      <Field label={p.name}>
        <TextInput
          value={name}
          maxLength={100}
          autoFocus
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field
        label={p.location}
        help={
          <>
            {location ? (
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
            )}
            <br />
            {p.syncNote}
          </>
        }
      >
        <div className={styles.location}>
          <TextInput
            icon="folder"
            value={location}
            placeholder={p.noLocation}
            readOnly
          />
          <Button
            busy={isPicking}
            onClick={() =>
              pickLocation(undefined, { onSuccess: (l) => l && setPicked(l) })
            }
          >
            {p.choose}
          </Button>
        </div>
      </Field>
      <Field
        label={p.startWith}
        help={start === "yolo" ? p.yoloHelp : undefined}
      >
        <Segmented
          label={p.startWith}
          value={start}
          options={[
            { value: "empty", label: p.startEmpty },
            { value: "yolo", label: p.startYolo },
          ]}
          onChange={setStart}
        />
      </Field>
    </Dialog>
  );
}
