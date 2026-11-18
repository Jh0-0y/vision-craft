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
import { usePickWorkspace } from "@/domain/workspace/queries/workspace";
import ErrorAlert from "@/shared/components/error/ErrorAlert";
import { IconButton } from "@/shared/components/ui/Button";
import { EmptyState } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import useMenuEvent, { MENU } from "@/shared/hooks/useMenuEvent";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

import { Menu } from "@tauri-apps/api/menu";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

/** Main window (S03): dataset list on the side, the selected dataset in the middle. */
export default function DatasetsScreen({
  session,
}: Readonly<{ session: string }>) {
  // hooks
  const { t } = useI18n();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sidebar, setSidebar] = useState(true);
  const [adding, setAdding] = useState(false);

  // queries
  const { datasets } = useDatasets(session);
  const { pick } = usePickWorkspace();
  const selected = datasets.find((d) => d.id === selectedId) ?? datasets[0];
  const dropping = useDropImport(selected?.id);

  useMenuEvent(MENU.toggleSidebar, () => setSidebar((v) => !v));
  useMenuEvent(MENU.command, (c) => {
    if (c === "new_dataset") {
      setSidebar(true);
      setAdding(true);
    } else if (c === "change_workspace") {
      pick();
    }
  });
  // ⌃⌘S shows or hides the sidebar (Finder, Mail).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey && e.ctrlKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        setSidebar((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const workspaceMenu = async () => {
    const menu = await Menu.new({
      items: [
        {
          id: "change",
          text: t.datasets.changeWorkspace,
          action: () => pick(),
        },
      ],
    });
    await menu.popup();
  };

  return (
    <div className={styles.window}>
      {sidebar && (
        <aside className={styles.side} aria-label={t.datasets.title}>
          <div className={styles.sideTop} data-tauri-drag-region />
          <button
            type="button"
            className={styles.ws}
            aria-haspopup="menu"
            aria-label={t.datasets.workspaceMenu}
            onClick={() => void workspaceMenu()}
          >
            <Icon name="folder" />
            <span>VisionCraft</span>
            <Icon name="chevron-down" size="sm" />
          </button>
          <DatasetList
            session={session}
            datasets={datasets}
            selectedId={selected?.id}
            onSelect={setSelectedId}
            adding={adding}
            onAdding={setAdding}
          />
        </aside>
      )}
      <main className={styles.main}>
        <header className={styles.toolbar} data-tauri-drag-region>
          <IconButton
            icon="sidebar"
            label={`${sidebar ? t.datasets.hideSidebar : t.datasets.showSidebar} (⌃⌘S)`}
            onClick={() => setSidebar(!sidebar)}
          />
          <div className={styles.title} data-tauri-drag-region>
            <b>{selected?.name ?? "VisionCraft"}</b>
            <span>
              {selected
                ? t.datasets.imageCount(selected.imageCount)
                : t.datasets.datasetCount(datasets.length)}
            </span>
          </div>
        </header>
        <ErrorAlert />
        {selected ? (
          <ImageGrid key={selected.id} session={session} dataset={selected} />
        ) : (
          <div className={styles.fill}>
            <EmptyState
              icon="database-plus"
              title={t.datasets.noDatasetsTitle}
              text={t.datasets.empty}
            />
          </div>
        )}
        {dropping && (
          <div className={styles.drop} role="status">
            <Icon name="upload" size="xl" />
            <h3>
              {selected
                ? t.datasets.dropInto(selected.name)
                : t.datasets.dropNeedsDataset}
            </h3>
            {selected && <p>{t.datasets.dropNote}</p>}
          </div>
        )}
        <ImportBar session={session} datasets={datasets} />
      </main>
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
