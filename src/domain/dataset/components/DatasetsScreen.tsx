import { useCallback, useEffect, useState } from "react";

import { useIsMutating } from "@tanstack/react-query";

import DatasetList from "@/domain/dataset/components/DatasetList";
import styles from "@/domain/dataset/components/Datasets.module.css";
import { useAutolabel } from "@/domain/autolabel/queries/autolabel";
import ImageGrid from "@/domain/dataset/components/ImageGrid";
import InferencePage from "@/domain/inference/components/InferencePage";
import TrainingPage from "@/domain/training/components/TrainingPage";
import TrainingSetsPage from "@/domain/training/components/TrainingSetsPage";
import {
  PREDICT_KEY,
  useInference,
} from "@/domain/inference/queries/inference";
import { IMPORT_KEY } from "@/domain/model_import/queries/model_import";
import { useRunLive, useRuns } from "@/domain/training/queries/run";
import { useTrainingSets } from "@/domain/training/queries/training";
import { useValidation } from "@/domain/validation/queries/validation";
import { busyJob, progressOf } from "@/utils/trainingRun";
import ImportBar from "@/domain/dataset/components/ImportBar";
import VideoImport from "@/domain/video/components/VideoImport";
import { useVideoImport } from "@/domain/video/queries/video";
import { DROPPED_EVENT } from "@/domain/dataset/apis/dataset.dto";
import {
  useDatasets,
  useImportDropped,
} from "@/domain/dataset/queries/dataset";
import { useDownloads } from "@/domain/components/queries/components";
import { copyEngineStatus } from "@/domain/engine/apis/engine";
import InstallScreen, {
  EngineMissingDialog,
  SwitchBanner,
  UpdateBanner,
} from "@/domain/engine/components/InstallScreen";
import {
  useEngineInstall,
  useEngineStatus,
} from "@/domain/engine/queries/engine";
import { usePickWorkspace } from "@/domain/workspace/queries/workspace";
import ErrorAlert from "@/shared/components/error/ErrorAlert";
import { IconButton } from "@/shared/components/ui/Button";
import { EmptyState, Toast } from "@/shared/components/ui/Feedback";
import Button from "@/shared/components/ui/Button";
import Icon from "@/shared/components/ui/Icon";
import Segmented from "@/shared/components/ui/Segmented";
import TitleBar from "@/shared/components/ui/TitleBar";
import useMenuEvent, { MENU } from "@/shared/hooks/useMenuEvent";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import type { AppError } from "@/shared/api/common.dto";
import { errorMessage } from "@/utils/errorMessage";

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
  const [sidebar, setSidebar] = useSidebar();
  const [adding, setAdding] = useState(false);
  const [page, setPage] = useState<"datasets" | "install">("datasets");
  const [missing, setMissing] = useState<"train" | "data" | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  /** Dataset whose unlabeled images an end band asked to auto-label; its list opens the sheet. */
  const [labelAsk, setLabelAsk] = useState<string | null>(null);
  const [tab, setTab] = useState<"images" | "sets" | "train" | "infer">(
    "images",
  );
  const [startingRun, setStartingRun] = useState(false);
  const runProgress = useRunLive(session);
  // Above the tabs like the run: a validation outlives the tab that started it.
  const validation = useValidation(session);
  // Same for a prediction: its progress, stop button and result (P5 review).
  const inference = useInference(session);
  const video = useVideoImport(session);
  const autolabel = useAutolabel(session);
  const askAutolabel = (datasetId: string) => {
    autolabel.reset();
    setSelectedId(datasetId);
    setPage("datasets");
    setLabelAsk(datasetId);
  };
  const [creatingSet, setCreatingSet] = useState(false);

  // queries
  const { datasets } = useDatasets(session);
  const { pick } = usePickWorkspace();
  const selected = datasets.find((d) => d.id === selectedId) ?? datasets[0];
  const dropping = useDropImport(selected?.id);
  const { runs } = useRuns(session);
  const { all: allSets } = useTrainingSets(session, "");
  const busy = busyJob({
    runs,
    sets: allSets,
    validating: !!validation.live && !validation.live.end,
    predicting: useIsMutating({ mutationKey: PREDICT_KEY }) > 0,
    importing: useIsMutating({ mutationKey: IMPORT_KEY }) > 0,
    autolabeling: autolabel.running,
  });
  const { engine } = useEngineStatus();
  // Live here, not in the Setup page, so progress survives leaving it (H23 toast too).
  const downloads = useDownloads(
    useCallback(
      (e: { name: string; error: unknown }) =>
        !e.error && setToast(t.install.doneComponent(e.name)),
      [t],
    ),
  );
  const engineInstall = useEngineInstall(
    useCallback(
      (e: { error: unknown }) => !e.error && setToast(t.install.doneEngine),
      [t],
    ),
  );
  const engineReady = !!engine?.installed && !engine.updateNeeded;
  const copyStatus = () =>
    void copyEngineStatus().then(
      () => setToast(t.install.copied),
      (e: AppError) => setToast(errorMessage(e, t.errors)),
    );

  useMenuEvent(MENU.toggleSidebar, () => setSidebar((v) => !v));
  useMenuEvent(MENU.importVideo, () => selected && video.pick(selected.id));
  useMenuEvent(MENU.command, (c) => {
    if (c === "new_dataset") {
      setSidebar(true);
      setAdding(true);
    } else if (c === "change_workspace") {
      pick();
    } else if (c === "new_train_data") {
      if (!selected) return;
      setPage("datasets");
      setTab("sets");
      setCreatingSet(true);
    } else if (c === "start_training") {
      if (!engineReady) {
        setMissing("train");
      } else if (selected) {
        setPage("datasets");
        setTab("train");
        setStartingRun(true);
      }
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
  }, [setSidebar]);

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

  const dropOverlay = dropping && (
    <div className={styles.drop} role="status">
      <Icon name="upload" size="xl" />
      <h3>
        {selected
          ? t.datasets.dropInto(selected.name)
          : t.datasets.dropNeedsDataset}
      </h3>
      {selected && <p>{t.datasets.dropNote}</p>}
    </div>
  );

  return (
    <div className={styles.window}>
      <TitleBar />
      <div className={styles.row}>
        {/* Hidden sidebar stays as a 56px icon rail (H17); its toggle never moves (WC2). */}
        <aside
          className={`${styles.side} ${sidebar ? "" : styles.rail}`}
          aria-label={t.datasets.title}
        >
          <div className={styles.sideHead}>
            <IconButton
              icon="sidebar"
              label={`${sidebar ? t.datasets.hideSidebar : t.datasets.showSidebar} (⌃⌘S)`}
              aria-expanded={sidebar}
              onClick={() => setSidebar(!sidebar)}
            />
            <button
              type="button"
              className={styles.ws}
              aria-haspopup="menu"
              aria-label={t.datasets.workspaceMenu}
              title={sidebar ? undefined : t.datasets.workspaceMenu}
              onClick={() => void workspaceMenu()}
            >
              <Icon name="folder" size="sm" />
              <span>VisionCraft</span>
              <Icon name="chevron-down" size="sm" />
            </button>
          </div>
          <DatasetList
            rail={!sidebar}
            session={session}
            datasets={datasets}
            selectedId={page === "datasets" ? selected?.id : undefined}
            onSelect={(id) => {
              setSelectedId(id);
              setPage("datasets");
            }}
            adding={adding}
            onAdding={(v) => {
              if (v) setSidebar(true);
              setAdding(v);
            }}
          />
          <nav className={styles.sideBottom} aria-label={t.install.nav}>
            <button
              type="button"
              className={styles.item}
              aria-current={page === "install" ? "page" : undefined}
              title={sidebar ? undefined : t.install.nav}
              onClick={() => setPage("install")}
            >
              <Icon name="package" size="sm" />
              <span className={styles.label}>{t.install.nav}</span>
              {engine && !engineReady && (
                <span className={styles.needed}>
                  <Icon name="alert-triangle" size="sm" />
                  {t.install.needed(1)}
                </span>
              )}
            </button>
          </nav>
        </aside>
        <main className={styles.main}>
          <header className={styles.toolbar}>
            {page === "install" ? (
              <div className={styles.title}>
                <b>{t.install.title}</b>
                <span>{t.install.cardCount(2)}</span>
              </div>
            ) : (
              <div className={styles.title}>
                <b>{selected?.name ?? "VisionCraft"}</b>
                <span>
                  {selected
                    ? t.datasets.imageCount(selected.imageCount)
                    : t.datasets.datasetCount(datasets.length)}
                </span>
              </div>
            )}
            {page === "datasets" && selected && (
              <Segmented
                label={t.trainingSets.tabsLabel}
                value={tab}
                options={[
                  { value: "images", label: t.trainingSets.tabs.images },
                  { value: "sets", label: t.trainingSets.tabs.sets },
                  {
                    value: "train",
                    label: runProgress?.epoch
                      ? t.training.tabProgress(
                          Math.round(
                            progressOf(runProgress, runProgress.epochs ?? 1)
                              .share * 100,
                          ),
                        )
                      : t.training.tab,
                  },
                  { value: "infer", label: t.inference.tab },
                ]}
                onChange={setTab}
              />
            )}
          </header>
          <ErrorAlert />
          {page === "install" ? (
            <>
              <SwitchBanner
                engine={engine}
                onSwitch={() => engineInstall.install("win-cuda")}
              />
              <InstallScreen
                engine={engine}
                engineInstall={engineInstall}
                downloads={downloads}
                onCopy={copyStatus}
              />
            </>
          ) : (
            <UpdateBanner engine={engine} onOpen={() => setPage("install")} />
          )}
          {page === "install" ? null : selected && tab === "train" ? (
            <TrainingPage
              key={selected.id}
              session={session}
              dataset={selected}
              progress={runProgress}
              validation={validation}
              busy={busy}
              device={engine?.installed?.device ?? ""}
              engineReady={engineReady}
              starting={startingRun}
              onStarting={setStartingRun}
              onNeedEngine={() => setMissing("train")}
              onOpenSets={() => setTab("sets")}
              onOpenInference={(id) => {
                inference.set({ modelId: id, shown: null });
                setTab("infer");
              }}
            />
          ) : selected && tab === "infer" ? (
            <InferencePage
              key={selected.id}
              session={session}
              dataset={selected}
              engineReady={engineReady}
              inference={inference}
              busy={busy}
              onNeedEngine={() => setMissing("train")}
              onOpenInstall={() => setPage("install")}
              onSeeTraining={() => setTab("train")}
              onSeeSets={() => setTab("sets")}
            />
          ) : selected && tab === "sets" ? (
            <TrainingSetsPage
              key={selected.id}
              session={session}
              dataset={selected}
              creating={creatingSet}
              onCreating={setCreatingSet}
              engineReady={engineReady}
              onNeedEngine={() => setMissing("data")}
              onOpenImages={() => setTab("images")}
            />
          ) : selected ? (
            <ImageGrid
              key={selected.id}
              session={session}
              dataset={selected}
              overlay={dropOverlay}
              autolabel={autolabel}
              busy={busy !== null}
              onImportVideo={() => video.pick(selected.id)}
              askAutolabel={labelAsk === selected.id}
              onAsked={() => setLabelAsk(null)}
            />
          ) : (
            <div className={styles.fill}>
              {dropOverlay}
              <EmptyState
                icon="database-plus"
                title={t.datasets.noDatasetsTitle}
                text={t.datasets.empty}
                actions={
                  <Button
                    variant="primary"
                    icon="plus"
                    onClick={() => {
                      setSidebar(true);
                      setAdding(true);
                    }}
                  >
                    {t.datasets.newDataset}
                  </Button>
                }
              />
            </div>
          )}
          {page === "install" && dropOverlay}
          <ImportBar
            session={session}
            datasets={datasets}
            onAutolabel={askAutolabel}
          />
          <VideoImport
            video={video}
            datasets={datasets}
            onOpenInstall={() => setPage("install")}
            onAutolabel={askAutolabel}
          />
          {toast && (
            <Toast
              title={toast}
              actions={
                <Button onClick={() => setToast(null)}>
                  {t.install.close}
                </Button>
              }
            />
          )}
          {missing && (
            <EngineMissingDialog
              reason={missing}
              onClose={() => setMissing(null)}
              onOpen={() => {
                setMissing(null);
                setPage("install");
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}

const SIDEBAR_KEY = "vc.sidebar";

/** Sidebar shown or folded, remembered for the next launch (G). A blocked storage just
 * starts it shown. */
function useSidebar() {
  const [shown, setShown] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) !== "rail";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_KEY, shown ? "shown" : "rail");
    } catch {
      // Not saved: it opens shown next time.
    }
  }, [shown]);
  return [shown, setShown] as const;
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
