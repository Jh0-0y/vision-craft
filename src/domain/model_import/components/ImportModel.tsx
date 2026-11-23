import { useState } from "react";

import sets from "@/domain/training/components/TrainingSets.module.css";
import styles from "@/domain/model_import/components/ImportModel.module.css";
import type { ImportOutcome } from "@/domain/model_import/apis/model_import.dto";
import { useImportModel } from "@/domain/model_import/queries/model_import";
import type { Model } from "@/domain/training/apis/run.dto";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import Icon from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import {
  failureBranch,
  jobFailKey,
  pickBranch,
  rejectBranch,
} from "@/utils/modelReject";

/** Classes as "0 ball · 1 player" (names are file text; React renders them as text). */
export const classLine = (names: string[]) =>
  names.map((n, i) => `${i} ${n}`).join(" · ");

/**
 * "Import Model…" (S21): Rust shows the file dialog, copies and checks the file in one call,
 * then this shows what came in (S21) or why not (S21b).
 */
export default function ImportModel({
  session,
  disabled,
  onImported,
}: Readonly<{
  session: string;
  disabled?: boolean;
  onImported?: (m: Model) => void;
}>) {
  const { t } = useI18n();
  const tm = t.models;
  const { importModel, isPending } = useImportModel(session);
  const [shown, setShown] = useState<ImportOutcome | null>(null);

  const run = () => {
    setShown(null);
    // Command errors (JOB_BUSY, ENGINE_MISSING, …) go to ErrorAlert via the mutation cache.
    importModel().then(
      (o) => {
        if (!o) return;
        setShown(o);
        if (o.kind === "imported") onImported?.(o.model);
      },
      () => {},
    );
  };

  let dialog = null;
  if (shown?.kind === "imported") {
    const m = shown.model;
    dialog = (
      <Dialog
        width={560}
        title={tm.importedTitle}
        description={tm.importedDesc}
        onClose={() => setShown(null)}
        footer={
          <Button variant="primary" onClick={() => setShown(null)}>
            {tm.ok}
          </Button>
        }
      >
        <dl className={styles.kv}>
          <dt>{tm.file}</dt>
          <dd>
            <span className={styles.fname}>{m.originalName}</span>
          </dd>
        </dl>
        <p className={styles.hint}>
          <Icon name="check-circle" size="sm" />
          {tm.safe}
        </p>
        <dl className={styles.minfo}>
          <dt>{tm.inputSize}</dt>
          <dd className={sets.num}>{m.imgsz}</dd>
          <dt>{tm.classCount(m.classes.length)}</dt>
          <dd>
            {classLine(m.classes)}{" "}
            <span className={sets.muted}>{tm.namesNote}</span>
          </dd>
          {m.ultralytics && (
            <>
              <dt>{tm.madeWith}</dt>
              <dd className={sets.num}>ultralytics {m.ultralytics}</dd>
            </>
          )}
        </dl>
        <p className={styles.hint}>
          <Icon name="info" size="sm" />
          {tm.importedNote}
        </p>
      </Dialog>
    );
  } else if (shown) {
    const branch =
      shown.kind === "rejected"
        ? rejectBranch(shown.stage, shown.reason)
        : failureBranch(shown.failure);
    const names =
      shown.kind === "rejected"
        ? shown.names
        : Array.isArray(shown.failure.names)
          ? shown.failure.names.map(String)
          : [];
    const reason = branch
      ? tm.reasons[branch]
      : shown.kind === "failed"
        ? t.scores.failed[jobFailKey(shown.failure.code)]
        : tm.reasons.unknown;
    dialog = (
      <Dialog
        width={560}
        title={tm.rejectedTitle}
        onClose={() => setShown(null)}
        footer={
          <>
            <Button onClick={() => setShown(null)}>{tm.close}</Button>
            <Button
              variant="primary"
              icon="folder-open"
              disabled={isPending}
              onClick={run}
            >
              {tm.pickAnother}
            </Button>
          </>
        }
      >
        <div className={styles.err} role="alert">
          <Icon name="alert-circle" size="sm" />
          <div>
            <b>{tm.cannotOpen}</b>
            <span>
              {reason} {tm.leftAsIs}
            </span>
            {names.length > 0 && !(branch && pickBranch(branch)) && (
              <span className={sets.muted}>
                {tm.foundNames(names.join(", "))}
              </span>
            )}
          </div>
        </div>
        {branch && !pickBranch(branch) && (
          <div className={styles.todo}>
            <span className={styles.todoLabel}>{tm.canDo}</span>
            <ul>
              {tm.todo.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </div>
        )}
      </Dialog>
    );
  }

  return (
    <>
      <Button icon="upload" disabled={disabled || isPending} onClick={run}>
        {isPending ? tm.checking : tm.importButton}
      </Button>
      {dialog}
    </>
  );
}
