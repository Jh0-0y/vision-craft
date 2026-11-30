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
import {
  Band,
  Group,
  Inset,
  Kv,
  Row,
  focusFirstInvalid,
} from "@/shared/components/ui/DialogParts";
import { TextInput } from "@/shared/components/ui/Field";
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
  variant,
  onImported,
}: Readonly<{
  session: string;
  disabled?: boolean;
  variant?: "primary" | "plain";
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
    const empty = !value.trim();
    const clash = !empty && taken(value.trim(), m.id);
    const off = empty || clash;
    const importIt = (dialog: HTMLElement | null) => {
      // D9: a wrong name keeps Import on; it lands on the field.
      if (focusFirstInvalid(dialog) || off) return;
      close();
      rename({ id: m.id, name: value.trim() }).then(
        () => onImported?.(m),
        showError,
      );
    };
    dialog = (
      <Dialog
        size="sm"
        title={mp.importTitle}
        description={mp.importLead}
        onClose={cancel}
        status={
          off
            ? { text: t.dialog.toFix(1), tone: "danger" }
            : { text: mp.importNote }
        }
        footer={
          <>
            <Button onClick={cancel}>{mp.cancel}</Button>
            <Button
              variant="primary"
              onClick={(e) => importIt(e.currentTarget.closest("dialog"))}
            >
              {mp.importBtn}
            </Button>
          </>
        }
      >
        <Group title={tm.file}>
          <Inset>
            <Kv
              rows={[
                [
                  tm.file,
                  <span key="f">
                    <span className={styles.fname}>{m.originalName}</span>
                    {m.bytes !== null && (
                      <span className={sets.muted}>
                        {" "}
                        · {formatBytes(m.bytes)}
                      </span>
                    )}
                  </span>,
                ],
                [
                  mp.task,
                  <span key="t" className={styles.ok}>
                    {mp.detect} <Icon name="check-circle" size="sm" />
                  </span>,
                ],
                [tm.classes, m.classes.join(", ")],
                [
                  <Term key="i" id="imageSize" />,
                  <span key="s" className={sets.num}>
                    {m.imgsz}px
                  </span>,
                ],
              ]}
            />
          </Inset>
        </Group>
        <Group title={mp.nameGroup}>
          <Row
            label={tm.model}
            error={(empty && mp.nameEmpty) || (clash && mp.importTaken)}
          >
            <TextInput
              aria-label={mp.nameLabel}
              aria-invalid={off || undefined}
              value={value}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setName(e.target.value)}
            />
          </Row>
        </Group>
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
    const found = names.length > 0 && !(branch && pickBranch(branch));
    dialog = (
      <Dialog
        size="sm"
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
        <Band tone="danger" title={tm.cannotOpen}>
          {reason} {tm.leftAsIs}
        </Band>
        {found && (
          <Group title={tm.foundTitle}>
            <Inset>{names.join(" · ")}</Inset>
          </Group>
        )}
        {branch && !pickBranch(branch) && (
          <Group title={tm.canDo}>
            <Inset>
              <ol className={styles.todoList}>
                {tm.todo.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ol>
            </Inset>
          </Group>
        )}
      </Dialog>
    );
  }

  return (
    <>
      <Button
        variant={variant}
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
