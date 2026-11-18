import { useState } from "react";

import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import styles from "@/domain/labeling/components/Labeling.module.css";
import {
  useCreateClass,
  useDeleteClass,
  useMergeClass,
  useRenameClass,
  useSetClassColor,
} from "@/domain/labeling/queries/labeling";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** Palette slots in the design tokens (class colors 1–8). */
const COLOR_SLOTS = 8;

type Pending =
  | { kind: "delete"; cls: LabelClass }
  | { kind: "merge"; cls: LabelClass; into: LabelClass };

/** Classes of the dataset (S07 actions, no styling yet): pick the class to draw with (1–9),
 * add, rename, recolor, delete and merge. Delete and merge ask first. */
export default function ClassPanel({
  session,
  datasetId,
  classes,
  current,
  onPick,
  beforeRewrite,
  afterRewrite,
}: Readonly<{
  session: string;
  datasetId: string;
  classes: LabelClass[];
  current: string | undefined;
  onPick: (id: string) => void;
  /** Saves pending edits; resolves `false` when that failed. */
  beforeRewrite: () => Promise<boolean>;
  /** Delete and merge add revisions, so the open image reloads. */
  afterRewrite: () => void;
}>) {
  // hooks
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);

  // queries
  const { create, isLoading: isCreating } = useCreateClass(session);
  const { rename } = useRenameClass(session);
  const { setColor } = useSetClassColor(session);
  const { remove } = useDeleteClass(session);
  const { merge } = useMergeClass(session);

  const confirm = async () => {
    if (!pending || !(await beforeRewrite())) {
      return;
    }
    const done = { onSuccess: afterRewrite };
    if (pending.kind === "delete") {
      remove(pending.cls.id, done);
    } else {
      merge({ from: pending.cls.id, into: pending.into.id }, done);
    }
    setPending(null);
  };

  return (
    <section className={styles.panelSection}>
      <h2>{t.labeling.classes}</h2>
      {classes.length === 0 && <p>{t.labeling.needClass}</p>}
      <ul className={styles.classList}>
        {classes.map((c, i) => (
          <li key={c.id}>
            <label>
              <input
                type="radio"
                name="class"
                checked={c.id === current}
                onChange={() => onPick(c.id)}
              />
              {i < 9 && <kbd>{i + 1}</kbd>}{" "}
              {editing === c.id ? (
                <input
                  aria-label={t.labeling.rename}
                  value={draft}
                  autoFocus
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      rename({ classId: c.id, name: draft });
                      setEditing(null);
                    } else if (e.key === "Escape") {
                      setEditing(null);
                    }
                  }}
                  onBlur={() => setEditing(null)}
                />
              ) : (
                <span>{c.name}</span>
              )}{" "}
              <span>{t.labeling.imageCount(c.imageCount)}</span>
            </label>
            <div className={styles.classActions}>
              <button
                type="button"
                onClick={() => {
                  setEditing(c.id);
                  setDraft(c.name);
                }}
              >
                {t.labeling.rename}
              </button>
              <select
                aria-label={t.labeling.color}
                value={c.color % COLOR_SLOTS}
                onChange={(e) =>
                  setColor({ classId: c.id, color: Number(e.target.value) })
                }
              >
                {Array.from({ length: COLOR_SLOTS }, (_, n) => (
                  <option key={n} value={n}>
                    {t.labeling.colorSlot(n + 1)}
                  </option>
                ))}
              </select>
              {classes.length > 1 && (
                <select
                  aria-label={t.labeling.mergeInto}
                  value=""
                  onChange={(e) => {
                    const into = classes.find((x) => x.id === e.target.value);
                    if (into) {
                      setPending({ kind: "merge", cls: c, into });
                    }
                  }}
                >
                  <option value="">{t.labeling.mergeInto}</option>
                  {classes
                    .filter((x) => x.id !== c.id)
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                </select>
              )}
              <button
                type="button"
                onClick={() => setPending({ kind: "delete", cls: c })}
              >
                {t.labeling.delete}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {pending && (
        <div role="alertdialog" aria-label={t.labeling.confirm}>
          <p>
            {pending.kind === "delete"
              ? t.labeling.confirmDelete(
                  pending.cls.name,
                  pending.cls.imageCount,
                )
              : t.labeling.confirmMerge(
                  pending.cls.name,
                  pending.into.name,
                  pending.cls.imageCount,
                )}
          </p>
          <button type="button" onClick={() => void confirm()}>
            {t.labeling.confirm}
          </button>
          <button type="button" onClick={() => setPending(null)}>
            {t.labeling.cancel}
          </button>
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          create(
            { datasetId, name },
            {
              onSuccess: (c) => {
                setName("");
                onPick(c.id);
              },
            },
          );
        }}
      >
        <input
          aria-label={t.labeling.newClass}
          placeholder={t.labeling.newClass}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" disabled={isCreating || !name.trim()}>
          {t.labeling.addClass}
        </button>
      </form>
    </section>
  );
}
