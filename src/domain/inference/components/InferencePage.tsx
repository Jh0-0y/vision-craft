import { type ReactNode, useEffect, useRef, useState } from "react";

import styles from "@/domain/inference/components/Inference.module.css";
import sets from "@/domain/training/components/TrainingSets.module.css";
import ev from "@/domain/validation/components/Evaluate.module.css";
import type { ComponentState } from "@/domain/components/apis/components.dto";
import {
  type Downloads,
  type EngineInstall,
  useComponentRows,
} from "@/domain/components/queries/componentRows";
import type { EngineStatus } from "@/domain/engine/apis/engine.dto";
import type { Dataset } from "@/domain/dataset/apis/dataset.dto";
import { useImages } from "@/domain/dataset/queries/dataset";
import type {
  Box,
  ProbeImage,
  ProbeVideo,
} from "@/domain/inference/apis/inference.dto";
import VideoStage from "@/domain/inference/components/VideoStage";
import { tagShape } from "@/domain/inference/components/tag";
import {
  type Inference,
  usePickProbe,
} from "@/domain/inference/queries/inference";
import ImportModel from "@/domain/model_import/components/ImportModel";
import { tileFieldsOk, tileOk } from "@/domain/training/components/TileFields";
import { stopJob } from "@/domain/training/apis/training";
import { useMonitor } from "@/domain/monitor/queries/monitor";
import {
  useModelName,
  useModels,
  useRuns,
} from "@/domain/training/queries/run";
import { type BusyJob, runNumbers } from "@/utils/trainingRun";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import {
  Caption,
  focusFirstInvalid,
  Group,
  Heading,
  Inset,
  Row,
} from "@/shared/components/ui/DialogParts";
import { NumberInput, Select } from "@/shared/components/ui/Field";
import {
  EmptyState,
  Note,
  ProgressBar,
  Skeleton,
} from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import PageHead, { PageHeadGrow } from "@/shared/components/ui/PageHead";
import Segmented from "@/shared/components/ui/Segmented";
import Term from "@/shared/components/ui/Term";
import Tooltip from "@/shared/components/ui/Tooltip";
import StopConfirm from "@/shared/components/ui/StopConfirm";
import type { AppError } from "@/shared/api/common.dto";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { useVirtualGrid } from "@/shared/hooks/useVirtualGrid";
import { mediaUrl } from "@/utils/media";
import { revealResult, saveResult } from "@/domain/inference/apis/inference";
import { useStore } from "@/shared/store/rootStore";
import { formatBytes } from "@/utils/bytes";
import { errorMessage } from "@/utils/errorMessage";
import { sizeOk } from "@/utils/autolabel";
import {
  fitPx,
  overlapOk,
  overlapShare,
  startOverlap,
} from "@/utils/trainingSet";
import { failureBranch, jobFailKey } from "@/utils/modelReject";
import { byFamily } from "@/utils/weights";
import { type Ran, changed } from "@/utils/inferenceRun";
import { MAX_IMAGE_BOXES } from "@/utils/video";
import { isOpenKey, midName } from "@/utils/shortcut";

import { LogicalPosition } from "@tauri-apps/api/dpi";
import { Menu } from "@tauri-apps/api/menu";

const windows = navigator.userAgent.includes("Windows");
const color = (cls: number) => `var(--category-${(cls % 8) + 1})`;
const within = (v: number, lo: number, hi: number) =>
  !Number.isNaN(v) && v >= lo && v <= hi;

/** One choice of the Model field: a model of this project, or a downloaded official weight. */
interface Choice {
  id: string;
  name: string;
  imgsz: number;
  /** The training set's tiles, for the start overlap (PM H12). */
  tileSize?: number | null;
  tileStride?: number | null;
}

/** UI-57~60 Inference: an image or a video in the middle, settings and results on the right. */
export default function InferencePage({
  session,
  dataset,
  engineReady,
  engine,
  engineInstall,
  downloads,
  weights,
  inference,
  busy,
  onNeedEngine,
  onSeeTraining,
  onSeeSets,
}: Readonly<{
  session: string;
  dataset: Dataset;
  engineReady: boolean;
  /** UI-60: FFmpeg is got here (`undefined` while the status loads). */
  engine: EngineStatus | undefined;
  engineInstall: EngineInstall;
  downloads: Downloads;
  /** Official weights (`components.json`); the downloaded ones are choices. */
  weights: ComponentState[];
  /** Lives above the tabs (`useInference`). */
  inference: Inference;
  /** The app-wide job (this page's own prediction too). */
  busy: BusyJob | null;
  onNeedEngine: () => void;
  onSeeTraining: () => void;
  onSeeSets: () => void;
}>) {
  const { t } = useI18n();
  const ti = t.inference;
  const al = t.autolabel;
  const models = useModels(session);
  const { runs } = useRuns(session);
  const nameOf = useModelName(session);
  const probe = usePickProbe();
  const { predictor, view, set, video: vrun } = inference;
  const { modelId, media, image, video, slice, match, threshold, conf } = view;
  const setImage = (img: ProbeImage | null) => set({ image: img });
  const setShown = (v: typeof view.shown) => set({ shown: v });
  // H23b: a run's result and progress belong to the run, so they follow the job, not the fields.
  const imgRunning = predictor.isPending;
  const vidRunning = !!vrun.run && !vrun.run.outcome;
  const locked = imgRunning || vidRunning;
  // "My models" are finished runs' best models (handoff 6); imported ones are all usable.
  const mine: Choice[] = models
    .filter(
      (m) =>
        m.source === "imported" ||
        (m.kind === "best" &&
          runs.some((r) => r.id === m.runId && r.state === "done")),
    )
    .map((m) => ({
      id: m.id,
      name: nameOf(m),
      imgsz: m.imgsz,
      tileSize: m.tileSize,
      tileStride: m.tileStride,
    }));
  // Stopped or cut runs' best.pt (PM H9): usable before the run is done, said so in the name.
  const numbers = runNumbers(runs);
  const partial: Choice[] = runs
    .filter((r) => r.hasBest)
    .map((r) => {
      // shortcut: the set's tiles come from another model of that set (all share them); a set
      // with no model yet starts at the 80 % rule. Read the set itself if that shows wrong.
      const kin = models.find((m) => m.setId === r.setId);
      return {
        id: `run:${r.id}`,
        name: ti.partialName(
          t.runs.runName(numbers.get(r.id) ?? 0),
          r.epochsDone,
          r.epochs,
        ),
        imgsz: r.imgsz,
        tileSize: kin?.tileSize,
        tileStride: kin?.tileStride,
      };
    });
  const official: Choice[] = byFamily(
    weights.filter((w) => w.installed === "yes"),
  ).flatMap(([, ws]) =>
    ws.map((w) => ({
      id: `pretrained:${w.name}.pt`,
      name: w.name,
      imgsz: 640,
    })),
  );
  const choices = [...mine, ...partial, ...official];
  // Why there is no model of this project (H14 1): runs that left none, or none yet. A running
  // one never gets here; the page waits for it.
  const noMine = runs.some((r) => r.state !== "running" && r.state !== "done")
    ? ti.noModelRunsText
    : ti.noModelText;
  const model = choices.find((m) => m.id === modelId) ?? choices[0];
  // Tiles start at the training set's Tile Size (PM H12, H14 2); a whole image at the model's size.
  // Each mode keeps its own size (B5).
  const size =
    (slice ? (view.tileSize ?? model?.tileSize) : view.fullSize) ??
    model?.imgsz ??
    640;
  const overlap = view.overlap ?? startOverlap(size, model);
  const setSize = (p: { size?: number; overlap?: number }) =>
    set({
      ...(p.size !== undefined &&
        (slice ? { tileSize: p.size } : { fullSize: p.size })),
      ...(p.overlap !== undefined && { overlap: p.overlap }),
    });
  const reset = { fullSize: null, tileSize: null, overlap: null };
  const [saving, setSaving] = useState(false);
  // Stop pressed: off until the run ends, since the tick that says `stopping` comes up to 2 s later.
  const [stopAsked, setStopAsked] = useState(false);
  const [stopConfirm, setStopConfirm] = useState(false);
  const monitorJob = useMonitor().job;
  const toast = useStore((s) => s.toast);
  const [rejected, setRejected] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [pickError, setPickError] = useState<AppError | null>(null);
  // The video frame on screen (S16); its boxes are `vrun.frames.current[frame]`.
  const [frame, setFrame] = useState(vrun.lastFrame);
  const showFrame = (k: number) => {
    vrun.keepFrame(k);
    setFrame(k);
  };
  const svgRef = useRef<SVGSVGElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  // The open button or the file button at the head's right end (D11).
  const headBtn = useRef<HTMLButtonElement>(null);
  // Image units per screen pixel: labels keep one size whatever the window size.
  const [unit, setUnit] = useState(1);

  const okSize = slice ? tileFieldsOk(size, overlap) : sizeOk(size);
  const okConf = within(conf, 0.05, 0.95);
  const okMerge = !slice || within(threshold, 0.3, 0.9);
  const okSettings = okSize && okConf && okMerge;
  const ranOf = (input: string): Ran => ({
    input,
    modelId: model!.id,
    slice,
    size,
    overlap,
    match,
    threshold,
    conf,
  });
  // UI-58 More: boxes of neighbouring tiles join by IoU or IoS (ADR-009 decision 3, b5 F27).
  const request = () => ({
    modelId: model!.id,
    conf,
    ...(slice
      ? {
          slice: {
            match,
            threshold,
            size,
            // Rust turns the share back into stride = size − overlap px (trainingSet.test).
            overlap: overlapShare(size, overlap),
          },
        }
      : { slice: null, imgsz: size }),
  });
  // One job at a time: a second prediction would race the first (and JOB_BUSY the others).
  const isVideo = media === "video";
  const canRun =
    !!model && !!(isVideo ? video : image) && !busy && vrun.preparing === null;

  // Runs only from the button, with this render's model and settings (H18).
  const runVideo = () => {
    const v = video;
    if (!model || !v || busy || !okSettings) return;
    showFrame(0);
    vrun.start({ ...request(), videoId: v.id }, ranOf(v.id));
  };
  const pickVideo = () => {
    setRejected(null);
    setPickError(null);
    void vrun.pick().then(
      (p) => {
        if (!p || p.kind === "stopped") return;
        if (p.kind === "rejected") {
          setRejected(ti.videoRejected);
        } else {
          set({ video: p.video });
          vrun.clear();
        }
      },
      (e: AppError) => setPickError(e),
    );
  };
  const run = () => {
    const img = image;
    if (!model || !img || busy || !okSettings) return;
    const ran = ranOf(img.id);
    setShown({ ran, outcome: null });
    predictor.predict({ ...request(), imageId: img.id }).then(
      (outcome) => setShown({ ran, outcome }),
      () => setShown(null),
    );
  };
  const open = (img: ProbeImage) => {
    if (busy) return;
    setRejected(null);
    setImage(img);
    setShown(null);
  };
  useEffect(() => {
    const el = svgRef.current;
    if (!el || !image) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width && r.height)
        setUnit(Math.max(image.width / r.width, image.height / r.height));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [image, busy]);
  const pickFile = () =>
    void probe.pick().then(
      (p) => {
        if (!p) return;
        if (p.kind === "rejected") {
          const why =
            p.reason === "SYMLINK" || p.reason === "NOT_FILE"
              ? ti.rejects[p.reason]
              : t.datasets.rejects[p.reason];
          setRejected(ti.rejected(why));
        } else {
          open(p.image);
        }
      },
      () => {},
    );

  // Jobs that run long hold the page; a prediction or an import only disables its buttons.
  if (busy === "training" || busy === "validation" || busy === "tiles") {
    const tiles = busy === "tiles";
    return (
      <div className={sets.page}>
        <PageHead>
          <h2>{t.shell.items.infer}</h2>
        </PageHead>
        <EmptyState
          icon="hourglass"
          title={ti.busy[busy]}
          text={ti.busyText}
          actions={
            <Button
              variant="primary"
              icon={tiles ? "layers" : "chart-line"}
              onClick={tiles ? onSeeSets : onSeeTraining}
            >
              {tiles ? ti.seeSets : ti.seeTraining}
            </Button>
          }
        />
      </div>
    );
  }
  if (!engineReady) {
    return (
      <div className={sets.page}>
        <PageHead>
          <h2>{t.shell.items.infer}</h2>
        </PageHead>
        <EmptyState
          icon="package"
          title={ti.engineTitle}
          text={ti.engineText}
          actions={
            <Button variant="primary" onClick={onNeedEngine}>
              {t.install.openComponents}
            </Button>
          }
        />
      </div>
    );
  }
  if (!model) {
    return (
      <div className={sets.page}>
        <PageHead>
          <h2>{t.shell.items.infer}</h2>
        </PageHead>
        <EmptyState
          icon="layers"
          title={ti.noModelTitle}
          text={noMine}
          actions={
            <>
              <ImportModel
                session={session}
                disabled={!!busy}
                onImported={(m) => set({ modelId: m.id, ...reset })}
              />
              {runs.length > 0 && (
                <Button onClick={onSeeTraining}>{ti.seeRuns}</Button>
              )}
            </>
          }
        />
      </div>
    );
  }

  const vr = isVideo && vrun.run?.ran.input === video?.id ? vrun.run : null;
  const vRunning = !!vr && !vr.outcome;
  const shown =
    !isVideo && view.shown?.ran.input === image?.id ? view.shown : null;
  const outcome = isVideo ? vr?.outcome : shown?.outcome;
  const ran = isVideo ? vr?.ran : shown?.ran;
  const done =
    !isVideo && outcome?.kind === "done" && "prediction" in outcome
      ? outcome.prediction
      : null;
  const failure =
    outcome?.kind === "failed"
      ? (() => {
          const b = failureBranch(outcome.failure);
          if (b) return t.models.reasons[b];
          const k = jobFailKey(outcome.failure.code);
          if (k === "memory")
            return ran?.slice ? ti.failMemoryTiled : ti.failMemory;
          if (k !== "data") return t.scores.failed[k];
          const reason = String(outcome.failure.reason);
          if (isVideo)
            return ["frame_count", "too_many_frames"].includes(reason)
              ? ti.videoBroken
              : ti.videoRejected;
          // The worker's image check: too many pixels, or a file it can't decode.
          return ti.rejected(
            reason === "image_too_large"
              ? t.datasets.rejects.TOO_LARGE
              : t.datasets.rejects.UNREADABLE,
          );
        })()
      : null;
  const frameBoxes = (k: number): Box[] =>
    (vr ? (vrun.frames.current[k] ?? []) : []).map(
      ([cls, c, x1, y1, x2, y2]) => ({ cls, conf: c, xyxy: [x1, y1, x2, y2] }),
    );
  // The worker drops boxes under Confidence; the screen shows what came.
  const boxes = isVideo ? frameBoxes(frame) : (done?.boxes ?? []);
  const counts = new Map<number, number>();
  for (const b of boxes) counts.set(b.cls, (counts.get(b.cls) ?? 0) + 1);
  const names = isVideo ? (vr?.names ?? []) : (done?.names ?? []);
  const name = (cls: number) => names[cls] ?? String(cls);
  const ms =
    done?.timing.run_secs !== undefined
      ? Math.round(done.timing.run_secs * 1000)
      : null;
  /** Save Result… (F26): the boxes as shown, in their class colors, on the original. */
  const saveShown = () => {
    if (!done || !image) return;
    const css = getComputedStyle(document.documentElement);
    const stem = image.originalName.replace(/\.[^.]+$/, "");
    setSaving(true);
    saveResult({
      imageId: image.id,
      name: ti.resultName(stem),
      boxes: done.boxes.map((b) => ({
        xyxy: b.xyxy,
        color: css.getPropertyValue(`--category-${(b.cls % 8) + 1}`).trim(),
      })),
    })
      .then((saved) => {
        if (saved) {
          toast({
            tone: "ok",
            title: ti.resultSaved,
            actions: [
              {
                label: windows ? t.runs.revealWin : t.runs.reveal,
                run: () => void revealResult(),
              },
            ],
          });
        }
      })
      .catch((e: AppError) =>
        toast({
          tone: "err",
          title: ti.resultFailed,
          text: errorMessage(e, t.errors),
        }),
      )
      .finally(() => setSaving(false));
  };
  const w = done?.width ?? image?.width ?? 1;
  const h = done?.height ?? image?.height ?? 1;
  const fpsOf = (v: ProbeVideo) =>
    (v.fps[0] / v.fps[1]).toFixed(2).replace(/\.?0+$/, "");
  const running = isVideo ? vRunning : imgRunning;
  if (!running && stopAsked) setStopAsked(false);
  const stopping =
    stopAsked || (monitorJob?.kind === "infer" && monitorJob.stopping);
  const file = isVideo ? video : image;
  // D11-03: the file stays while it is read (the run, or a video being prepared); Stop is on the stage.
  const lockMsg = running
    ? ti.lockedRun
    : isVideo && vrun.preparing !== null
      ? ti.lockedPrep
      : null;
  // Another job (adding photos, auto-label) only turns the button off, as before H29 (PM).
  const otherJob = !!busy && !lockMsg;
  const closeFile = () => {
    setRejected(null);
    setPickError(null);
    set(isVideo ? { video: null } : { image: null, shown: null });
    // D11-06: focus goes to the open button that takes the file button's place.
    requestAnimationFrame(() => headBtn.current?.focus());
  };
  // D11-01 the file button's menu, D11-04 the same on a right-click (its name on top).
  const fileMenu = async (context = false) => {
    const on = !lockMsg;
    const top = [
      ...(context && file
        ? [{ id: "name", text: midName(file.originalName), enabled: false }]
        : []),
      ...(lockMsg ? [{ id: "lock", text: lockMsg, enabled: false }] : []),
    ];
    const menu = await Menu.new({
      items: [
        ...top,
        ...(top.length ? [{ item: "Separator" as const }] : []),
        {
          id: "file",
          text: isVideo ? ti.openVideo : ti.openFile,
          accelerator: "CmdOrCtrl+O",
          enabled: on,
          action: isVideo ? pickVideo : pickFile,
        },
        ...(isVideo
          ? []
          : [
              {
                id: "dataset",
                text: ti.chooseImages,
                enabled: on,
                action: () => setChoosing(true),
              },
            ]),
        ...(context && !isVideo && done && image
          ? [
              {
                id: "save",
                text: ti.saveResult,
                enabled: on && !saving,
                action: saveShown,
              },
            ]
          : []),
        ...(file
          ? [
              { item: "Separator" as const },
              { id: "close", text: ti.close, enabled: on, action: closeFile },
            ]
          : []),
      ],
    });
    // D1 2: a pull-down drops under its button; a right-click opens at the pointer.
    const r = context ? null : headBtn.current?.getBoundingClientRect();
    await (r
      ? menu.popup(new LogicalPosition(r.left, r.bottom + 4))
      : menu.popup());
  };
  const onOpenKey = () => {
    if (choosing || probe.isPending || otherJob) return;
    // Locked: the menu under the button says why (D11-05).
    if (lockMsg) void fileMenu();
    else if (isVideo) pickVideo();
    else pickFile();
  };
  const hasResult = isVideo ? !!vr && vr.ready > frame : !!done;
  const finished = isVideo ? vr?.outcome?.kind === "done" : !!done;
  // D5 S4: a result on screen whose settings are no longer the fields'. Never hidden for it.
  const shows = isVideo ? !!vr && vr.ready > 0 : !!done;
  const diff =
    ran && shows && !running
      ? changed(ran, {
          modelId: model.id,
          slice,
          size,
          overlap,
          match,
          threshold,
          conf,
        })
      : null;
  const stale = !!diff?.any;
  const dot = (on: boolean | undefined) =>
    on && <i className={styles.dot} role="img" aria-label={ti.changedDot} />;
  const revert = () =>
    ran &&
    set({
      modelId: ran.modelId,
      slice: ran.slice,
      conf: ran.conf,
      ...(ran.slice
        ? {
            tileSize: ran.size,
            overlap: ran.overlap,
            match: ran.match,
            threshold: ran.threshold,
          }
        : { fullSize: ran.size }),
    });
  // H24: one image or one video frame past MAX_IMAGE_BOXES stops as "too many boxes"; what came stays.
  const tooMany = isVideo
    ? !!vr?.tooMany
    : !!done && done.boxes.length > MAX_IMAGE_BOXES;
  const nChanged = diff
    ? [diff.model, diff.mode, diff.size, diff.conf, diff.merge].filter(Boolean)
        .length
    : 0;
  // D9: wrong values keep Run on; it lands on the first one (a folded merge opens first).
  const go = () => {
    if (!okSettings) {
      if (!okMerge) set({ mergeOpen: true });
      requestAnimationFrame(() => focusFirstInvalid(asideRef.current));
      return;
    }
    if (isVideo) runVideo();
    else run();
  };
  const nBad =
    (slice
      ? Number(!tileOk(size, 1920)) +
        Number(tileOk(size, 1920) && !overlapOk(size, overlap))
      : Number(!okSize)) +
    Number(!okConf) +
    Number(!okMerge);
  // D6c: the run section says the values are wrong; the fields say which and how.
  const invalidLine = okSettings ? null : (
    <span className={ev.err}>{t.dialog.toFix(nBad)}</span>
  );
  const againBtn = (primary: boolean) => (
    <Button
      variant={primary ? "primary" : undefined}
      icon="play"
      disabled={!canRun}
      onClick={go}
    >
      {ti.runAgain}
    </Button>
  );
  const saveBtn = (primary: boolean) => (
    <Button
      variant={primary ? "primary" : undefined}
      icon="download"
      disabled={!done || !image || saving}
      onClick={saveShown}
    >
      {ti.saveResult}
    </Button>
  );
  const tileGood = tileOk(size, 1920);
  const overlapBad = tileGood && !overlapOk(size, overlap);
  const fit = slice && tileGood ? fitPx(size) : null;
  const ns = t.trainingSets.sheet;

  const stage = isVideo ? (
    vrun.preparing !== null ? (
      <div className={styles.canvas}>
        <div className={styles.busy} role="status">
          <Icon name="loader" size="sm" />
          {vrun.preparing > 0
            ? ti.converting(Math.round(vrun.preparing * 100))
            : ti.preparingCopy}
          <Button icon="stop" onClick={vrun.stopPreparing}>
            {t.scores.stop}
          </Button>
        </div>
      </div>
    ) : video ? (
      <VideoStage
        key={video.id}
        session={session}
        video={video}
        ready={vr?.ready ?? 0}
        running={vRunning}
        fps={vr?.fps ?? null}
        frame={frame}
        boxesAt={frameBoxes}
        name={name}
        onFrame={showFrame}
      />
    ) : (
      // D6b 1: nothing in the body before a file is in; the toolbar opens one.
      <div className={styles.canvas} />
    )
  ) : image ? (
    <div className={styles.canvas}>
      <svg
        ref={svgRef}
        className={styles.svg}
        viewBox={`0 0 ${w} ${h}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={image.originalName}
      >
        <image
          href={mediaUrl(session, image.id, { windows })}
          width={w}
          height={h}
        />
        {boxes.map((b, i) => {
          const [x1, y1, x2, y2] = b.xyxy;
          return (
            <g key={i} style={{ color: color(b.cls) }}>
              <rect
                x={x1}
                y={y1}
                width={x2 - x1}
                height={y2 - y1}
                className={styles.box}
              />
              <BoxTag x1={x1} y1={y1} label={name(b.cls)} unit={unit} />
            </g>
          );
        })}
      </svg>
    </div>
  ) : (
    <div className={styles.canvas} />
  );

  return (
    <div className={`${sets.page} ${styles.page}`}>
      <OpenKey onOpen={onOpenKey} />
      <PageHead>
        <h2>{t.shell.items.infer}</h2>
        <Segmented
          label={ti.media}
          value={media}
          // B4: the run's progress and Stop stay on its own tab.
          disabled={locked}
          onChange={(m) => {
            setRejected(null);
            setPickError(null);
            set({ media: m });
          }}
          options={[
            { value: "image", label: ti.mediaImage },
            { value: "video", label: ti.mediaVideo },
          ]}
        />
        <PageHeadGrow />
        {/* D6b 1: opening sits at the right end, before and after a file is in. */}
        {file ? (
          <Tooltip label={file.originalName}>
            <Button
              ref={headBtn}
              className={styles.fileBtn}
              icon={lockMsg ? "lock" : isVideo ? "film" : "image"}
              aria-label={ti.fileButton(file.originalName)}
              aria-haspopup="menu"
              aria-description={
                lockMsg
                  ? running
                    ? ti.lockedRunHint
                    : ti.lockedPrepHint
                  : undefined
              }
              // Locked stays pressable so the menu can say why (D11-03).
              disabled={otherJob || probe.isPending}
              onClick={() => void fileMenu()}
            >
              <span className={styles.fileName}>{file.originalName}</span>
              <Icon name="chevron-down" size="sm" />
            </Button>
          </Tooltip>
        ) : isVideo ? (
          <Button
            ref={headBtn}
            icon="film"
            disabled={vrun.preparing !== null || !!busy}
            onClick={pickVideo}
          >
            {ti.openVideo}
          </Button>
        ) : (
          <Button
            ref={headBtn}
            icon="scan-eye"
            aria-haspopup="menu"
            disabled={probe.isPending || !!busy}
            onClick={() => void fileMenu()}
          >
            {ti.openImage}
            <Icon name="chevron-down" size="sm" />
          </Button>
        )}
      </PageHead>
      {pickError && (
        <div className={styles.line}>
          <Note tone="warning">{errorMessage(pickError, t.errors)}</Note>
        </div>
      )}
      {rejected && (
        <div className={styles.line}>
          <Note tone="warning">{rejected}</Note>
        </div>
      )}
      <div className={styles.work}>
        <div
          className={styles.stage}
          onContextMenu={
            file
              ? (e) => {
                  e.preventDefault();
                  void fileMenu(true);
                }
              : undefined
          }
        >
          {isVideo && engine ? (
            <FfmpegGate
              engine={engine}
              engineInstall={engineInstall}
              downloads={downloads}
            >
              {stage}
            </FfmpegGate>
          ) : (
            stage
          )}
          {isVideo && video && vrun.preparing === null && (
            <div className={styles.status}>
              <span className={sets.num}>
                {ti.videoInfo(video.width, video.height, fpsOf(video))}
                {video.converted && ` · ${ti.convertedNote}`}
              </span>
            </div>
          )}
          {!isVideo && image && (
            <div className={styles.status}>
              <span className={sets.num}>
                {image.width} × {image.height} px
              </span>
            </div>
          )}
        </div>
        <aside ref={asideRef} className={styles.ires} aria-label={ti.settings}>
          <Group
            title={
              <>
                {ti.model}
                {dot(diff?.model)}
              </>
            }
          >
            {/* D9: the Trained Size line belongs to the model row. */}
            <Inset>
              <Caption>
                {al.trainedSize(model.imgsz)}
                {mine.length + partial.length === 0 && ` · ${ti.noMineShort}`}
              </Caption>
              <Select
                className={styles.fill}
                aria-label={ti.model}
                value={model.id}
                disabled={!!busy || locked}
                onChange={(e) => set({ modelId: e.target.value, ...reset })}
              >
                {mine.length + partial.length > 0 && (
                  <optgroup label={ti.mine}>
                    {[...mine, ...partial].map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {official.length > 0 && (
                  <optgroup label={ti.official}>
                    {official.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </Select>
            </Inset>
          </Group>
          {/* D9: one settings box, the mode its first row; locked with the frame's lock. */}
          <Group title={ti.settingsHead} locked={locked}>
            <Row label={t.evaluate.mode} changed={diff?.mode} off={locked}>
              <Segmented
                label={t.evaluate.mode}
                value={slice ? "tiled" : "full"}
                disabled={locked}
                options={[
                  { value: "full", label: al.full },
                  { value: "tiled", label: al.tiled },
                ]}
                onChange={(m) => set({ slice: m === "tiled" })}
              />
            </Row>
            {slice ? (
              <>
                <Row
                  label={t.terms.tileSize.name}
                  changed={diff?.size}
                  off={locked}
                  error={!tileGood && ns.tileBad(1920)}
                >
                  <NumberInput
                    label={t.terms.tileSize.name}
                    unit="px"
                    value={Number.isNaN(size) ? null : size}
                    min={320}
                    max={1920}
                    step={32}
                    invalid={!tileGood}
                    disabled={locked}
                    onChange={(v) => setSize({ size: v })}
                    onClear={() => setSize({ size: NaN })}
                  />
                </Row>
                <Row
                  label={t.terms.overlapPx.name}
                  off={locked}
                  error={overlapBad && ns.overlapBad(size)}
                >
                  <NumberInput
                    label={t.terms.overlapPx.name}
                    unit="px"
                    value={Number.isNaN(overlap) ? null : overlap}
                    min={0}
                    max={Number.isNaN(size) ? undefined : Math.floor(size / 2)}
                    step={32}
                    invalid={overlapBad}
                    disabled={locked}
                    onChange={(v) => setSize({ overlap: v })}
                    onClear={() => setSize({ overlap: NaN })}
                  />
                </Row>
                {fit !== null && fit !== overlap && (
                  <Inset>
                    <Button
                      variant="plain"
                      disabled={locked}
                      onClick={() => setSize({ overlap: fit })}
                    >
                      {ti.fitOverlap(fit)}
                    </Button>
                  </Inset>
                )}
              </>
            ) : (
              <Row
                label={<Term id="imageSize" />}
                changed={diff?.size}
                off={locked}
                error={!okSize && al.sizeBad}
              >
                <NumberInput
                  label={t.terms.imageSize.name}
                  unit="px"
                  value={Number.isNaN(size) ? null : size}
                  min={320}
                  max={1920}
                  step={32}
                  invalid={!okSize}
                  disabled={locked}
                  onChange={(v) => setSize({ size: v })}
                  onClear={() => setSize({ size: NaN })}
                />
              </Row>
            )}
            <Row
              label={<Term id="confidence" />}
              changed={diff?.conf}
              off={locked}
              error={!okConf && ti.confBad}
            >
              <NumberInput
                label={t.terms.confidence.name}
                value={Number.isNaN(conf) ? null : conf}
                min={0.05}
                max={0.95}
                step={0.05}
                invalid={!okConf}
                disabled={locked}
                onChange={(v) => set({ conf: Math.round(v * 100) / 100 })}
                onClear={() => set({ conf: NaN })}
              />
            </Row>
            {slice && (
              // D6c: folding only shows or hides, so it stays on while inference runs.
              <button
                type="button"
                className={styles.ghead}
                aria-expanded={view.mergeOpen}
                onClick={() => set({ mergeOpen: !view.mergeOpen })}
              >
                <span className={styles.gl}>
                  <Icon
                    name={view.mergeOpen ? "chevron-down" : "chevron-right"}
                    size="sm"
                  />
                  {ti.merge}
                  {dot(diff?.merge)}
                </span>
                {!view.mergeOpen &&
                  (okMerge ? (
                    <span className={`${sets.num} ${sets.muted}`}>
                      {match === "ios" ? "IoS" : "IoU"} {threshold.toFixed(2)}
                    </span>
                  ) : (
                    <span className={styles.bad}>
                      <Icon name="alert-circle" size="sm" />
                      {ti.mergeBadShort(
                        match === "ios" ? ti.mergeIos : ti.mergeIou,
                      )}
                    </span>
                  ))}
              </button>
            )}
            {slice && view.mergeOpen && (
              <>
                <Row sub label={ti.mergeBy} off={locked}>
                  <span className={styles.seg96}>
                    <Segmented
                      label={ti.mergeBy}
                      value={match}
                      disabled={locked}
                      onChange={(v) => set({ match: v })}
                      options={[
                        { value: "iou", label: "IoU" },
                        { value: "ios", label: "IoS" },
                      ]}
                    />
                  </span>
                </Row>
                <Row
                  sub
                  label={match === "ios" ? ti.mergeIos : ti.mergeIou}
                  off={locked}
                  error={!okMerge && ti.mergeBad}
                >
                  <NumberInput
                    label={match === "ios" ? ti.mergeIos : ti.mergeIou}
                    value={Number.isNaN(threshold) ? null : threshold}
                    min={0.3}
                    max={0.9}
                    step={0.05}
                    invalid={!okMerge}
                    disabled={locked}
                    onChange={(v) =>
                      set({ threshold: Math.round(v * 100) / 100 })
                    }
                    onClear={() => set({ threshold: NaN })}
                  />
                </Row>
              </>
            )}
          </Group>
          {/* D6: the result group shows only once there is a result or a run. */}
          {(hasResult || running) && (
            <div>
              <Heading>{ti.resultHead}</Heading>
              <table className={`${sets.tbl} ${styles.counts}`}>
                <thead>
                  <tr>
                    <th>{ti.colClass}</th>
                    <th className={sets.r}>
                      {isVideo ? ti.colFrame : ti.colCount}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {!hasResult ? (
                    <tr>
                      <td>
                        <Skeleton width={80} />
                      </td>
                      <td className={sets.r}>
                        <Skeleton width={20} />
                      </td>
                    </tr>
                  ) : (
                    [...counts]
                      .sort((a, b) => b[1] - a[1])
                      .map(([cls, n]) => (
                        <tr key={cls}>
                          <td>
                            <span className={styles.clsRow}>
                              <i
                                className={styles.sw}
                                style={{ background: color(cls) }}
                              />
                              <span className={styles.clsName}>
                                {name(cls)}
                              </span>
                            </span>
                          </td>
                          <td className={`${sets.r} ${sets.num}`}>{n}</td>
                        </tr>
                      ))
                  )}
                </tbody>
              </table>
            </div>
          )}
          {/* D3-16: progress and Stop live here only, not on the stage or the job chip. D6: the
              run, a stop, a failure and changed settings are said here and nowhere else. */}
          <div
            className={`${styles.runbar} ${failure && !running && !tooMany ? styles.runFail : ""}`}
          >
            {running ? (
              <>
                <div className={styles.runHead}>
                  <b role="status">
                    {stopping ? ti.stopping : ti.runningTitle}
                  </b>
                  {vr && vr.total > 0 && (
                    <span className={`${sets.muted} ${sets.num}`}>
                      {Math.floor(
                        (Math.min(vr.ready, vr.total) / vr.total) * 100,
                      )}
                      %
                    </span>
                  )}
                </div>
                <ProgressBar
                  value={vr && vr.total > 0 ? vr.ready : null}
                  max={vr?.total ?? 0}
                  label={ti.runningTitle}
                />
                {vr && vr.total > 0 && (
                  <span className={`${styles.small} ${sets.muted} ${sets.num}`}>
                    {ti.framesValue(vr.ready, vr.total)}
                    {vr.fps
                      ? ` · ${ti.runLeft(Math.max(1, Math.round((vr.total - vr.ready) / vr.fps)))}`
                      : ""}
                  </span>
                )}
                <div className={styles.runBtns}>
                  <Button
                    variant="danger"
                    icon="stop"
                    disabled={stopping}
                    onClick={() => setStopConfirm(true)}
                  >
                    {stopping ? t.notify.job.stopping : t.notify.job.stop}
                  </Button>
                  {stopConfirm && (
                    <StopConfirm
                      title={t.notify.job.ask(t.notify.job.names.infer)}
                      text={t.notify.job.kept.infer}
                      onKeep={() => setStopConfirm(false)}
                      onStop={() => {
                        setStopConfirm(false);
                        setStopAsked(true);
                        stopJob().catch(() => setStopAsked(false));
                      }}
                    />
                  )}
                </div>
              </>
            ) : tooMany ? (
              <>
                {/* D6 Q2: a stop, not a failure; what came stays, and so does Save Result…. */}
                <b className={styles.warnHead} role="status">
                  <Icon name="alert-triangle" size="sm" />
                  {ti.tooManyTitle}
                </b>
                <span className={`${styles.small} ${sets.muted} ${sets.num}`}>
                  {vr
                    ? `${ti.stoppedAt(vr.ready, vr.total)} · ${ti.tooManyText}`
                    : ti.tooManyText}
                </span>
                {invalidLine}
                <div className={styles.runBtns}>
                  {!isVideo && saveBtn(false)}
                  {againBtn(true)}
                </div>
              </>
            ) : failure ? (
              <>
                <b className={styles.failHead} role="alert">
                  <Icon name="alert-circle" size="sm" />
                  {ti.failedTitle}
                </b>
                <span className={styles.small}>{failure}</span>
                {invalidLine}
                <div className={styles.runBtns}>{againBtn(true)}</div>
              </>
            ) : outcome?.kind === "stopped" ? (
              <>
                <b role="status">{ti.stopped}</b>
                {vr && (
                  <span className={`${styles.small} ${sets.muted} ${sets.num}`}>
                    {ti.stoppedAt(vr.ready, vr.total)}
                  </span>
                )}
                {invalidLine}
                <div className={styles.runBtns}>{againBtn(true)}</div>
              </>
            ) : finished ? (
              <>
                {stale ? (
                  <span className={styles.staleRow}>
                    <b className={styles.small}>{ti.staleTitle(nChanged)}</b>
                    <Button variant="plain" icon="undo" onClick={revert}>
                      {ti.revert}
                    </Button>
                  </span>
                ) : (
                  <span className={`${styles.small} ${sets.num}`}>
                    {isVideo
                      ? ti.doneFrames(vr?.ready ?? 0)
                      : ms !== null
                        ? ti.doneTime(ms)
                        : ti.done}
                  </span>
                )}
                {invalidLine}
                <div className={styles.runBtns}>
                  {stale && againBtn(true)}
                  {!isVideo && saveBtn(!stale)}
                  {!stale && againBtn(isVideo)}
                </div>
              </>
            ) : (
              <>
                {invalidLine ??
                  (isVideo && video?.frames ? (
                    <span
                      className={`${styles.small} ${sets.muted} ${sets.num}`}
                    >
                      {ti.runIdleFrames(video.frames)}
                    </span>
                  ) : null)}
                <div className={styles.runBtns}>
                  <Button
                    variant="primary"
                    icon="play"
                    disabled={!canRun}
                    onClick={go}
                  >
                    {ti.run}
                  </Button>
                </div>
              </>
            )}
          </div>
        </aside>
      </div>
      {choosing && (
        <DatasetPicker
          session={session}
          dataset={dataset}
          onPick={(img) => {
            setChoosing(false);
            open(img);
          }}
          onClose={() => setChoosing(false)}
        />
      )}
    </div>
  );
}

/** UI-60: on the Video tab without FFmpeg, it is got right here; once it is in, `children`. */
function FfmpegGate({
  engine,
  engineInstall,
  downloads,
  children,
}: Readonly<{
  engine: EngineStatus;
  engineInstall: EngineInstall;
  downloads: Downloads;
  children: ReactNode;
}>) {
  const { t } = useI18n();
  const ti = t.inference;
  const { rows, components, loaded } = useComponentRows(
    engine,
    engineInstall,
    downloads,
  );
  const ffmpeg = components.find((c) => c.kind === "ffmpeg");
  const row = rows.find((r) => r.key === ffmpeg?.name);
  if (!loaded || !row || row.state === "ok") return children;
  const bytes = ffmpeg ? formatBytes(ffmpeg.bytes) : "";
  return (
    <EmptyState
      icon="film"
      title={ti.ffmpegTitle}
      text={ti.ffmpegText(bytes)}
      actions={
        row.state === "run" ? (
          <span className={styles.getRow}>
            <span className={styles.getBar}>
              {row.share === null ? (
                <Skeleton width="100%" />
              ) : (
                <ProgressBar value={row.share} max={1} label={row.name} />
              )}
            </span>
            <span className={`${styles.small} ${sets.muted}`}>{row.line}</span>
            <Button icon="close" onClick={row.cancel}>
              {t.video.cancel}
            </Button>
          </span>
        ) : row.state === "off" ? (
          <span className={sets.muted}>{t.install.comingSoon}</span>
        ) : (
          <span className={styles.getRow}>
            <Button variant="primary" icon="download" onClick={row.get}>
              {row.state === "err" ? t.install.retry : t.video.getFfmpeg}
            </Button>
            {row.state === "err" && (
              <span className={sets.problem} role="alert">
                {t.video.getFailed} · {row.error}
              </span>
            )}
          </span>
        )
      }
    />
  );
}

/** Picks an image of the dataset by its thumbnail; only its ID goes to Rust. */
function DatasetPicker({
  session,
  dataset,
  onPick,
  onClose,
}: Readonly<{
  session: string;
  dataset: Dataset;
  onPick: (img: ProbeImage) => void;
  onClose: () => void;
}>) {
  const { t } = useI18n();
  const { images } = useImages(session, dataset.id, "");
  const {
    ref: gridRef,
    from: drawFrom,
    to: drawTo,
    pad,
  } = useVirtualGrid(images.length);
  return (
    <Dialog
      size="md"
      title={t.inference.pickTitle}
      description={t.inference.pickDesc(dataset.name)}
      onClose={onClose}
      footer={<Button onClick={onClose}>{t.inference.cancel}</Button>}
    >
      {images.length === 0 ? (
        <span className={sets.muted}>{t.inference.noImages}</span>
      ) : (
        <div ref={gridRef} className={styles.pick}>
          {pad.before > 0 && (
            <div className={styles.spacer} style={{ height: pad.before }} />
          )}
          {images.slice(drawFrom, drawTo).map((img) => (
            <button
              key={img.id}
              data-id={img.id}
              type="button"
              className={styles.thumb}
              title={img.originalName}
              onClick={() =>
                onPick({
                  id: img.id,
                  width: img.width,
                  height: img.height,
                  originalName: img.originalName,
                })
              }
            >
              <img
                src={mediaUrl(session, img.id, { thumb: true, windows })}
                alt=""
                loading="lazy"
              />
              <span>{img.originalName}</span>
            </button>
          ))}
          {pad.after > 0 && (
            <div className={styles.spacer} style={{ height: pad.after }} />
          )}
        </div>
      )}
    </Dialog>
  );
}

/** A box's name chip (D4-3). */
function BoxTag({
  x1,
  y1,
  label,
  unit,
}: Readonly<{ x1: number; y1: number; label: string; unit: number }>) {
  const t = tagShape(x1, y1, label, unit);
  return (
    <g className={styles.tag}>
      <rect {...t.rect} />
      <circle {...t.dot} />
      <text {...t.text}>{label}</text>
    </g>
  );
}

/** D11-05: ⌘O / Ctrl+O while the inference page is on screen (not a menu bar item). */
function OpenKey({ onOpen }: Readonly<{ onOpen: () => void }>) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || !isOpenKey(e, !windows)) return;
      e.preventDefault();
      onOpen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onOpen]);
  return null;
}
