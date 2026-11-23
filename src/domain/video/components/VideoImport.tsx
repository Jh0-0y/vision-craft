import { useState } from "react";

import { useComponents } from "@/domain/components/queries/components";
import type { Dataset } from "@/domain/dataset/apis/dataset.dto";
import styles from "@/domain/dataset/components/Datasets.module.css";
import { useEngineStatus } from "@/domain/engine/queries/engine";
import type { VideoInfo } from "@/domain/video/apis/video.dto";
import type { VideoImport as Video } from "@/domain/video/queries/video";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Note, ProgressBar } from "@/shared/components/ui/Feedback";
import { Field, TextInput } from "@/shared/components/ui/Field";
import Icon from "@/shared/components/ui/Icon";
import Segmented from "@/shared/components/ui/Segmented";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { formatBytes } from "@/utils/bytes";
import { errorMessage } from "@/utils/errorMessage";
import { estimate, hms, interval } from "@/utils/video";

/** S04 / S04b / S18a-video sheets and the H04-style band while frames are extracted. */
export default function VideoImport({
  video,
  datasets,
  onOpenInstall,
}: Readonly<{
  video: Video;
  datasets: Dataset[];
  onOpenInstall: () => void;
}>) {
  const { t } = useI18n();
  const v = t.video;
  const { state } = video;
  const name = (id: string) => datasets.find((d) => d.id === id)?.name ?? "";
  const { engine } = useEngineStatus();
  const { components } = useComponents();
  const ffmpeg = components.find((c) => c.kind === "ffmpeg");
  const need = [
    (!engine?.installed || engine.updateNeeded) && v.engine,
    ffmpeg?.installed !== "yes" && t.install.ffmpeg,
  ].filter((m): m is string => !!m);
  // Statuses not loaded yet: both, as Rust only says which one it checked first.
  const missing = need.length ? need : [v.engine, t.install.ffmpeg];

  switch (state.step) {
    case "missing":
      return (
        <Dialog
          kind="alert"
          title={v.missingTitle(missing.length)}
          description={v.missingText}
          onClose={video.close}
          footer={
            <>
              <Button onClick={video.close}>{t.install.close}</Button>
              <Button
                variant="primary"
                icon="package"
                onClick={() => {
                  video.close();
                  onOpenInstall();
                }}
              >
                {t.install.toInstall}
              </Button>
            </>
          }
        >
          <ul className={styles.summary}>
            {missing.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </Dialog>
      );
    case "rejected": {
      const p = state.picked;
      return (
        <Dialog
          kind="alert"
          title={v.rejectedTitle(p.originalName)}
          description={v.rejectedText}
          onClose={video.close}
          footer={<Button onClick={video.close}>{t.install.close}</Button>}
        >
          <p className={styles.muted}>
            {p.path} · {formatBytes(p.bytes)}
          </p>
        </Dialog>
      );
    }
    case "picked":
      return (
        <Interval
          info={state.info}
          dataset={name(state.datasetId)}
          onStart={video.start}
          onClose={video.close}
        />
      );
    case "running": {
      const p = state.progress;
      return (
        <div className={`${styles.progress} ${styles.running}`} role="status">
          <Icon name="film" size="lg" />
          <div className={styles.progressText}>
            <b>{v.importing(name(state.datasetId))}</b>
            <span>{p ? v.progress(p.done, p.total, p.saved) : v.starting}</span>
          </div>
          <ProgressBar
            value={p?.done ?? 0}
            max={p?.total ?? state.info.frames}
            label={v.importing(name(state.datasetId))}
          />
          <Button onClick={video.stop}>{v.stop}</Button>
        </div>
      );
    }
    case "finished": {
      const o = state.outcome;
      const ok = o?.kind === "done";
      return (
        <div className={styles.progress} role="status">
          <Icon name={ok ? "check-circle" : "alert-circle"} size="md" />
          <div className={styles.progressText}>
            <b>
              {state.error
                ? errorMessage(state.error, t.errors)
                : o?.kind === "done"
                  ? v.done(o.images)
                  : o?.kind === "stopped"
                    ? v.stopped
                    : v.failed}
            </b>
          </div>
          <Button onClick={video.close}>{t.errors.dismiss}</Button>
        </div>
      );
    }
    default:
      return null;
  }
}

/** S04: pick every frame or one in N; shows the count, size and free space. */
function Interval({
  info,
  dataset,
  onStart,
  onClose,
}: Readonly<{
  info: VideoInfo;
  dataset: string;
  onStart: (every: number) => void;
  onClose: () => void;
}>) {
  const { t } = useI18n();
  const v = t.video;
  // Every frame by default (ADR-004 decision 3).
  const [mode, setMode] = useState<"all" | "every">("all");
  const [n, setN] = useState(10);
  const { every, ok } = interval(mode, n, info.frames);
  const e = estimate(info, every);
  const [h, m, s] = hms(info.duration);

  return (
    <Dialog
      title={v.title}
      description={v.into(dataset)}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{v.cancel}</Button>
          <Button
            variant="primary"
            disabled={!e.fits || !ok}
            onClick={() => onStart(every)}
          >
            {v.start(e.count)}
          </Button>
        </>
      }
    >
      <dl className={styles.summary}>
        <dt>{v.file}</dt>
        <dd>{info.originalName}</dd>
        <dt>{v.info}</dt>
        <dd>
          {v.infoLine(info.width, info.height, info.fps, h, m, s, info.frames)}
        </dd>
      </dl>
      <Field label={v.interval} group>
        <Segmented
          label={v.interval}
          value={mode}
          onChange={setMode}
          options={[
            { value: "all", label: v.all(info.frames) },
            { value: "every", label: v.everyOption },
          ]}
        />
      </Field>
      {mode === "every" && (
        <Field label={v.everyLabel}>
          <TextInput
            type="number"
            min={1}
            max={info.frames}
            step={1}
            value={n}
            aria-invalid={!ok}
            onChange={(ev) => setN(Number(ev.target.value))}
          />
          {!ok && (
            <span className={styles.problem} role="alert">
              {v.everyBad(info.frames)}
            </span>
          )}
        </Field>
      )}
      <ul className={styles.summary}>
        <li>
          <b>{v.count(e.count)}</b> {v.countLabel}
        </li>
        <li>
          <b>{formatBytes(e.bytes)}</b> {v.sizeLabel}
        </li>
        <li>
          <b>{formatBytes(info.free)}</b> {v.freeLabel}
        </li>
      </ul>
      {!e.fits && <Note tone="warning">{v.noSpace}</Note>}
      {e.fits && mode === "all" && <Note tone="warning">{v.allWarn}</Note>}
      <p className={styles.muted}>{v.note}</p>
    </Dialog>
  );
}
