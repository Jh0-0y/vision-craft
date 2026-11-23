import { useEffect, useRef, useState } from "react";

import styles from "@/domain/inference/components/Inference.module.css";
import sets from "@/domain/training/components/TrainingSets.module.css";
import type { Dataset } from "@/domain/dataset/apis/dataset.dto";
import { useImages } from "@/domain/dataset/queries/dataset";
import type {
  Box,
  ProbeImage,
  ProbeVideo,
} from "@/domain/inference/apis/inference.dto";
import VideoStage from "@/domain/inference/components/VideoStage";
import {
  type Inference,
  usePickProbe,
} from "@/domain/inference/queries/inference";
import ImportModel from "@/domain/model_import/components/ImportModel";
import type { Model } from "@/domain/training/apis/run.dto";
import type { Match } from "@/domain/validation/apis/validation.dto";
import { stopJob } from "@/domain/training/apis/training";
import { useModels, useRuns } from "@/domain/training/queries/run";
import type { BusyJob } from "@/utils/trainingRun";
import { useTrainingSets } from "@/domain/training/queries/training";
import Button, { IconButton } from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Checkbox, Select, TextInput } from "@/shared/components/ui/Field";
import { EmptyState, Note } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import Segmented from "@/shared/components/ui/Segmented";
import type { AppError } from "@/shared/api/common.dto";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { mediaUrl } from "@/utils/media";
import { errorMessage } from "@/utils/errorMessage";
import { failureBranch, jobFailKey } from "@/utils/modelReject";
import { confOk, shortName, sliceThresholdOk } from "@/utils/scores";

import { Menu } from "@tauri-apps/api/menu";

const windows = navigator.userAgent.includes("Windows");
const color = (cls: number) => `var(--category-${(cls % 8) + 1})`;

/** F6 inference test (S15 image, S16 video): pick a model and a file, see the boxes. */
export default function InferencePage({
  session,
  dataset,
  engineReady,
  inference,
  busy,
  onNeedEngine,
  onOpenInstall,
  onSeeTraining,
  onSeeSets,
}: Readonly<{
  session: string;
  dataset: Dataset;
  engineReady: boolean;
  /** Lives above the tabs (`useInference`). */
  inference: Inference;
  /** The app-wide job (this page's own prediction too). */
  busy: BusyJob | null;
  onNeedEngine: () => void;
  /** S18a: ffmpeg is missing for a video. */
  onOpenInstall: () => void;
  onSeeTraining: () => void;
  onSeeSets: () => void;
}>) {
  const { t, locale } = useI18n();
  const ti = t.inference;
  const models = useModels(session);
  const { runs } = useRuns(session);
  const { all } = useTrainingSets(session, dataset.id);
  const probe = usePickProbe();
  const { predictor, view, set, video: vrun } = inference;
  const { modelId, media, image, video, slice, match, threshold, shown } = view;
  const setModelId = (id: string) => set({ modelId: id });
  const setImage = (img: ProbeImage | null) => set({ image: img });
  const setSlice = (on: boolean) => set({ slice: on });
  const setMatch = (m: Match) => set({ match: m });
  const setThreshold = (v: number) => set({ threshold: v });
  const setShown = (v: typeof shown) => set({ shown: v });
  // "My models" are finished runs' best models (handoff 6); imported ones are all usable.
  const usable = models.filter(
    (m) =>
      m.source === "imported" ||
      (m.kind === "best" &&
        runs.some((r) => r.id === m.runId && r.state === "done")),
  );
  const model = usable.find((m) => m.id === modelId) ?? usable[0];
  const [adv, setAdv] = useState(false);
  const [conf, setConf] = useState(0.25);
  const [hidden, setHidden] = useState<number[]>([]);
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
  // Image units per screen pixel: labels keep one size whatever the window size.
  const [unit, setUnit] = useState(1);

  const when = (ms: number) =>
    new Date(ms).toLocaleString(locale, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  const label = (m: Model) =>
    m.source === "imported"
      ? `${shortName(m.originalName ?? "")} · ${t.models.imported}`
      : ti.modelOption(
          when(m.createdAt),
          all.find((s) => s.set.id === m.setId)?.set.name ?? m.kind,
        );
  const okThreshold = sliceThresholdOk(threshold);
  const keyOf = (imageId: string | undefined) =>
    JSON.stringify([model?.id, imageId, slice && [match, threshold]]);
  // One job at a time: a second prediction would race the first (and JOB_BUSY the others).
  const isVideo = media === "video";
  const canRun =
    !!model &&
    !!(isVideo ? video : image) &&
    !busy &&
    vrun.preparing === null &&
    (!slice || okThreshold);

  const runVideo = (v: ProbeVideo | null = video) => {
    if (!model || !v || busy || (slice && !okThreshold)) return;
    setHidden([]);
    showFrame(0);
    vrun.start(
      {
        modelId: model.id,
        videoId: v.id,
        slice: slice ? { match, threshold } : null,
      },
      keyOf(v.id),
    );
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
          runVideo(p.video);
        }
      },
      (e: AppError) => setPickError(e),
    );
  };
  const run = (img: ProbeImage | null = image) => {
    if (!model || !img || busy || (slice && !okThreshold)) return;
    setHidden([]);
    const key = keyOf(img.id);
    predictor
      .predict({
        modelId: model.id,
        imageId: img.id,
        slice: slice ? { match, threshold } : null,
      })
      .then(
        (outcome) => setShown({ key, outcome }),
        () => setShown(null),
      );
  };
  const open = (img: ProbeImage) => {
    if (busy) return;
    setRejected(null);
    setImage(img);
    setShown(null);
    run(img);
  };
  const openMenu = async () => {
    const menu = await Menu.new({
      items: [
        { id: "file", text: ti.fromFile, action: pickFile },
        {
          id: "dataset",
          text: ti.fromDataset,
          action: () => setChoosing(true),
        },
      ],
    });
    await menu.popup();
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
        <EmptyState
          icon="hourglass"
          title={ti.busy[busy]}
          text={busy === "training" ? ti.busyText : ti.busyOtherText}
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
        <EmptyState
          icon="package"
          title={t.errors.ENGINE_MISSING}
          actions={
            <Button variant="primary" onClick={onNeedEngine}>
              {t.install.nav}
            </Button>
          }
        />
      </div>
    );
  }
  if (!model) {
    return (
      <div className={sets.page}>
        <EmptyState
          icon="scan-eye"
          title={ti.noModelTitle}
          text={ti.noModelText}
          actions={
            <ImportModel
              session={session}
              disabled={!!busy}
              onImported={(m) => setModelId(m.id)}
            />
          }
        />
      </div>
    );
  }

  const vr = isVideo && vrun.run?.key === keyOf(video?.id) ? vrun.run : null;
  const vRunning = !!vr && !vr.outcome;
  const outcome = isVideo
    ? vr?.outcome
    : shown?.key === keyOf(image?.id)
      ? shown.outcome
      : null;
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
  const minConf = confOk(conf) ? conf : 0.25;
  const frameBoxes = (k: number): Box[] =>
    (vr ? (vrun.frames.current[k] ?? []) : []).map(
      ([cls, c, x1, y1, x2, y2]) => ({ cls, conf: c, xyxy: [x1, y1, x2, y2] }),
    );
  const boxes = (isVideo ? frameBoxes(frame) : (done?.boxes ?? [])).filter(
    (b) => b.conf >= minConf,
  );
  const visible = boxes.filter((b) => !hidden.includes(b.cls));
  const counts = new Map<number, number>();
  for (const b of boxes) counts.set(b.cls, (counts.get(b.cls) ?? 0) + 1);
  const names = isVideo ? (vr?.names ?? []) : (done?.names ?? []);
  const name = (cls: number) => names[cls] ?? String(cls);
  const sliceUsed = done?.settings.slice as
    { tile: number; stride: number } | null | undefined;
  const ms =
    done?.timing.run_secs !== undefined
      ? Math.round(done.timing.run_secs * 1000)
      : null;
  const w = done?.width ?? image?.width ?? 1;
  const h = done?.height ?? image?.height ?? 1;
  const fpsOf = (v: ProbeVideo) =>
    (v.fps[0] / v.fps[1]).toFixed(2).replace(/\.?0+$/, "");
  const font = 12 * unit;

  return (
    <div className={sets.page}>
      <div className={styles.itool}>
        <Segmented
          label={ti.media}
          value={media}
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
        <Select
          className={styles.model}
          aria-label={ti.model}
          value={model.id}
          // Changing what keys the run hides its progress and stop (PM H-3 3).
          disabled={!!busy}
          onChange={(e) => setModelId(e.target.value)}
        >
          {usable.map((m) => (
            <option key={m.id} value={m.id}>
              {label(m)}
            </option>
          ))}
        </Select>
        <Checkbox
          label={ti.slice}
          checked={slice}
          disabled={!!busy}
          onChange={(e) => setSlice(e.target.checked)}
        />
        {slice && (
          // Icon only: with its label the toolbar wraps at 1024 px (designer review 5-1).
          <IconButton
            icon="sliders"
            label={ti.advanced}
            aria-expanded={adv}
            onClick={() => setAdv((v) => !v)}
          />
        )}
        <span className={sets.sp} />
        <label className={styles.conf}>
          <span>{ti.conf}</span>
          <TextInput
            type="number"
            min={0.25}
            max={1}
            step={0.05}
            value={Number.isNaN(conf) ? "" : conf}
            aria-invalid={!confOk(conf)}
            onChange={(e) =>
              setConf(e.target.value === "" ? NaN : Number(e.target.value))
            }
          />
        </label>
        {isVideo ? (
          <Button
            icon="folder-open"
            disabled={vrun.preparing !== null || !!busy}
            onClick={pickVideo}
          >
            {ti.openFile}
          </Button>
        ) : (
          <Button
            icon="folder-open"
            aria-haspopup="menu"
            disabled={probe.isPending || !!busy}
            onClick={() => void openMenu()}
          >
            {ti.openImage}
            <Icon name="chevron-down" size="sm" />
          </Button>
        )}
        <Button
          variant="primary"
          icon="play"
          disabled={!canRun}
          onClick={() => (isVideo ? runVideo() : run())}
        >
          {ti.run}
        </Button>
      </div>
      {slice && adv && (
        <div className={styles.adv}>
          <label className={styles.conf}>
            <span>{t.scores.match}</span>
            <Select
              value={match}
              disabled={!!busy}
              onChange={(e) => setMatch(e.target.value as Match)}
            >
              <option value="ios">IoS</option>
              <option value="iou">IoU</option>
            </Select>
          </label>
          <label className={styles.conf}>
            <span>{t.scores.threshold}</span>
            <TextInput
              type="number"
              min={0.1}
              max={0.9}
              step={0.05}
              value={Number.isNaN(threshold) ? "" : threshold}
              disabled={!!busy}
              aria-invalid={!okThreshold}
              onChange={(e) =>
                setThreshold(
                  e.target.value === "" ? NaN : Number(e.target.value),
                )
              }
            />
          </label>
          {!okThreshold && (
            <span className={sets.problem} role="alert">
              {t.scores.thresholdBad}
            </span>
          )}
        </div>
      )}
      {!confOk(conf) && (
        <span className={`${sets.problem} ${styles.line}`} role="alert">
          {ti.confBad}
        </span>
      )}
      {pickError && (
        <div className={styles.line}>
          <Note tone="warning">
            {errorMessage(pickError, t.errors)}{" "}
            {pickError.code === "FFMPEG_MISSING" && (
              <Button variant="plain" onClick={onOpenInstall}>
                {t.install.nav}
              </Button>
            )}
          </Note>
        </div>
      )}
      {rejected && (
        <div className={styles.line}>
          <Note tone="warning">{rejected}</Note>
        </div>
      )}
      {failure && (
        <div className={styles.line}>
          <Note tone="danger">{failure}</Note>
        </div>
      )}
      {vr?.tooMany ? (
        <div className={styles.line}>
          <Note tone="warning">{ti.tooManyBoxes}</Note>
        </div>
      ) : (
        outcome?.kind === "stopped" && (
          <div className={styles.line}>
            <Note>{ti.stopped}</Note>
          </div>
        )
      )}
      <div className={styles.work}>
        <div className={styles.stage}>
          {isVideo && vrun.preparing !== null ? (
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
          ) : isVideo && video ? (
            <VideoStage
              key={video.id}
              session={session}
              video={video}
              ready={vr?.ready ?? 0}
              running={vRunning}
              fps={vr?.fps ?? null}
              slice={slice}
              frame={frame}
              boxesAt={(k) =>
                frameBoxes(k).filter(
                  (b) => b.conf >= minConf && !hidden.includes(b.cls),
                )
              }
              name={name}
              onFrame={showFrame}
              onStop={() => void stopJob()}
            />
          ) : isVideo ? (
            <EmptyState
              icon="film"
              title={ti.videoEmptyTitle}
              text={ti.videoEmptyText}
              actions={
                <Button
                  variant="primary"
                  icon="folder-open"
                  disabled={!!busy}
                  onClick={pickVideo}
                >
                  {ti.openFile}
                </Button>
              }
            />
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
                {visible.map((b, i) => {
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
                      <text
                        x={x1}
                        y={Math.max(font, y1 - font * 0.3)}
                        fontSize={font}
                        className={styles.tag}
                      >
                        {`${name(b.cls)} ${b.conf.toFixed(2)}`}
                      </text>
                    </g>
                  );
                })}
              </svg>
              {predictor.isPending && (
                <div className={styles.busy} role="status">
                  <Icon name="loader" size="sm" />
                  {ti.running}
                  {slice && (
                    <Button icon="stop" onClick={() => void stopJob()}>
                      {t.scores.stop}
                    </Button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <EmptyState
              icon="scan-eye"
              title={ti.emptyTitle}
              text={ti.emptyText}
              actions={
                <Button
                  variant="primary"
                  icon="folder-open"
                  disabled={probe.isPending || !!busy}
                  onClick={pickFile}
                >
                  {ti.openFile}
                </Button>
              }
            />
          )}
          {isVideo && video && vrun.preparing === null && (
            <div className={styles.status}>
              <span className={sets.num}>
                {video.originalName} ·{" "}
                {ti.videoInfo(video.width, video.height, fpsOf(video))}
                {video.converted && ` · ${ti.convertedNote}`}
              </span>
            </div>
          )}
          {!isVideo && image && (
            <div className={styles.status}>
              <span className={sets.num}>
                {image.originalName} · {image.width} × {image.height} px
              </span>
              <span className={sets.sp} />
              {done && ms !== null && (
                <span className={sets.num}>{ti.timeValue(ms)}</span>
              )}
            </div>
          )}
        </div>
        <aside className={styles.ires} aria-label={ti.results}>
          <div className={styles.secH}>
            <span>{ti.results}</span>
            <span className={sets.num}>
              {isVideo
                ? vr && vr.ready > frame
                  ? visible.length
                  : ""
                : predictor.isPending
                  ? "…"
                  : done
                    ? visible.length
                    : ""}
            </span>
          </div>
          {[...counts].map(([cls, n]) => (
            <Checkbox
              key={cls}
              className={styles.cls}
              checked={!hidden.includes(cls)}
              onChange={(e) =>
                setHidden((xs) =>
                  e.target.checked ? xs.filter((x) => x !== cls) : [...xs, cls],
                )
              }
              label={
                <span className={styles.clsRow}>
                  <i className={styles.sw} style={{ background: color(cls) }} />
                  <span className={styles.clsName}>{name(cls)}</span>
                  <span className={`${sets.num} ${sets.muted}`}>{n}</span>
                </span>
              }
            />
          ))}
          <div className={styles.list}>
            {visible
              .slice()
              .sort((a, b) => b.conf - a.conf)
              .map((b, i) => (
                <div key={i} className={styles.r}>
                  <i
                    className={styles.sw}
                    style={{ background: color(b.cls) }}
                  />
                  <span className={styles.clsName}>{name(b.cls)}</span>
                  <span className={sets.num}>{b.conf.toFixed(2)}</span>
                </div>
              ))}
          </div>
          <div className={styles.secH}>
            <span>{isVideo ? ti.framesReady : ti.time}</span>
          </div>
          <span className={styles.small}>
            {isVideo
              ? vr && ti.framesValue(vr.ready, video?.frames ?? vr.total)
              : predictor.isPending
                ? "…"
                : done &&
                  `${ms !== null ? ti.timeValue(ms) : ""} · ${
                    sliceUsed
                      ? ti.tilesValue(
                          done.tiles,
                          sliceUsed.tile,
                          sliceUsed.stride,
                        )
                      : ti.plainValue
                  }`}
          </span>
          <span className={`${styles.small} ${sets.muted}`}>
            {ti.shownAbove(minConf.toFixed(2))}
          </span>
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
  return (
    <Dialog
      width={640}
      title={t.inference.pickTitle}
      description={t.inference.pickDesc(dataset.name)}
      onClose={onClose}
      footer={<Button onClick={onClose}>{t.inference.cancel}</Button>}
    >
      {images.length === 0 ? (
        <span className={sets.muted}>{t.inference.noImages}</span>
      ) : (
        <div className={styles.pick}>
          {images.map((img) => (
            <button
              key={img.id}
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
        </div>
      )}
    </Dialog>
  );
}
