import { useEffect, useState } from "react";

import DatasetList from "@/domain/dataset/components/DatasetList";
import styles from "@/domain/dataset/components/Datasets.module.css";
import ImageGrid from "@/domain/dataset/components/ImageGrid";
import ImportBar from "@/domain/dataset/components/ImportBar";
import { DROPPED_EVENT } from "@/domain/dataset/apis/dataset.dto";
import {
  useDatasets,
  useImportDropped,
} from "@/domain/dataset/queries/dataset";
import ErrorAlert from "@/shared/components/error/ErrorAlert";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

/** Main window: dataset list on the side, the selected dataset's images in the middle. */
export default function DatasetsScreen({
  session,
}: Readonly<{ session: string }>) {
  // hooks
  const { t } = useI18n();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // queries
  const { datasets } = useDatasets(session);
  const selected = datasets.find((d) => d.id === selectedId) ?? datasets[0];
  const dropping = useDropImport(selected?.id);

  return (
    <div className={styles.screen}>
      <aside className={styles.sidebar}>
        <DatasetList
          session={session}
          datasets={datasets}
          selectedId={selected?.id}
          onSelect={setSelectedId}
        />
      </aside>
      <main className={`${styles.main} ${dropping ? styles.dropping : ""}`}>
        <ErrorAlert />
        {dropping && (
          <p role="status">
            {selected ? t.datasets.dropHere : t.datasets.dropNeedsDataset}
          </p>
        )}
        {selected ? (
          <ImageGrid key={selected.id} session={session} dataset={selected} />
        ) : (
          <p>{t.datasets.empty}</p>
        )}
      </main>
      <ImportBar session={session} />
    </div>
  );
}

/** Highlights while files are dragged over the window; imports them into `datasetId` on drop.
 * The page never sees the paths: Rust keeps them and only says how many arrived. */
function useDropImport(datasetId: string | undefined) {
  const [dropping, setDropping] = useState(false);
  const { importDropped } = useImportDropped();

  useEffect(() => {
    const unlisten = getCurrentWebview().onDragDropEvent((e) => {
      setDropping(e.payload.type === "enter" || e.payload.type === "over");
    });

    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    const unlisten = getCurrentWebviewWindow().listen<number>(
      DROPPED_EVENT,
      () => {
        if (datasetId) {
          importDropped(datasetId);
        }
      },
    );

    return () => {
      void unlisten.then((fn) => fn());
    };
  }, [datasetId, importDropped]);

  return dropping;
}
