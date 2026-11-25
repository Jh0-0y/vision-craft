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
import {
  Checkbox,
  Field,
  Select,
  TextInput,
} from "@/shared/components/ui/Field";
import Icon from "@/shared/components/ui/Icon";
import useNotifyOnce from "@/shared/hooks/useNotifyOnce";
import Segmented from "@/shared/components/ui/Segmented";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { formatBytes } from "@/utils/bytes";
import { errorMessage } from "@/utils/errorMessage";
import {
  type ExtractOptions,
  type ExtractForm,
  clock,
  defaultForm,
  estimate,
  extractOf,
} from "@/utils/video";

/** S04 / S04b / S18a-video sheets and the H04-style band while frames are extracted. */
export default function VideoImport({
  video,
  datasets,
  onOpenInstall,
  onAutolabel,
}: Readonly<{
  video: Video;
  datasets: Dataset[];
  onOpenInstall: () => void;
  /** "Auto-label Unlabeled" on the end band (prototype toast). */
  onAutolabel: (datasetId: string) => void;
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
  useNotifyOnce(
    state.step === "finished" ? state : null,
    () => {
      const o = state.step === "finished" ? state.outcome : null;
      const error = state.step === "finished" ? state.error : null;
      return {
        tone:
          o?.kind === "done" ? "ok" : o?.kind === "stopped" ? "info" : "err",
        icon: "film",
        title: error
          ? errorMessage(error, t.errors)
          : o?.kind === "done"
            ? v.done(o.images)
            : o?.kind === "stopped"
              ? v.stopped
              : v.failed,
        text:
          state.step === "finished" && state.datasetId
            ? name(state.datasetId)
            : undefined,
      };
    },
    { toast: false },
  );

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
        <Options
          info={state.info}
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
            <span>
              {p
                ? v.progress(p.done, p.total, p.saved) +
                  (p.skipped ? v.progressSkipped(p.skipped) : "")
                : v.starting}
            </span>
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
            {o?.kind === "done" && o.skipped > 0 && (
              <span>{v.doneSkipped(o.skipped)}</span>
            )}
          </div>
          {o?.kind === "done" && o.images > 0 && state.datasetId && (
            <Button
              icon="sparkles"
              onClick={() => {
                onAutolabel(state.datasetId!);
                video.close();
              }}
            >
              {t.autolabel.openUnlabeled}
            </Button>
          )}
          <Button onClick={video.close}>{t.errors.dismiss}</Button>
        </div>
      );
    }
    default:
      return null;
  }
}

/** S04 (prototype `importVideo`): range, frames per second, max frames and similar-frame
 * skipping (ADR-011 decision 8), with the count, size and free space. */
function Options({
  info,
  onStart,
  onClose,
}: Readonly<{
  info: VideoInfo;
  onStart: (extract: ExtractOptions) => void;
  onClose: () => void;
}>) {
  const { t } = useI18n();
  const v = t.video;
  const [form, setForm] = useState<ExtractForm>(() => defaultForm(info));
  const set = (p: Partial<ExtractForm>) => setForm((f) => ({ ...f, ...p }));
  const { extract, count, ok, capped } = extractOf(info, form);
  const [start, end] = extract.range;
  const e = estimate(info, extract.every, Math.max(0, end - start));
  const upTo = form.similar !== null;
  const maxOk = Number.isInteger(form.max) && form.max >= 1;
  // `ok` fails only on the range or the max.
  const rangeOk = ok || !maxOk;
  const length = Math.max(0, Math.ceil(info.duration));
  const pct = (frame: number) => `${(frame / info.frames) * 100}%`;
  // Up to 60 ticks where frames are taken (prototype `.pick`).
  const ticks = ok
    ? Array.from(
        { length: Math.min(60, count) },
        (_, k) =>
          start + Math.floor((k * count) / Math.min(60, count)) * extract.every,
      )
    : [];

  return (
    <Dialog
      title={v.sheetTitle}
      description={v.sheetInfo(
        info.originalName,
        clock(info.duration),
        info.fps,
        info.width,
        info.height,
        info.frames,
      )}
      onClose={onClose}
      footer={
        <>
          <span className={styles.grow}>{formatBytes(e.bytes)}</span>
          <Button onClick={onClose}>{v.cancel}</Button>
          <Button
            variant="primary"
            disabled={!e.fits || !ok}
            onClick={() => onStart(extract)}
          >
            {v.addFrames(count, upTo)}
          </Button>
        </>
      }
    >
      <Field label={v.range} group>
        <div className={styles.timeline} aria-hidden>
          {ok && (
            <span
              className={styles.timelineRange}
              style={{ left: pct(start), width: pct(end - start) }}
            />
          )}
          {ticks.map((f) => (
            <span
              key={f}
              className={styles.timelinePick}
              style={{ left: pct(f) }}
            />
          ))}
        </div>
        <div className={styles.rangeRow}>
          <label className={styles.rangeField}>
            <span className={styles.muted}>{v.rangeStart}</span>
            <TextInput
              type="number"
              min={0}
              max={length}
              value={form.start}
              aria-invalid={!rangeOk}
              onChange={(ev) => set({ start: ev.target.valueAsNumber })}
            />
            <span className={styles.muted}>
              {v.seconds(clock(form.start || 0))}
            </span>
          </label>
          <label className={styles.rangeField}>
            <span className={styles.muted}>{v.rangeEnd}</span>
            <TextInput
              type="number"
              min={0}
              max={length}
              value={form.end}
              aria-invalid={!rangeOk}
              onChange={(ev) => set({ end: ev.target.valueAsNumber })}
            />
            <span className={styles.muted}>
              {v.seconds(clock(form.end || 0))}
            </span>
          </label>
        </div>
        {!rangeOk && (
          <span className={styles.problem} role="alert">
            {v.rangeBad}
          </span>
        )}
      </Field>
      <div className={styles.grid2}>
        <Field label={v.rate}>
          <Select
            value={String(form.rate)}
            onChange={(ev) =>
              set({
                rate:
                  ev.target.value === "all" ? "all" : Number(ev.target.value),
              })
            }
          >
            {RATES.map((r) => (
              <option key={r} value={r}>
                {v.rateOption(r)}
              </option>
            ))}
            <option value="all">{v.rateAll(info.fps)}</option>
          </Select>
        </Field>
        <Field label={v.maxFrames}>
          <TextInput
            type="number"
            min={1}
            step={1}
            value={form.max}
            aria-invalid={!maxOk}
            onChange={(ev) => set({ max: ev.target.valueAsNumber })}
          />
          {!maxOk && (
            <span className={styles.problem} role="alert">
              {v.maxBad}
            </span>
          )}
        </Field>
      </div>
      <div className={styles.similar}>
        <Checkbox
          label={v.similar}
          checked={form.similar !== null}
          onChange={(ev) => set({ similar: ev.target.checked ? "mid" : null })}
        />
        <span className={styles.muted}>{v.similarHelp}</span>
        {form.similar && (
          <Segmented
            label={v.similarLevel}
            value={form.similar}
            onChange={(similar) => set({ similar })}
            options={[
              { value: "low", label: v.similarLow },
              { value: "mid", label: v.similarMid },
              { value: "high", label: v.similarHigh },
            ]}
          />
        )}
      </div>
      <div className={styles.estimate}>
        <Icon name="images" />
        <div className={styles.grow}>
          <b>{v.estimate(count, upTo)}</b>
          {ok && (
            <div className={styles.muted}>
              {v.estimateLine(clock((end - start) / info.fps), extract.every)}
              {capped && ` ${v.estimateCapped}`}
              {upTo && ` ${v.estimateSimilar}`}
            </div>
          )}
        </div>
      </div>
      <ul className={styles.summary}>
        <li>
          <b>{formatBytes(e.bytes)}</b> {v.sizeLabel}
        </li>
        <li>
          <b>{formatBytes(info.free)}</b> {v.freeLabel}
        </li>
      </ul>
      {!e.fits && <Note tone="warning">{v.noSpace}</Note>}
      {e.fits && form.rate === "all" && !upTo && (
        <Note tone="warning">{v.allWarn}</Note>
      )}
      <p className={styles.muted}>{v.sourceNote}</p>
    </Dialog>
  );
}

/** Frames per second S04 offers besides every frame (prototype `#v-fps`). */
const RATES = [0.5, 1, 2, 5];
