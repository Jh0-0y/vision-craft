import { useState } from "react";

import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import { COLOR_SLOTS, swatch } from "@/domain/labeling/components/ClassPanel";
import styles from "@/domain/labeling/components/Labeling.module.css";
import {
  useCreateClass,
  useDeleteClass,
  useMergeClass,
  useRenameClass,
  useSetClassColor,
} from "@/domain/labeling/queries/labeling";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Field, Select } from "@/shared/components/ui/Field";
import Icon from "@/shared/components/ui/Icon";
import Tooltip from "@/shared/components/ui/Tooltip";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

import { Menu } from "@tauri-apps/api/menu";

type Pending =
  | { kind: "delete"; cls: LabelClass }
  | { kind: "merge"; cls: LabelClass; into: string };

/** S07: rename, recolor, add, delete and merge the dataset's classes. Delete and merge ask
 * first (H09, H10). */
export default function ClassManager({
  session,
  datasetId,
  datasetName,
  classes,
  onPick,
  beforeRewrite,
  afterRewrite,
  onClose,
}: Readonly<{
  session: string;
  datasetId: string;
  datasetName: string;
  classes: LabelClass[];
  onPick: (id: string) => void;
  /** Saves pending edits; resolves `false` when that failed. */
  beforeRewrite: () => Promise<boolean>;
  /** Delete and merge add revisions, so the open image reloads. */
  afterRewrite: () => void;
  onClose: () => void;
}>) {
  // hooks
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);

  // queries
  const { create, isLoading: isCreating } = useCreateClass(session);
  const { rename } = useRenameClass(session);
  const { setColor } = useSetClassColor(session);
  const { remove } = useDeleteClass(session);
  const { merge } = useMergeClass(session);

  const l = t.labeling;

  const confirm = async () => {
    if (!pending || !(await beforeRewrite())) {
      return;
    }
    const done = { onSuccess: afterRewrite };
    if (pending.kind === "delete") {
      remove(pending.cls.id, done);
    } else {
      merge({ from: pending.cls.id, into: pending.into }, done);
    }
    setPending(null);
  };

  const colorMenu = async (c: LabelClass) => {
    const menu = await Menu.new({
      items: Array.from({ length: COLOR_SLOTS }, (_, n) => ({
        id: String(n),
        text: l.colorSlot(n + 1),
        checked: c.color % COLOR_SLOTS === n,
        action: () => setColor({ classId: c.id, color: n }),
      })),
    });
    await menu.popup();
  };

  const add = () => {
    if (!name.trim() || isCreating) {
      return;
    }
    create(
      { datasetId, name },
      {
        onSuccess: (c) => {
          setName("");
          onPick(c.id);
        },
      },
    );
  };

  return (
    <Dialog
      title={l.manageTitle}
      description={l.classSummary(datasetName, classes.length)}
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={onClose}>
          {l.done}
        </Button>
      }
    >
      <div
        className={styles.table}
        role="table"
        aria-label={l.classTable(classes.length)}
      >
        <div className={`${styles.tr} ${styles.th}`} role="row">
          <span role="columnheader">{l.colorColumn}</span>
          <span role="columnheader">{l.nameColumn}</span>
          <span role="columnheader">{l.countColumn}</span>
          <span />
        </div>
        {classes.map((c) => (
          <div key={c.id} className={styles.tr} role="row">
            <button
              type="button"
              className={styles.swatchButton}
              aria-label={l.changeColor(c.name)}
              aria-haspopup="menu"
              onClick={() => void colorMenu(c)}
            >
              <span className={styles.swatch} style={swatch(c.color)} />
            </button>
            <input
              // Remount when the saved name changes, so a refused rename shows the old name.
              key={c.name}
              className={styles.nameInput}
              aria-label={l.nameColumn}
              defaultValue={c.name}
              maxLength={100}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== c.name) {
                  rename({ classId: c.id, name: v });
                } else {
                  e.target.value = c.name;
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.currentTarget.blur();
                } else if (e.key === "Escape") {
                  // Esc reverts the field instead of closing the sheet.
                  e.preventDefault();
                  e.currentTarget.value = c.name;
                  e.currentTarget.blur();
                }
              }}
            />
            <span className={styles.count}>{c.boxCount.toLocaleString()}</span>
            <span className={styles.rowActions}>
              {classes.length > 1 && (
                <Button
                  variant="plain"
                  icon="merge"
                  onClick={() =>
                    setPending({
                      kind: "merge",
                      cls: c,
                      into: classes.find((x) => x.id !== c.id)?.id ?? "",
                    })
                  }
                >
                  {l.merge}
                </Button>
              )}
              <Tooltip label={l.deleteClass(c.name)}>
                <Button
                  variant="plain"
                  className={styles.danger}
                  icon="trash"
                  aria-label={l.deleteClass(c.name)}
                  onClick={() => setPending({ kind: "delete", cls: c })}
                />
              </Tooltip>
            </span>
          </div>
        ))}
      </div>
      <form
        className={styles.addRow}
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input
          className={styles.nameInput}
          aria-label={l.newClass}
          placeholder={l.newClass}
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" icon="plus" disabled={isCreating || !name.trim()}>
          {l.addClass}
        </Button>
      </form>
      <p className={styles.classNote}>
        <Icon name="info" size="sm" />
        {l.classNote}
      </p>
      {pending && (
        <Dialog
          kind="alert"
          title={
            pending.kind === "delete"
              ? l.deleteTitle(pending.cls.name)
              : l.mergeTitle(pending.cls.name)
          }
          description={
            pending.kind === "delete"
              ? l.confirmDelete(pending.cls.boxCount, pending.cls.imageCount)
              : l.confirmMerge(
                  pending.cls.name,
                  classes.find((x) => x.id === pending.into)?.name ?? "",
                  pending.cls.imageCount,
                )
          }
          onClose={() => setPending(null)}
          footer={
            <>
              <Button onClick={() => setPending(null)}>{l.cancel}</Button>
              <Button
                variant={pending.kind === "delete" ? "destructive" : "primary"}
                onClick={() => void confirm()}
              >
                {pending.kind === "delete"
                  ? l.deleteWithBoxes(pending.cls.boxCount)
                  : l.mergeButton}
              </Button>
            </>
          }
        >
          {pending.kind === "merge" && (
            <Field label={l.mergeTarget}>
              <Select
                value={pending.into}
                onChange={(e) =>
                  setPending({ ...pending, into: e.target.value })
                }
              >
                {classes
                  .filter((x) => x.id !== pending.cls.id)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
              </Select>
            </Field>
          )}
        </Dialog>
      )}
    </Dialog>
  );
}
