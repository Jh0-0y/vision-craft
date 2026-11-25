import { useState } from "react";

import sets from "@/domain/training/components/TrainingSets.module.css";
import styles from "@/domain/model_import/components/ImportModel.module.css";
import type { ImportOutcome } from "@/domain/model_import/apis/model_import.dto";
import { useImportModel } from "@/domain/model_import/queries/model_import";
import { useComponents } from "@/domain/components/queries/components";
import type { Model } from "@/domain/training/apis/run.dto";
import {
  useModelEdits,
  useModelName,
  useModels,
} from "@/domain/training/queries/run";
import type { AppError } from "@/shared/api/common.dto";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Field, TextInput } from "@/shared/components/ui/Field";
import Icon from "@/shared/components/ui/Icon";
import Term from "@/shared/components/ui/Term";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { useStore } from "@/shared/store/rootStore";
import { formatBytes } from "@/utils/bytes";
import { errorMessage } from "@/utils/errorMessage";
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
  primary,
  onImported,
}: Readonly<{
  session: string;
  disabled?: boolean;
  /** UI-53 header: the page's main button. */
  primary?: boolean;
  onImported?: (m: Model) => void;
}>) {
  const { t } = useI18n();
  const tm = t.models;
  const mp = t.modelsPage;
  const toast = useStore((s) => s.toast);
  const { importModel, isPending } = useImportModel(session);
  const { rename, remove } = useModelEdits(session);
  const models = useModels(session);
  const nameOf = useModelName(session);
  const { components } = useComponents();
  const [shown, setShown] = useState<ImportOutcome | null>(null);
  const [name, setName] = useState<string | null>(null);
  const showError = (e: AppError) =>
    toast({ tone: "err", title: errorMessage(e, t.errors) });
  /** Names in use: every other model's and the official weights' (UI-55). */
  const taken = (n: string, id: string) =>
    models.some((x) => x.id !== id && nameOf(x) === n) ||
    components.some((c) => c.kind === "weight" && c.name === n);
  /** The file's name, or "<name>-imported-N" when that is taken. */
  const freeName = (m: Model) => {
    const stem = (m.originalName ?? "model").replace(/\.pt$/i, "");
    if (!taken(stem, m.id)) return stem;
    for (let i = 2; ; i++)
      if (!taken(`${stem}-imported-${i}`, m.id)) return `${stem}-imported-${i}`;
  };

  const run = () => {
    setShown(null);
    // Command errors (JOB_BUSY, ENGINE_MISSING, …) go to ErrorAlert via the mutation cache.
    importModel().then(
      (o) => {
        if (!o) return;
        setShown(o);
      },
      () => {},
    );
  };

  let dialog = null;
  if (shown?.kind === "imported") {
    const m = shown.model;
    const close = () => {
      setShown(null);
      setName(null);
    };
    // UI-55: the file is in and checked; Cancel takes it out again.
    const cancel = () => {
      close();
      remove(m.id).catch(showError);
    };
    const value = name ?? freeName(m);
    const clash = taken(value.trim(), m.id);
    const off = !value.trim() || clash;
    const importIt = () => {
      if (off) return;
      close();
      rename({ id: m.id, name: value.trim() }).then(
        () => onImported?.(m),
        showError,
      );
    };
    dialog = (
      <Dialog
        width={520}
        title={mp.importTitle}
        onClose={cancel}
        footer={
          <>
            <span className={`${sets.muted} ${styles.footNote}`}>
              {mp.importNote}
            </span>
            <Button onClick={cancel}>{mp.cancel}</Button>
            <Button variant="primary" disabled={off} onClick={importIt}>
              {mp.importBtn}
            </Button>
          </>
        }
      >
        <dl className={styles.kv}>
          <dt>{tm.file}</dt>
          <dd>
            <Icon name="file" size="sm" />{" "}
            <span className={styles.fname}>{m.originalName}</span>
            {m.bytes !== null && (
              <span className={sets.muted}> · {formatBytes(m.bytes)}</span>
            )}
          </dd>
          <dt>{mp.task}</dt>
          <dd>
            <span className={styles.ok}>
              Detect <Icon name="check-circle" size="sm" />
            </span>
          </dd>
          <dt>{tm.classes}</dt>
          <dd className={styles.mono}>{m.classes.join(", ")}</dd>
          <dt>
            <Term id="imageSize" />
          </dt>
          <dd className={sets.num}>{m.imgsz}px</dd>
        </dl>
        <Field label={tm.model} error={clash ? mp.taken : undefined}>
          <TextInput
            aria-label={mp.nameLabel}
            aria-invalid={clash || undefined}
            value={value}
            // The attribute, not React's autoFocus: showModal() focuses it (else the first Term).
            ref={(el) => el?.setAttribute("autofocus", "")}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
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
      <Button
        variant={primary ? "primary" : undefined}
        icon="upload"
        disabled={disabled || isPending}
        onClick={run}
      >
        {isPending ? tm.checking : tm.importButton}
      </Button>
      {dialog}
    </>
  );
}
