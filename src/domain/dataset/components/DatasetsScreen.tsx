import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import { useIsMutating } from "@tanstack/react-query";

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
  useProject,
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
import { revealProject } from "@/domain/workspace/apis/workspace";
import NewProjectSheet from "@/domain/workspace/components/NewProjectSheet";
import PickDataset from "@/domain/workspace/components/PickDataset";
import {
  useOpenProject,
  usePickWorkspace,
  useRecentProjects,
  useWorkspace,
} from "@/domain/workspace/queries/workspace";
import { takeJustMade } from "@/domain/workspace/store/justMade";
import ErrorAlert from "@/shared/components/error/ErrorAlert";
import Icon from "@/shared/components/ui/Icon";
import Segmented from "@/shared/components/ui/Segmented";
import { NotificationBell } from "@/shared/components/ui/NotificationCenter";
import TitleBar from "@/shared/components/ui/TitleBar";
import useMenuEvent, { MENU } from "@/shared/hooks/useMenuEvent";
import useNotifyOnce from "@/shared/hooks/useNotifyOnce";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { useStore } from "@/shared/store/rootStore";
import type { AppError } from "@/shared/api/common.dto";
import type { Run } from "@/domain/training/apis/run.dto";
import { jobFailKey } from "@/utils/modelReject";
import { errorMessage } from "@/utils/errorMessage";

import { Menu } from "@tauri-apps/api/menu";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

/** Main window: the project's one dataset (ADR-012); the project menu on top of the side. */
export default function DatasetsScreen({
  session,
}: Readonly<{ session: string }>) {
  // hooks
  const { t } = useI18n();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [projectSheet, setProjectSheet] = useState<"empty" | "yolo" | null>(
    null,
  );
  // New Project's asks for this project's first screen (UI-03, Start from YOLO).
  const [fresh] = useState(takeJustMade);
  const [page, setPage] = useState<"datasets" | "install">("datasets");
  const [missing, setMissing] = useState<"train" | "data" | null>(null);
  const toast = useStore((s) => s.toast);
  const notify = useStore((s) => s.notify);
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
  const project = useProject(session);
  const { pick } = usePickWorkspace();
  const { open } = useOpenProject();
  const recent = useRecentProjects();
  const { workspace } = useWorkspace();
  const projectPath = workspace?.kind === "open" ? workspace.path : "";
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
      (e: { name: string; error: AppError | null }) =>
        e.error
          ? e.error.code !== "CANCELLED" &&
            notify({
              tone: "err",
              icon: "download",
              title: `${e.name} · ${t.install.failed}`,
              text: errorMessage(e.error, t.errors),
            })
          : notify({
              tone: "ok",
              icon: "download",
              title: t.install.doneComponent(e.name),
            }),
      [t, notify],
    ),
  );
  const engineInstall = useEngineInstall(
    useCallback(
      (e: { error: AppError | null }) =>
        e.error
          ? e.error.code !== "CANCELLED" &&
            notify({
              tone: "err",
              icon: "cpu",
              title: errorMessage(e.error, t.errors),
            })
          : notify({ tone: "ok", icon: "cpu", title: t.install.doneEngine }),
      [t, notify],
    ),
  );
  const engineReady = !!engine?.installed && !engine.updateNeeded;
  const copyStatus = () =>
    void copyEngineStatus().then(
      // A click's own result: a toast only, not kept in the inbox.
      () => toast({ tone: "ok", title: t.install.copied }),
      (e: AppError) => toast({ tone: "err", title: errorMessage(e, t.errors) }),
    );

  const openTraining = (datasetId: string | undefined) => {
    if (datasetId) setSelectedId(datasetId);
    setPage("datasets");
    setTab("train");
  };
  useRunEndNotes(runs, (r) =>
    openTraining(allSets.find((i) => i.set.id === r.setId)?.set.datasetId),
  );
  useNotifyOnce(validation.live?.end, () => {
    const end = validation.live!.end!;
    const sc = t.scores;
    return end.state === "done"
      ? { tone: "ok", icon: "chart-bar", title: t.notify.valDone }
      : end.state === "killed"
        ? { tone: "info", icon: "chart-bar", title: sc.stopped }
        : {
            tone: "err",
            icon: "chart-bar",
            title: t.notify.valFailed,
            text: sc.failed[jobFailKey(end.code ?? "")],
          };
  });

  useMenuEvent(MENU.importVideo, () => selected && video.pick(selected.id));
  useMenuEvent(MENU.command, (c) => {
    if (c === "new_project") {
      setProjectSheet("empty");
    } else if (c === "start_from_yolo") {
      setProjectSheet("yolo");
    } else if (c === "open_project") {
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

  const p = t.project;
  const projectName = baseName(projectPath);
  // UI-04: this project and the other recent ones, then New / Open / Start from YOLO, Reveal.
  const projectMenu = async () => {
    const others = recent.filter((r) => r.path !== projectPath && !r.missing);
    const menu = await Menu.new({
      items: [
        { id: "current", text: projectName, checked: true, enabled: false },
        ...others.map((r) => ({
          id: `recent:${r.path}`,
          text: r.name,
          action: () => open(r.path),
        })),
        { item: "Separator" as const },
        {
          id: "new",
          text: p.newProject,
          action: () => setProjectSheet("empty"),
        },
        { id: "open", text: p.openProject, action: () => pick() },
        {
          id: "yolo",
          text: p.fromYolo,
          action: () => setProjectSheet("yolo"),
        },
        { item: "Separator" as const },
        {
          id: "reveal",
          text: navigator.userAgent.includes("Windows")
            ? p.revealWin
            : p.reveal,
          action: () => void revealProject(),
        },
      ],
    });
    await menu.popup();
  };
  // A new empty project without the engine starts at Components (UI-02), like Create Project.
  // Decided once, on this project's first engine status (adjusted while rendering).
  const [setupDecided, setSetupDecided] = useState(false);
  if (!setupDecided && engine) {
    setSetupDecided(true);
    if (fresh.firstRun && !fresh.yolo && !engineReady) setPage("install");
  }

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
      <TitleBar>
        <NotificationBell />
      </TitleBar>
      <div className={styles.row}>
        <aside className={styles.side} aria-label={t.datasets.title}>
          <div className={styles.sideHead}>
            <button
              type="button"
              className={styles.ws}
              aria-haspopup="menu"
              aria-label={p.menu}
              title={projectPath}
              onClick={() => void projectMenu()}
            >
              <Icon name="folder" size="sm" />
              <span>{projectName}</span>
              <Icon name="chevron-down" size="sm" />
            </button>
          </div>
          <div className={styles.sideFill} />
          <nav className={styles.sideBottom} aria-label={t.install.nav}>
            <button
              type="button"
              className={styles.item}
              aria-current={page === "install" ? "page" : undefined}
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
              firstRun={fresh.firstRun}
              startYolo={fresh.yolo}
              askAutolabel={labelAsk === selected.id}
              onAsked={() => setLabelAsk(null)}
            />
          ) : project?.kind === "choose" ? (
            <PickDataset session={session} candidates={project.candidates} />
          ) : null}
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
          {projectSheet && (
            <NewProjectSheet
              yolo={projectSheet === "yolo"}
              onClose={() => setProjectSheet(null)}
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

/** A run that was running and now is not: the inbox, a toast with Open, and the OS. */
function useRunEndNotes(runs: Run[], onOpen: (r: Run) => void) {
  const { t } = useI18n();
  const notify = useStore((s) => s.notify);
  const running = useRef(new Set<string>());
  const ended = useEffectEvent((r: Run) => {
    const tr = t.training;
    const at = r.stoppedAtEpoch ?? r.epochsDone;
    const actions = [
      { label: t.notify.open, primary: true, run: () => onOpen(r) },
    ];
    if (r.state === "done") {
      notify({
        tone: "ok",
        icon: "chart-line",
        title: t.notify.trainDone,
        text: tr.lastEpoch(r.epochsDone),
        actions,
      });
    } else if (r.state === "stopped") {
      notify({
        tone: "info",
        icon: "chart-line",
        title: t.notify.trainStopped,
        text: tr.lastEpoch(at),
        actions,
      });
    } else {
      const code = r.failCode as keyof typeof tr.fail | null;
      notify({
        tone: "err",
        icon: "chart-line",
        title: at > 0 ? tr.failedAt(at) : tr.failedBefore,
        text: code && code in tr.fail ? tr.fail[code] : undefined,
        actions,
      });
    }
  });
  useEffect(() => {
    for (const r of runs) {
      if (r.state === "running") running.current.add(r.id);
      else if (running.current.delete(r.id)) ended(r);
    }
  }, [runs]);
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

function baseName(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}
