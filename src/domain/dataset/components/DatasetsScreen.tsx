import {
  Fragment,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import { useIsMutating } from "@tanstack/react-query";

import styles from "@/domain/dataset/components/Datasets.module.css";
import type { NewAutolabel } from "@/domain/autolabel/apis/autolabel.dto";
import {
  AutolabelBanner,
  useAutolabelEnd,
} from "@/domain/autolabel/components/AutolabelRun";
import { useAutolabel } from "@/domain/autolabel/queries/autolabel";
import ImageGrid, { type ListAsk } from "@/domain/dataset/components/ImageGrid";
import ImportImagesSheet from "@/domain/dataset/components/ImportImagesSheet";
import YoloImport from "@/domain/dataset/components/YoloImport";
import ClassesPage from "@/domain/labeling/components/ClassesPage";
import InferencePage from "@/domain/inference/components/InferencePage";
import ModelsPage from "@/domain/models/components/ModelsPage";
import type { ModelRef } from "@/domain/autolabel/apis/autolabel.dto";
import TrainingPage from "@/domain/training/components/TrainingPage";
import TrainingSetsPage from "@/domain/training/components/TrainingSetsPage";
import {
  PREDICT_KEY,
  useInference,
} from "@/domain/inference/queries/inference";
import { IMPORT_KEY } from "@/domain/model_import/queries/model_import";
import { useModels, useRunLive, useRuns } from "@/domain/training/queries/run";
import { useClasses } from "@/domain/labeling/queries/labeling";
import { useTrainingSets } from "@/domain/training/queries/training";
import { useValidation } from "@/domain/validation/queries/validation";
import { useCompare } from "@/domain/validation/queries/compare";
import { listValScores } from "@/domain/validation/apis/validation";
import ComparePage, {
  COMPARE_UI,
  type CompareUi,
} from "@/domain/validation/components/ComparePage";
import ValidationPage, {
  type ValChoice,
} from "@/domain/validation/components/ValidationPage";
import type { GateProps } from "@/domain/validation/components/EvalGate";
import type { SetItem } from "@/domain/training/apis/training.dto";
import type { Model } from "@/domain/training/apis/run.dto";
import { bestOf, modelName as nameOfModel, myModels } from "@/utils/evaluate";
import { busyJob, progressOf, runNumbers } from "@/utils/trainingRun";
import ImportBar from "@/domain/dataset/components/ImportBar";
import VideoImport, { VideoBand } from "@/domain/video/components/VideoImport";
import { useVideoImport } from "@/domain/video/queries/video";
import {
  DROPPED_EVENT,
  type ImagesPreview,
  type YoloPreview,
} from "@/domain/dataset/apis/dataset.dto";
import {
  useDatasets,
  useImportDropped,
  usePickImages,
  usePickYoloFolder,
  useProject,
} from "@/domain/dataset/queries/dataset";
import {
  useComponents,
  useDownloads,
} from "@/domain/components/queries/components";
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
import SetupComponents from "@/domain/workspace/components/SetupComponents";
import {
  useOpenProject,
  usePickWorkspace,
  useRecentProjects,
  useWorkspace,
} from "@/domain/workspace/queries/workspace";
import { takeJustMade } from "@/domain/workspace/store/justMade";
import ErrorAlert from "@/shared/components/error/ErrorAlert";
import { EmptyState } from "@/shared/components/ui/Feedback";
import Icon, { type IconName } from "@/shared/components/ui/Icon";
import { NotificationBell } from "@/shared/components/ui/NotificationCenter";
import TitleBar from "@/shared/components/ui/TitleBar";
import useMenuEvent, { MENU } from "@/shared/hooks/useMenuEvent";
import useNotifyOnce from "@/shared/hooks/useNotifyOnce";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { useStore } from "@/shared/store/rootStore";
import type { AppError } from "@/shared/api/common.dto";
import type { Run } from "@/domain/training/apis/run.dto";
import { jobFailKey } from "@/utils/modelReject";
import { navSection, type Section } from "@/utils/sections";
import { setupNeeded } from "@/utils/setup";
import call from "@/shared/api";
import { formatBytes } from "@/utils/bytes";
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
  const [page, setPage] = useState<"datasets" | "install" | "setup">(
    "datasets",
  );
  const [missing, setMissing] = useState<"train" | "data" | null>(null);
  const toast = useStore((s) => s.toast);
  const notify = useStore((s) => s.notify);
  /** Dataset whose unlabeled images an end band asked to auto-label; its list opens the sheet. */
  const [labelAsk, setLabelAsk] = useState<string | null>(null);
  /** Auto-label with This (UI-42): the model the sheet starts with. */
  const [labelModel, setLabelModel] = useState<ModelRef | undefined>();
  const [tab, setTab] = useState<Section>("images");
  const [startingRun, setStartingRun] = useState(false);
  const runProgress = useRunLive(session);
  // Above the tabs like the run: a validation outlives the tab that started it.
  const validation = useValidation(session);
  const [valChoice, setValChoice] = useState<ValChoice>({});
  const [compareUi, setCompareUi] = useState<CompareUi>(COMPARE_UI);
  /** UI-54: the model whose detail shows in Models. */
  const [modelOpen, setModelOpen] = useState<string | null>(null);
  /** Models → a run's From link: the run Training opens on. */
  const [runOpen, setRunOpen] = useState<string | null>(null);
  const compare = useCompare(validation);
  // Same for a prediction: its progress, stop button and result (P5 review).
  const inference = useInference(session);
  const video = useVideoImport(session);
  const autolabel = useAutolabel(session);
  const askAutolabel = (datasetId: string) => {
    autolabel.reset();
    setSelectedId(datasetId);
    setPage("datasets");
    setTab("images");
    setLabelAsk(datasetId);
  };
  const [creatingSet, setCreatingSet] = useState(false);
  /** UI-11 sheet: picked or dropped files, counted. */
  const [imagesSheet, setImagesSheet] = useState<ImagesPreview | null>(null);
  const [listAsk, setListAsk] = useState<ListAsk | null>(null);
  const [exportAsk, setExportAsk] = useState(false);
  // `n` remounts the sheet when another folder is picked.
  const [yolo, setYolo] = useState<{ n: number; preview: YoloPreview } | null>(
    null,
  );
  const showList = (
    state: ListAsk["state"],
    ids?: string[],
    review?: boolean,
  ) => {
    setPage("datasets");
    setTab("images");
    setListAsk((a) => ({ state, ids, review, n: (a?.n ?? 0) + 1 }));
  };
  // UI-18 Review Images: that dataset's Not Reviewed list, opened at its first image.
  useAutolabelEnd(autolabel.live, () => {
    const id = autolabel.live?.datasetId;
    autolabel.clear();
    if (id) setSelectedId(id);
    showList("nr", undefined, true);
  });

  // queries
  const { datasets } = useDatasets(session);
  const project = useProject(session);
  const { pick } = usePickWorkspace();
  const { open } = useOpenProject();
  const recent = useRecentProjects();
  const { workspace } = useWorkspace();
  const projectPath = workspace?.kind === "open" ? workspace.path : "";
  const selected = datasets.find((d) => d.id === selectedId) ?? datasets[0];
  const { pickImages, isPicking } = usePickImages();
  const { importDropped, isStarting } = useImportDropped();
  const askImages = (dropped: boolean) => {
    if (!selected) return;
    pickImages(
      { datasetId: selected.id, dropped },
      { onSuccess: (p) => p && setImagesSheet(p) },
    );
  };
  const { pickYoloFolder, isReading } = usePickYoloFolder();
  const pickYolo = (zip = false) => {
    if (!selected) return;
    pickYoloFolder(
      { datasetId: selected.id, zip },
      {
        onSuccess: (p) =>
          p && setYolo((y) => ({ n: (y?.n ?? 0) + 1, preview: p })),
      },
    );
  };
  // Start from YOLO Folder: open the labeled-data import once (ADR-012 decision 5).
  const askedYolo = useRef(false);
  useEffect(() => {
    if (fresh.yolo && selected && !askedYolo.current) {
      askedYolo.current = true;
      pickYolo();
    }
    // Once, when the new project's dataset is there; pickYolo is new each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);
  const dropping = useDropImport(() => {
    if (document.querySelector("dialog[open]")) return;
    setPage("datasets");
    setTab("images");
    askImages(true);
  });
  const { runs } = useRuns(session);
  const models = useModels(session);
  const { classes, isLoading: classesLoading } = useClasses(
    session,
    selected?.id ?? "",
  );
  const { all: allSets } = useTrainingSets(session, "");
  const numbers = runNumbers(runs);
  const evalName = (m: Model) => nameOfModel(m, numbers, t.runs.runName);
  const setLabel = (s: SetItem) =>
    t.evaluate.setLabel(s.set.name, s.valImages, !!s.set.tile);
  const busy = busyJob({
    runs,
    sets: allSets,
    validating: !!validation.live && !validation.live.end,
    predicting: useIsMutating({ mutationKey: PREDICT_KEY }) > 0,
    importing: useIsMutating({ mutationKey: IMPORT_KEY }) > 0,
    autolabeling: autolabel.running,
  });
  const { engine } = useEngineStatus();
  const comps = useComponents();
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
  /** UI-16 Get Now: the run that starts once the engine is in. */
  const afterEngine = useRef<{ n: NewAutolabel; label: string } | null>(null);
  /** UI-32 Get Now: New Training Set's Create, run once the engine is in. */
  const afterEngineSet = useRef<(() => void) | null>(null);
  const engineInstall = useEngineInstall(
    useCallback(
      (e: { error: AppError | null }) => {
        // A failed install drops the waiting run (the failure is in the inbox).
        if (e.error) {
          afterEngine.current = null;
          afterEngineSet.current = null;
        }
        if (!e.error) {
          notify({ tone: "ok", icon: "cpu", title: t.install.doneEngine });
        } else if (e.error.code !== "CANCELLED") {
          notify({
            tone: "err",
            icon: "cpu",
            title: errorMessage(e.error, t.errors),
          });
        }
      },
      [t, notify],
    ),
    engine?.downloadBytes,
  );
  const engineReady = !!engine?.installed && !engine.updateNeeded;
  /** UI-49·50 Run: the engine first, then another job on the GPU. */
  const gateProps: GateProps = {
    busy,
    engine,
    engineSize: engine?.downloadBytes ? formatBytes(engine.downloadBytes) : "",
    autolabel,
    runs,
    progress: runProgress,
    runName: (id) => t.runs.runName(numbers.get(id) ?? 0),
    onGetEngine: (then) => {
      afterEngineSet.current = then;
      engineInstall.install(engine?.installed?.variant);
      toast({ tone: "info", title: t.autolabel.engineGetting });
    },
    onViewComponents: () => setPage("install"),
  };
  const startAfterEngine = useEffectEvent(() => {
    afterEngineSet.current?.();
    afterEngineSet.current = null;
    const next = afterEngine.current;
    afterEngine.current = null;
    if (!next) return;
    autolabel.start(next.n, next.label).catch((e: AppError) =>
      notify({
        tone: "err",
        icon: "sparkles",
        title: errorMessage(e, t.errors),
      }),
    );
  });
  useEffect(() => {
    if (engineReady) startAfterEngine();
  }, [engineReady]);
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
  // UI-49 end: toast and inbox only (no OS notification, UI-67); a Compare row says nothing.
  const valEnded = useRef<object | null>(null);
  const onValEnd = useEffectEvent(() => {
    const live = validation.live;
    const end = live?.end;
    if (!live || !end || live.source !== "val" || valEnded.current === end)
      return;
    valEnded.current = end;
    const m = models.find((x) => x.id === live.newVal.modelId);
    const name = m ? evalName(m) : "";
    if (end.state === "killed") return;
    if (end.state !== "done") {
      notify(
        {
          tone: "err",
          icon: "gauge",
          title: t.notify.valFailed,
          text: t.scores.failed[jobFailKey(end.code ?? "")],
        },
        { os: false },
      );
      return;
    }
    void listValScores(live.newVal.modelId).then((scores) => {
      const sc = scores.find((x) => x.id === live.valId);
      const set = allSets.find((x) => x.set.id === live.newVal.setId);
      notify(
        {
          tone: "ok",
          icon: "check-circle",
          title: t.evaluate.valDone(name),
          text: sc
            ? t.evaluate.valDoneText(
                sc.metrics["mAP50-95"].toFixed(3),
                set ? setLabel(set) : "",
              )
            : undefined,
        },
        { os: false },
      );
    });
  });
  useEffect(() => onValEnd(), [validation.live?.end]);
  useNotifyOnce(
    compare.ended,
    () => {
      const c = compare.ended!;
      const done = c.rows.filter((r) => r.score);
      const top = bestOf(done.map((r) => r.score)).get("mAP50-95");
      const win =
        done.find((r) => r.score!.metrics["mAP50-95"] === top) ?? done[0];
      const m = win && models.find((x) => x.id === win.combo.modelId);
      const ev = t.evaluate;
      return {
        tone: "ok",
        icon: "check-circle",
        title: ev.compareDone,
        text: win
          ? ev.compareDoneText(
              c.rows.length,
              win.score!.metrics["mAP50-95"].toFixed(2),
              m ? evalName(m) : "",
              win.combo.mode === "full"
                ? ev.modeFull(win.combo.size)
                : ev.modeTiled(win.combo.size, win.combo.overlap),
            )
          : undefined,
      };
    },
    { os: false },
  );

  // The menu greys project items on Welcome (menu.rs `NEEDS_PROJECT`).
  useEffect(() => {
    void call("set_menu_context", { project: true });
    return () => void call("set_menu_context", { project: false });
  }, []);

  useMenuEvent(MENU.importVideo, () => selected && video.pick(selected.id));
  useMenuEvent(MENU.importImages, () => askImages(false));
  useMenuEvent(MENU.importYolo, () => {
    if (document.querySelector("dialog[open]")) return;
    pickYolo();
  });
  useMenuEvent(MENU.command, (c) => {
    if (c === "new_project") {
      if (document.querySelector("dialog[open]")) return;
      setProjectSheet("empty");
    } else if (c === "start_from_yolo") {
      setProjectSheet("yolo");
    } else if (c === "open_project") {
      pick();
    } else if (c === "export") {
      if (!selected || document.querySelector("dialog[open]")) return;
      setPage("datasets");
      setTab("images");
      setExportAsk(true);
    } else if (c === "manage_classes") {
      // The Classes screen, from the image detail too (native.md Label menu).
      if (document.querySelector("dialog[open]")) return;
      setPage("datasets");
      setTab("classes");
    } else if (c === "auto_label") {
      if (selected) askAutolabel(selected.id);
    } else if (navSection(c)) {
      // ⌘1~8 wait while a sheet is open (native.md 2).
      if (document.querySelector("dialog[open]")) return;
      setPage("datasets");
      setRunOpen(null);
      setTab(navSection(c)!);
    } else if (c === "new_training_set") {
      if (!selected) return;
      setPage("datasets");
      setTab("sets");
      setCreatingSet(true);
    } else if (c === "start_training") {
      // The Training tab asks for the engine first (UI-38·38a).
      if (selected) {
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
          text: isWindows ? p.revealWin : p.reveal,
          action: () => void revealProject(),
        },
      ],
    });
    await menu.popup();
  };
  // A new empty project still missing something starts at Components (UI-02), like Create
  // Project. Decided once, on this project's first statuses (adjusted while rendering).
  const [setupDecided, setSetupDecided] = useState(false);
  if (!setupDecided && engine && comps.loaded) {
    setSetupDecided(true);
    if (fresh.firstRun && !fresh.yolo && setupNeeded(engine, comps.components))
      setPage("setup");
  }
  const leaveSetup = useCallback(() => setPage("datasets"), []);

  // Sidebar counts (UI-C2); Training shows the live run's share instead.
  const live = runProgress?.epoch
    ? `${Math.round(progressOf(runProgress, runProgress.epochs ?? 1).share * 100)}%`
    : null;
  const counts: Partial<Record<Section, string>> = selected
    ? {
        images: selected.imageCount.toLocaleString(),
        classes: String(classes.length),
        sets: String(allSets.length),
        train: live ?? String(runs.length),
        models: String(
          myModels(models).length +
            comps.components.filter(
              (c) => c.kind === "weight" && c.installed === "yes",
            ).length,
        ),
      }
    : {};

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

  if (page === "setup" && engine) {
    return (
      <>
        <SetupComponents
          engine={engine}
          engineInstall={engineInstall}
          downloads={downloads}
          onDone={leaveSetup}
        />
        {projectSheet && (
          <NewProjectSheet
            yolo={projectSheet === "yolo"}
            onClose={() => setProjectSheet(null)}
          />
        )}
      </>
    );
  }

  return (
    <div className={styles.window}>
      <TitleBar>{!isWindows && <NotificationBell />}</TitleBar>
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
          <nav className={styles.nav} aria-label={t.shell.nav}>
            {NAV.map(([group, items]) => (
              <Fragment key={group}>
                <div className={styles.group}>{t.shell.groups[group]}</div>
                {items.map(([id, icon]) => (
                  <button
                    key={id}
                    type="button"
                    className={styles.item}
                    aria-current={
                      page === "datasets" && tab === id ? "page" : undefined
                    }
                    onClick={() => {
                      // Compare Models again: back to its setup (UI-50).
                      if (id === "compare" && tab === id)
                        setCompareUi((u) => ({ ...u, view: "set" }));
                      // Models again: back to the list (UI-54).
                      if (id === "models") setModelOpen(null);
                      setRunOpen(null);
                      setPage("datasets");
                      setTab(id);
                    }}
                  >
                    <Icon name={icon} size="sm" />
                    <span className={styles.label}>{t.shell.items[id]}</span>
                    <span className={styles.count}>{counts[id]}</span>
                  </button>
                ))}
              </Fragment>
            ))}
          </nav>
          <div className={styles.sideBottom}>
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
            <div className={styles.footRow}>
              <button
                type="button"
                className={styles.item}
                onClick={() => void call("open_settings")}
              >
                <Icon name="settings" size="sm" />
                <span className={styles.label}>{t.shell.settings}</span>
              </button>
              {isWindows && <NotificationBell side />}
            </div>
          </div>
        </aside>
        <main className={styles.main}>
          <ImportBar
            session={session}
            onShowImages={() => showList("nr")}
            onShowChanged={(ids) => showList("all", ids)}
          />
          <VideoBand
            video={video}
            onShowImages={() => showList("nr")}
            onAutolabel={askAutolabel}
          />
          {autolabel.live && !autolabel.live.end && (
            <AutolabelBanner
              live={autolabel.live}
              onStop={() => void autolabel.stop()}
            />
          )}
          {!(
            page === "datasets" &&
            selected &&
            (tab === "images" || tab === "classes")
          ) && (
            <header className={styles.toolbar}>
              {page === "install" ? (
                <div className={styles.title}>
                  <b>{t.install.title}</b>
                  <span>{t.install.cardCount(2)}</span>
                </div>
              ) : (
                <div className={styles.title}>
                  <b>{selected ? t.shell.items[tab] : "VisionCraft"}</b>
                  {selected && <span>{counts[tab]}</span>}
                </div>
              )}
            </header>
          )}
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
            // The Training tab has its own (UI-38a, Update… right there).
            tab !== "train" && (
              <UpdateBanner engine={engine} onOpen={() => setPage("install")} />
            )
          )}
          {page === "install" ? null : selected && tab === "train" ? (
            <TrainingPage
              key={selected.id}
              session={session}
              dataset={selected}
              classes={classes}
              progress={runProgress}
              busy={busy}
              engine={engine}
              engineLine={engineInstall.line}
              engineError={engineInstall.error}
              starting={startingRun}
              onStarting={setStartingRun}
              autolabel={autolabel}
              gettingWeights={Object.keys(downloads.progress)}
              onGetWeights={downloads.download}
              onGetEngine={(then) => {
                afterEngineSet.current = then;
                engineInstall.install(engine?.installed?.variant);
                toast({ tone: "info", title: t.autolabel.engineGetting });
              }}
              onViewComponents={() => setPage("install")}
              onOpenSets={() => setTab("sets")}
              onAutolabel={(m) => {
                setLabelModel({ kind: "model", id: m.id });
                askAutolabel(selected.id);
              }}
              initialRun={runOpen}
              onOpenModel={(m) => {
                setModelOpen(m.id);
                setTab("models");
              }}
            />
          ) : selected && tab === "models" ? (
            <ModelsPage
              session={session}
              sets={allSets}
              classes={classes}
              weights={comps.components.filter((c) => c.kind === "weight")}
              gettingWeights={Object.keys(downloads.progress)}
              onGetWeights={downloads.download}
              open={modelOpen}
              onOpen={setModelOpen}
              onOpenRun={(id) => {
                setRunOpen(id);
                setTab("train");
              }}
              onAutolabel={(m) => {
                setLabelModel({ kind: "model", id: m.id });
                askAutolabel(selected.id);
              }}
              onInference={(m) => {
                inference.set({ modelId: m.id, shown: null });
                setTab("infer");
              }}
            />
          ) : selected && tab === "infer" ? (
            <InferencePage
              key={selected.id}
              session={session}
              dataset={selected}
              engineReady={engineReady}
              engine={engine}
              engineInstall={engineInstall}
              downloads={downloads}
              weights={comps.components.filter((c) => c.kind === "weight")}
              inference={inference}
              busy={busy}
              onNeedEngine={() => setMissing("train")}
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
              engineInstalling={engineInstall.line !== null}
              engineSize={
                engine?.downloadBytes ? formatBytes(engine.downloadBytes) : ""
              }
              onGetEngine={(then) => {
                afterEngineSet.current = then;
                engineInstall.install(engine?.installed?.variant);
                toast({ tone: "info", title: t.autolabel.engineGetting });
              }}
              onViewComponents={() => setPage("install")}
              onNeedEngine={() => setMissing("data")}
              onReviewImages={() => showList("nr", undefined, true)}
              onOpenOriginal={(id) => showList("all", [id], true)}
              onOpenTraining={() => setTab("train")}
              onStartTraining={() => {
                setTab("train");
                setStartingRun(true);
              }}
            />
          ) : selected && tab === "classes" ? (
            <ClassesPage
              session={session}
              dataset={selected}
              classes={classes}
              loading={classesLoading}
              training={runs.some((r) => r.state === "running")}
              readingLabeled={isReading}
              onImportLabeled={() => pickYolo()}
              onShowTraining={() => setTab("train")}
            />
          ) : selected && (tab === "val" || tab === "compare") ? (
            tab === "val" ? (
              <ValidationPage
                session={session}
                models={myModels(models)}
                modelName={evalName}
                sets={allSets.filter((i) => i.set.datasetId === selected.id)}
                classes={classes}
                setLabel={setLabel}
                validation={validation}
                choice={valChoice}
                onChoice={setValChoice}
                gateProps={gateProps}
                onGoTraining={() => setTab("train")}
                onGoSets={() => setTab("sets")}
                onCompare={() => setTab("compare")}
              />
            ) : (
              <ComparePage
                session={session}
                classes={classes}
                onOpenImage={(id) => showList("all", [id], true)}
                models={myModels(models)}
                modelName={evalName}
                sets={allSets.filter((i) => i.set.datasetId === selected.id)}
                setLabel={setLabel}
                compare={compare}
                live={validation.live}
                ui={compareUi}
                onUi={setCompareUi}
                gateProps={gateProps}
              />
            )
          ) : selected && tab !== "images" ? (
            <EmptyState icon="hourglass" title={t.shell.notYet} />
          ) : selected ? (
            <ImageGrid
              key={selected.id}
              session={session}
              dataset={selected}
              overlay={dropOverlay}
              autolabel={autolabel}
              busy={busy !== null}
              training={runs.some((r) => r.state === "running")}
              engineReady={engineReady}
              engineSize={
                engine?.downloadBytes ? formatBytes(engine.downloadBytes) : ""
              }
              onGetEngine={(n, label) => {
                afterEngine.current = { n, label };
                engineInstall.install(engine?.installed?.variant);
                toast({ tone: "info", title: t.autolabel.engineGetting });
              }}
              onViewComponents={() => setPage("install")}
              onImportVideo={() => video.pick(selected.id)}
              onImportImages={() => askImages(false)}
              onImportLabeled={() => pickYolo()}
              readingLabeled={isReading}
              onNewSet={() => {
                setTab("sets");
                setCreatingSet(true);
              }}
              listAsk={listAsk}
              exportAsk={exportAsk}
              onExportAsked={() => setExportAsk(false)}
              firstRun={fresh.firstRun}
              askAutolabel={labelAsk === selected.id}
              askModel={labelModel}
              onAsked={() => {
                setLabelAsk(null);
                setLabelModel(undefined);
              }}
            />
          ) : project?.kind === "choose" ? (
            <PickDataset session={session} candidates={project.candidates} />
          ) : null}
          {page === "install" && dropOverlay}
          <VideoImport
            video={video}
            engine={engine}
            engineInstall={engineInstall}
            downloads={downloads}
          />
          {projectSheet && (
            <NewProjectSheet
              yolo={projectSheet === "yolo"}
              onClose={() => setProjectSheet(null)}
            />
          )}
          {imagesSheet && selected && (
            <ImportImagesSheet
              preview={imagesSheet}
              picking={isPicking}
              starting={isStarting}
              onChoose={() => askImages(false)}
              onImport={() =>
                importDropped(selected.id, {
                  onSuccess: () => {
                    setImagesSheet(null);
                    showList("all");
                  },
                })
              }
              onClose={() => setImagesSheet(null)}
            />
          )}
          {yolo && selected && (
            <YoloImport
              key={yolo.n}
              datasetId={selected.id}
              session={session}
              classes={classes}
              preview={yolo.preview}
              onPickAnother={pickYolo}
              onClose={() => setYolo(null)}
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

/** Highlights while files are dragged over the window; `onDrop` when they land. The page never
 * sees the paths: Rust keeps them and only says how many arrived. */
function useDropImport(onDrop: () => void) {
  const [dropping, setDropping] = useState(false);
  const dropped = useEffectEvent(onDrop);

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
      () => dropped(),
    );

    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  return dropping;
}

const isWindows = navigator.userAgent.includes("Windows");

/** UI-C2 sidebar: four groups of two (native.md 2 ⌘1~8 order). */
const NAV: ["data" | "train" | "evaluate" | "use", [Section, IconName][]][] = [
  [
    "data",
    [
      ["images", "image"],
      ["classes", "tag"],
    ],
  ],
  [
    "train",
    [
      ["sets", "list-checks"],
      ["train", "chart-line"],
    ],
  ],
  [
    "evaluate",
    [
      ["val", "gauge"],
      ["compare", "chart-bar"],
    ],
  ],
  [
    "use",
    [
      ["models", "layers"],
      ["infer", "scan-eye"],
    ],
  ],
];

function baseName(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}
