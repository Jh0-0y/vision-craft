import { useEffect, useRef, useState } from "react";

import type { Dataset } from "@/domain/dataset/apis/dataset.dto";
import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import styles from "@/domain/labeling/components/Classes.module.css";
import { COLOR_SLOTS, swatch } from "@/domain/labeling/components/ClassPanel";
import {
  useCreateClass,
  useDeleteClass,
  useMergeClass,
  useRenameClass,
  useSetClassColor,
} from "@/domain/labeling/queries/labeling";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { DeleteConseq } from "@/shared/components/ui/DialogParts";
import { EmptyState, Note, Skeleton } from "@/shared/components/ui/Feedback";
import { TextInput } from "@/shared/components/ui/Field";
import Icon from "@/shared/components/ui/Icon";
import PageHead, { PageHeadGrow } from "@/shared/components/ui/PageHead";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

import { Menu } from "@tauri-apps/api/menu";

type Ask =
  | { kind: "delete"; cls: LabelClass }
  | { kind: "merge"; cls: LabelClass; into: LabelClass };

/** Same name as another class, ignoring case and outer spaces (UI-25 rename). */
const nameTaken = (classes: LabelClass[], name: string, self?: string) => {
  const n = name.trim().toLowerCase();
  return classes.some((c) => c.id !== self && c.name.toLowerCase() === n);
};

/** UI-25·26: the project's classes — rename, recolor, merge, delete, add. Locked while a
 * training runs. */
export default function ClassesPage({
  session,
  dataset,
  classes,
  loading,
  training,
  readingLabeled,
  onImportLabeled,
  onShowTraining,
}: Readonly<{
  session: string;
  dataset: Dataset;
  classes: LabelClass[];
  loading: boolean;
  training: boolean;
  readingLabeled: boolean;
  onImportLabeled: () => void;
  onShowTraining: () => void;
}>) {
  // hooks
  const { t } = useI18n();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [colorOf, setColorOf] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);

  // queries
  const { create, isLoading: isCreating } = useCreateClass(session);
  const { rename } = useRenameClass(session);
  const { setColor } = useSetClassColor(session);
  const { remove } = useDeleteClass(session);
  const { merge } = useMergeClass(session);

  const c = t.classes;
  const locked = training;
  const taken = nameTaken(classes, draft, renaming ?? undefined);

  const startRename = (cls: LabelClass) => {
    setAdding(false);
    setRenaming(cls.id);
    setDraft(cls.name);
  };
  const endRename = (apply: boolean) => {
    const cls = classes.find((x) => x.id === renaming);
    const v = draft.trim();
    if (apply && cls && v && v !== cls.name && !taken) {
      rename({ classId: cls.id, name: v });
    }
    setRenaming(null);
  };
  const startAdd = () => {
    setRenaming(null);
    setAdding(true);
    setDraft("");
  };
  const add = () => {
    if (!draft.trim() || taken || isCreating) return;
    create(
      { datasetId: dataset.id, name: draft.trim() },
      { onSuccess: () => setAdding(false) },
    );
  };
  const mergeMenu = async (cls: LabelClass) => {
    const menu = await Menu.new({
      items: [
        { id: "head", text: c.mergeHead(cls.name), enabled: false },
        { item: "Separator" as const },
        ...classes
          .filter((x) => x.id !== cls.id)
          .map((x) => ({
            id: x.id,
            text: x.name,
            action: () => setAsk({ kind: "merge", cls, into: x }),
          })),
      ],
    });
    await menu.popup();
  };
  const confirm = () => {
    if (!ask) return;
    if (ask.kind === "delete") remove(ask.cls.id);
    else merge({ from: ask.cls.id, into: ask.into.id });
    setAsk(null);
  };

  const nameField = (onEnter: () => void, onEsc: () => void) => (
    <span className={styles.nameEdit}>
      <TextInput
        autoFocus
        className={styles.input}
        aria-label={c.nameLabel}
        aria-invalid={taken || undefined}
        value={draft}
        maxLength={100}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onEnter();
          } else if (e.key === "Escape") {
            e.preventDefault();
            onEsc();
          }
        }}
        onBlur={() => renaming && endRename(true)}
      />
      {taken && (
        <span className={styles.err}>
          <Icon name="alert-circle" size="sm" />
          {c.nameTaken}
        </span>
      )}
    </span>
  );

  return (
    <div className={styles.page}>
      <PageHead>
        <h2>{c.title}</h2>
        <PageHeadGrow />
        <Button
          variant="primary"
          icon="plus"
          disabled={locked || adding}
          onClick={startAdd}
        >
          {c.newClass}
        </Button>
      </PageHead>
      <div className={styles.body}>
        {training && (
          <Note
            tone="warning"
            actions={<Button onClick={onShowTraining}>{c.showTraining}</Button>}
          >
            {c.training}
          </Note>
        )}
        {loading ? (
          <div className={styles.table} aria-hidden="true">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className={styles.row}>
                <Skeleton width={120} />
                <Skeleton width={48} />
                <Skeleton width={48} />
                <Skeleton width={160} />
              </div>
            ))}
          </div>
        ) : classes.length === 0 && !adding ? (
          <EmptyState
            icon="tag"
            title={c.emptyTitle}
            text={c.emptyText}
            actions={
              <>
                <Button
                  variant="primary"
                  icon="plus"
                  disabled={locked}
                  onClick={startAdd}
                >
                  {c.newClass}
                </Button>
                <Button
                  icon="database-plus"
                  busy={readingLabeled}
                  onClick={onImportLabeled}
                >
                  {c.importLabeled}
                </Button>
              </>
            }
          />
        ) : (
          <>
            <div
              className={styles.table}
              role="table"
              aria-label={c.table(classes.length)}
            >
              <div className={`${styles.row} ${styles.th}`} role="row">
                <span role="columnheader">{c.colClass}</span>
                <span role="columnheader" className={styles.num}>
                  {c.colBoxes}
                </span>
                <span role="columnheader" className={styles.num}>
                  {c.colImages}
                </span>
                <span />
              </div>
              {classes.map((cls) => (
                <div key={cls.id} className={styles.row} role="row">
                  <span className={styles.cls} role="cell">
                    {renaming === cls.id ? (
                      <>
                        <span className={styles.sw} style={swatch(cls.color)} />
                        {nameField(
                          () => endRename(true),
                          () => endRename(false),
                        )}
                      </>
                    ) : (
                      <>
                        <ColorButton
                          cls={cls}
                          open={colorOf === cls.id}
                          disabled={locked}
                          onOpen={(o) => setColorOf(o ? cls.id : null)}
                          onPick={(n) => {
                            setColorOf(null);
                            if (n !== cls.color % COLOR_SLOTS) {
                              setColor({ classId: cls.id, color: n });
                            }
                          }}
                        />
                        <span className={styles.name}>{cls.name}</span>
                      </>
                    )}
                  </span>
                  <span className={styles.num} role="cell">
                    {cls.boxCount.toLocaleString()}
                  </span>
                  <span className={styles.num} role="cell">
                    {cls.imageCount.toLocaleString()}
                  </span>
                  <span className={styles.actions} role="cell">
                    <Button
                      variant="plain"
                      icon="edit"
                      disabled={locked}
                      onClick={() => startRename(cls)}
                    >
                      {c.rename}
                    </Button>
                    <Button
                      variant="plain"
                      icon="merge"
                      aria-haspopup="menu"
                      disabled={locked || classes.length < 2}
                      onClick={() => void mergeMenu(cls)}
                    >
                      {c.merge}
                    </Button>
                    <Button
                      variant="plain"
                      icon="trash"
                      disabled={locked}
                      onClick={() => setAsk({ kind: "delete", cls })}
                    >
                      {c.delete}
                    </Button>
                  </span>
                </div>
              ))}
              {adding && (
                <div className={styles.row} role="row">
                  <span className={styles.cls} role="cell">
                    <span
                      className={styles.sw}
                      style={swatch(classes.length)}
                    />
                    {nameField(add, () => setAdding(false))}
                  </span>
                  <span className={`${styles.num} ${styles.muted}`}>0</span>
                  <span className={`${styles.num} ${styles.muted}`}>0</span>
                  <span className={styles.actions}>
                    <Button variant="plain" onClick={() => setAdding(false)}>
                      {c.cancel}
                    </Button>
                    <Button
                      variant="primary"
                      busy={isCreating}
                      disabled={!draft.trim() || taken}
                      onClick={add}
                    >
                      {c.add}
                    </Button>
                  </span>
                </div>
              )}
            </div>
            <p className={styles.hint}>{c.hint}</p>
          </>
        )}
      </div>
      {ask && (
        <Dialog
          size="alert"
          warn={ask.kind === "delete" ? "danger" : undefined}
          title={
            ask.kind === "delete"
              ? c.deleteTitle(ask.cls.name)
              : c.mergeTitle(ask.cls.name, ask.into.name)
          }
          description={
            ask.kind === "merge" && c.mergeText(ask.cls.boxCount, ask.into.name)
          }
          onClose={() => setAsk(null)}
          footer={
            <>
              <Button onClick={() => setAsk(null)}>{c.cancel}</Button>
              <Button
                variant={ask.kind === "delete" ? "destructive" : "primary"}
                onClick={confirm}
              >
                {ask.kind === "delete"
                  ? c.deleteButton(ask.cls.boxCount)
                  : c.mergeButton}
              </Button>
            </>
          }
        >
          {ask.kind === "delete" && (
            <DeleteConseq
              gone={[c.deleteGone(ask.cls.boxCount)]}
              keep={[c.deleteKeep]}
              note={t.dialog.cantUndo}
            />
          )}
        </Dialog>
      )}
    </div>
  );
}

/** Swatch button and its popover of the eight palette colors; a pick applies and closes. */
function ColorButton({
  cls,
  open,
  disabled,
  onOpen,
  onPick,
}: Readonly<{
  cls: LabelClass;
  open: boolean;
  disabled: boolean;
  onOpen: (open: boolean) => void;
  onPick: (slot: number) => void;
}>) {
  const { t } = useI18n();
  const ref = useRef<HTMLSpanElement>(null);
  const c = t.classes;

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onOpen(false);
      }
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open, onOpen]);

  return (
    <span ref={ref} className={styles.colorWrap}>
      <button
        type="button"
        className={styles.swb}
        title={c.changeColor(cls.name)}
        aria-label={c.changeColor(cls.name)}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => onOpen(!open)}
      >
        <span className={styles.sw} style={swatch(cls.color)} />
      </button>
      {open && (
        <div className={styles.pop} role="dialog" aria-label={c.color}>
          <div className={styles.popTitle}>{c.color}</div>
          <div className={styles.dots}>
            {Array.from({ length: COLOR_SLOTS }, (_, n) => {
              const on = cls.color % COLOR_SLOTS === n;
              return (
                <button
                  key={n}
                  type="button"
                  className={styles.dot}
                  style={swatch(n)}
                  aria-label={t.labeling.colorSlot(n + 1)}
                  aria-pressed={on}
                  autoFocus={on}
                  onClick={() => onPick(n)}
                >
                  {on && <Icon name="check" size="sm" />}
                </button>
              );
            })}
          </div>
          <p className={styles.popNote}>{c.colorNote}</p>
        </div>
      )}
    </span>
  );
}
