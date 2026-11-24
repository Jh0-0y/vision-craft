import { useState } from "react";

import type { Dataset, YoloPreview } from "@/domain/dataset/apis/dataset.dto";
import styles from "@/domain/dataset/components/Datasets.module.css";
import YoloImport from "@/domain/dataset/components/YoloImport";
import {
  useCreateDataset,
  usePickYoloFolder,
  useRenameDataset,
} from "@/domain/dataset/queries/dataset";
import Icon from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

import { Menu } from "@tauri-apps/api/menu";

export default function DatasetList({
  rail,
  session,
  datasets,
  selectedId,
  onSelect,
  adding,
  onAdding,
}: Readonly<{
  /** Sidebar folded to icons: names come back as tooltips. */
  rail: boolean;
  session: string;
  datasets: Dataset[];
  selectedId: string | undefined;
  onSelect: (id: string) => void;
  /** The new-dataset name field is open (also opened from the menu). */
  adding: boolean;
  onAdding: (adding: boolean) => void;
}>) {
  // hooks
  const { t } = useI18n();
  // id of the dataset being renamed
  const [editing, setEditing] = useState<string | null>(null);
  // A YOLO folder picked for a new dataset; `n` remounts the sheet for another folder.
  const [yolo, setYolo] = useState<{ n: number; preview: YoloPreview } | null>(
    null,
  );

  // queries
  const { create, isLoading: isCreating } = useCreateDataset(session);
  const { rename, isLoading: isRenaming } = useRenameDataset(session);
  const { pickYoloFolder, isReading } = usePickYoloFolder();

  const pickYolo = () =>
    pickYoloFolder(null, {
      onSuccess: (p) =>
        p && setYolo((y) => ({ n: (y?.n ?? 0) + 1, preview: p })),
    });

  const close = () => setEditing(null);
  const showMenu = async (id: string) => {
    const menu = await Menu.new({
      items: [
        { id: "rename", text: t.datasets.rename, action: () => setEditing(id) },
      ],
    });
    await menu.popup();
  };

  return (
    <>
      <div className={styles.group}>{t.datasets.title}</div>
      <nav className={styles.nav}>
        {datasets.map((d) =>
          editing === d.id ? (
            <NameForm
              key={d.id}
              initial={d.name}
              busy={isRenaming}
              onCancel={close}
              onSubmit={(name) =>
                rename({ id: d.id, name }, { onSuccess: close })
              }
            />
          ) : (
            <button
              key={d.id}
              type="button"
              className={styles.item}
              aria-current={d.id === selectedId ? "page" : undefined}
              title={rail ? d.name : undefined}
              onClick={() => onSelect(d.id)}
              onDoubleClick={() => setEditing(d.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                void showMenu(d.id);
              }}
            >
              <Icon name="database" size="sm" />
              <span className={styles.label}>{d.name}</span>
              <span className={styles.count}>
                {d.imageCount.toLocaleString()}
              </span>
            </button>
          ),
        )}
        {adding ? (
          <NameForm
            initial=""
            busy={isCreating}
            onCancel={() => onAdding(false)}
            onSubmit={(name) =>
              create(name, {
                onSuccess: (d) => {
                  onAdding(false);
                  onSelect(d.id);
                },
              })
            }
          />
        ) : (
          <button
            type="button"
            className={`${styles.item} ${styles.add}`}
            title={rail ? t.datasets.newDataset : undefined}
            onClick={() => onAdding(true)}
          >
            <Icon name="plus" size="sm" />
            <span className={styles.label}>{t.datasets.newDataset}</span>
          </button>
        )}
        <button
          type="button"
          className={`${styles.item} ${styles.add}`}
          title={rail ? t.datasets.yolo.fromFolder : undefined}
          disabled={isReading}
          onClick={pickYolo}
        >
          <Icon name="folder-plus" size="sm" />
          <span className={styles.label}>{t.datasets.yolo.fromFolder}</span>
        </button>
      </nav>
      {yolo && (
        <YoloImport
          key={yolo.n}
          datasetId={null}
          session={session}
          classes={[]}
          preview={yolo.preview}
          onPickAnother={pickYolo}
          onCreated={onSelect}
          onClose={() => setYolo(null)}
        />
      )}
    </>
  );
}

/** Inline name field in the sidebar row: ↩ saves, Esc or leaving the field cancels. */
function NameForm({
  initial,
  busy,
  onSubmit,
  onCancel,
}: Readonly<{
  initial: string;
  busy: boolean;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}>) {
  const { t } = useI18n();
  const [name, setName] = useState(initial);

  return (
    <form
      className={styles.item}
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() && !busy) {
          onSubmit(name);
        }
      }}
    >
      <Icon name="database" size="sm" />
      <input
        className={styles.nameInput}
        aria-label={t.datasets.name}
        placeholder={t.datasets.name}
        value={name}
        maxLength={100}
        autoFocus
        onChange={(e) => setName(e.target.value)}
        onBlur={onCancel}
        onKeyDown={(e) => e.key === "Escape" && onCancel()}
      />
    </form>
  );
}
