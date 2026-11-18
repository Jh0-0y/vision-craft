import { useState } from "react";

import type { Dataset } from "@/domain/dataset/apis/dataset.dto";
import styles from "@/domain/dataset/components/Datasets.module.css";
import {
  useCreateDataset,
  useRenameDataset,
} from "@/domain/dataset/queries/dataset";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

export default function DatasetList({
  session,
  datasets,
  selectedId,
  onSelect,
}: Readonly<{
  session: string;
  datasets: Dataset[];
  selectedId: string | undefined;
  onSelect: (id: string) => void;
}>) {
  // hooks
  const { t } = useI18n();
  // id of the dataset being renamed, or "new" while creating one
  const [editing, setEditing] = useState<string | null>(null);

  // queries
  const { create, isLoading: isCreating } = useCreateDataset(session);
  const { rename, isLoading: isRenaming } = useRenameDataset(session);

  const close = () => setEditing(null);

  return (
    <>
      <h2>{t.datasets.title}</h2>
      <ul className={styles.list}>
        {datasets.map((d) =>
          editing === d.id ? (
            <li key={d.id}>
              <NameForm
                initial={d.name}
                busy={isRenaming}
                submitLabel={t.datasets.save}
                onCancel={close}
                onSubmit={(name) =>
                  rename({ id: d.id, name }, { onSuccess: close })
                }
              />
            </li>
          ) : (
            <li key={d.id}>
              <button
                type="button"
                aria-current={d.id === selectedId}
                className={d.id === selectedId ? styles.selected : undefined}
                onClick={() => onSelect(d.id)}
                onDoubleClick={() => setEditing(d.id)}
              >
                {d.name} ({t.datasets.imageCount(d.imageCount)})
              </button>
            </li>
          ),
        )}
      </ul>
      {editing === "new" ? (
        <NameForm
          initial=""
          busy={isCreating}
          submitLabel={t.datasets.create}
          onCancel={close}
          onSubmit={(name) =>
            create(name, {
              onSuccess: (d) => {
                close();
                onSelect(d.id);
              },
            })
          }
        />
      ) : (
        <button type="button" onClick={() => setEditing("new")}>
          {t.datasets.newDataset}
        </button>
      )}
      {selectedId && editing !== selectedId && (
        <button type="button" onClick={() => setEditing(selectedId)}>
          {t.datasets.rename}
        </button>
      )}
    </>
  );
}

function NameForm({
  initial,
  busy,
  submitLabel,
  onSubmit,
  onCancel,
}: Readonly<{
  initial: string;
  busy: boolean;
  submitLabel: string;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}>) {
  const { t } = useI18n();
  const [name, setName] = useState(initial);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(name);
      }}
    >
      <input
        aria-label={t.datasets.name}
        placeholder={t.datasets.name}
        value={name}
        maxLength={100}
        autoFocus
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onCancel()}
      />
      <button type="submit" disabled={busy || !name.trim()}>
        {submitLabel}
      </button>
      <button type="button" onClick={onCancel}>
        {t.datasets.cancel}
      </button>
    </form>
  );
}
