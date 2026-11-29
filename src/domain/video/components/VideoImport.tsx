import { useEffect, useRef, useState } from "react";

import {
  type ComponentRow,
  type Downloads,
  type EngineInstall,
  useComponentRows,
} from "@/domain/components/queries/componentRows";
import styles from "@/domain/dataset/components/Datasets.module.css";
import type { EngineStatus } from "@/domain/engine/apis/engine.dto";
import type { VideoInfo } from "@/domain/video/apis/video.dto";
import type { VideoImport as Video } from "@/domain/video/queries/video";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Band, Group, Inset, Row } from "@/shared/components/ui/DialogParts";
import { Note, ProgressBar, Skeleton } from "@/shared/components/ui/Feedback";
import { Checkbox, NumberInput, TextInput } from "@/shared/components/ui/Field";
import Icon from "@/shared/components/ui/Icon";
import Segmented from "@/shared/components/ui/Segmented";
import useNotifyOnce from "@/shared/hooks/useNotifyOnce";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { formatBytes } from "@/utils/bytes";
import { errorMessage } from "@/utils/errorMessage";
import {
  type ExtractForm,
  type ExtractOptions,
  type Similar,
  clock,
  defaultForm,
  estimate,
  extractOf,
  hhmmss,
  parseClock,
} from "@/utils/video";

/** UI-12 · 13 sheets: reading, can't open, options, and components still needed. */
export default function VideoImport({
  video,
  engine,
  engineInstall,
  downloads,
}: Readonly<{
  video: Video;
  engine: EngineStatus | null | undefined;
  engineInstall: EngineInstall;
  downloads: Downloads;
}>) {
  const { state } = video;

  switch (state.step) {
    case "picking":
      return <FileOnly reading onChoose={null} onClose={null} />;
    case "rejected":
      return (
        <FileOnly
          name={state.picked.originalName}
          onChoose={video.pickAgain}
          onClose={video.close}
        />
      );
    case "picked":
      return (
        <Options
          info={state.info}
          onChoose={video.pickAgain}
          onStart={video.start}
          onClose={video.close}
        />
      );
    case "missing":
      return engine ? (
        <Need
          engine={engine}
          engineInstall={engineInstall}
          downloads={downloads}
          onReady={() => video.pick(state.datasetId)}
          onClose={video.close}
        />
      ) : null;
    default:
      return null;
  }
}

/** Extraction band across the top of the main area; its end goes to a toast and the inbox with
 * Show Images (UI-12 end). */
export function VideoBand({
  video,
  onShowImages,
  onAutolabel,
}: Readonly<{
  video: Video;
  onShowImages: () => void;
  onAutolabel: (datasetId: string) => void;
}>) {
  const { t } = useI18n();
  const v = t.video;
  const { state } = video;
  useNotifyOnce(state.step === "finished" ? state : null, () => {
    const s = state as Extract<typeof state, { step: "finished" }>;
    const o = s.outcome;
    if (s.error || !o || o.kind === "failed") {
      return {
        tone: "err",
        icon: "film",
        title: s.error ? errorMessage(s.error, t.errors) : v.failed,
      };
    }
    if (o.kind === "stopped") {
      return { tone: "info", icon: "film", title: v.stopped };
    }
    const datasetId = s.datasetId;
    return {
      tone: "ok",
      icon: "film",
      title: v.doneTitle(s.name ?? ""),
      text: v.doneText(o.images, o.skipped),
      actions:
        o.images > 0 && datasetId
          ? [
              { label: t.images.showImages, primary: true, run: onShowImages },
              {
                label: t.autolabel.openUnlabeled,
                run: () => onAutolabel(datasetId),
              },
            ]
          : undefined,
    };
  });

  if (state.step !== "running") {
    return null;
  }
  const p = state.progress;
  return (
    <div className={styles.importBand} role="status">
      <b>{v.importing}</b>
      <span className={styles.num}>
        {p ? v.count(p.done, p.total) : v.starting}
      </span>
      <span className={styles.bar}>
        <ProgressBar
          value={p?.done ?? 0}
          max={p?.total ?? state.info.frames}
          label={v.importing}
        />
      </span>
      <span className={styles.grow} />
      <Button onClick={video.stop}>{v.stop}</Button>
    </div>
  );
}

/** UI-12 ① reading, ② can't open: only the File row works. */
function FileOnly({
  name,
  reading,
  onChoose,
  onClose,
}: Readonly<{
  name?: string;
  reading?: boolean;
  onChoose: (() => void) | null;
  /** null while reading: the copy can't be stopped and would reopen the sheet. */
  onClose: (() => void) | null;
}>) {
  const { t } = useI18n();
  const v = t.video;
  const choose = useRef<HTMLButtonElement>(null);
  // D4-12: once the file can't be opened, the next thing to do is choose another.
  useEffect(() => {
    if (!reading) choose.current?.focus();
  }, [reading]);
  return (
    <Dialog
      size="md"
      title={v.title}
      description={v.desc}
      busy={!onClose}
      status={
        reading
          ? { text: v.readingStatus }
          : { tone: "danger", text: v.rejectedStatus }
      }
      onClose={() => onClose?.()}
      footer={
        <>
          <Button disabled={!onClose} onClick={() => onClose?.()}>
            {v.cancel}
          </Button>
          <Button variant="primary" disabled>
            {v.import}
          </Button>
        </>
      }
    >
      <Group title={v.file}>
        <Row
          label={reading ? v.reading : (name ?? "")}
          error={reading ? undefined : v.rejected}
        >
          <Button
            ref={choose}
            busy={reading}
            disabled={!onChoose}
            onClick={() => onChoose?.()}
          >
            {v.choose}
          </Button>
        </Row>
      </Group>
    </Dialog>
  );
}

/** D3-04 range bar: where the range sits in the whole video (view only). */
function Timeline({
  duration,
  start,
  end,
}: Readonly<{ duration: number; start: number; end: number }>) {
  const share = (x: number) =>
    duration > 0 ? Math.min(100, Math.max(0, (x / duration) * 100)) : 0;
  const a = share(start);
  const b = Math.max(a, share(end));
  return (
    <Inset>
      <div className={styles.timeline} aria-hidden>
        <div className={styles.track}>
          <span
            className={styles.span}
            style={{ left: `${a}%`, right: `${100 - b}%` }}
          />
        </div>
        <div className={styles.ticks}>
          <span>{clock(0)}</span>
          <span>{clock(Math.round(duration / 2))}</span>
          <span>{clock(Math.ceil(duration))}</span>
        </div>
      </div>
    </Inset>
  );
}

/** UI-12: range, frames per second, max frames and similar-frame skipping (ADR-011 decision 8),
 * with how many images there will be. */
function Options({
  info,
  onChoose,
  onStart,
  onClose,
}: Readonly<{
  info: VideoInfo;
  onChoose: () => void;
  onStart: (extract: ExtractOptions) => void;
  onClose: () => void;
}>) {
  const { t } = useI18n();
  const v = t.video;
  const [form, setForm] = useState<ExtractForm>(() => defaultForm(info));
  const [range, setRange] = useState(() => [
    hhmmss(form.start),
    hhmmss(form.end),
  ]);
  const set = (p: Partial<ExtractForm>) => setForm((f) => ({ ...f, ...p }));
  const all = form.rate === "all";
  const rateOk = all || (form.rate as number) > 0;
  const x = extractOf(info, form);
  const ok = x.ok && rateOk;
  const [start, end] = x.extract.range;
  const e = estimate(info, x.extract.every, Math.max(0, end - start));
  const upTo = form.similar !== null;
  const maxOk =
    form.max === null || (Number.isInteger(form.max) && form.max >= 1);
  // `x.ok` fails only on the range or the max.
  const rangeOk = x.ok || !maxOk;
  const count = ok ? x.count : 0;
  const fixes = [rangeOk, rateOk, maxOk].filter((k) => !k).length;
  const setTime = (i: 0 | 1, text: string) => {
    const next = i === 0 ? [text, range[1]] : [range[0], text];
    setRange(next);
    set(i === 0 ? { start: parseClock(text) } : { end: parseClock(text) });
  };

  return (
    <Dialog
      size="md"
      title={v.title}
      description={v.desc}
      status={
        !ok
          ? { tone: "danger", text: v.fix(Math.max(1, fixes)) }
          : !e.fits
            ? {
                tone: "danger",
                text: v.noSpace(formatBytes(e.bytes), formatBytes(info.free)),
              }
            : { text: v.footer(count, upTo) }
      }
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{v.cancel}</Button>
          <Button
            variant="primary"
            disabled={!ok || !e.fits}
            onClick={() => onStart(x.extract)}
          >
            {v.import}
          </Button>
        </>
      }
    >
      <Group title={v.file}>
        <Row
          label={info.originalName}
          help={v.fileInfo(
            clock(Math.ceil(info.duration)),
            info.fps,
            info.width,
            info.height,
          )}
        >
          <Button onClick={onChoose}>{v.choose}</Button>
        </Row>
      </Group>
      <Group title={v.range}>
        <Row
          label={`${v.rangeStart} ~ ${v.rangeEnd}`}
          error={rangeOk ? undefined : v.rangeBad}
        >
          <span className={styles.rangeRow}>
            {([0, 1] as const).map((i) => (
              <TextInput
                key={i}
                className={styles.rangeTime}
                aria-label={i === 0 ? v.rangeStart : v.rangeEnd}
                aria-invalid={(i === 1 && !rangeOk) || undefined}
                value={range[i]}
                onChange={(ev) => setTime(i, ev.target.value)}
              />
            ))}
          </span>
        </Row>
        <Timeline duration={info.duration} start={start} end={end} />
      </Group>
      <Group title={v.method}>
        <Row label={v.rate} help={all ? undefined : v.rateHelpShort}>
          <span className={styles.rangeRow}>
            <span className={styles.rateRow}>
              <NumberInput
                label={v.rate}
                value={
                  form.rate === "all"
                    ? Math.round(info.fps * 100) / 100
                    : form.rate
                }
                min={1}
                max={Math.max(1, Math.floor(info.fps))}
                invalid={!rateOk}
                disabled={all}
                onChange={(rate) => set({ rate })}
              />
              <span className={styles.muted}>{v.fps}</span>
            </span>
            <Checkbox
              label={v.allFrames}
              checked={all}
              onChange={(ev) => set({ rate: ev.target.checked ? "all" : 1 })}
            />
          </span>
        </Row>
        {all && (
          <Inset>
            <Note tone="warning">{v.allWarn}</Note>
          </Inset>
        )}
        <Row
          label={v.maxFrames}
          help={maxOk ? v.maxHelp : undefined}
          error={maxOk ? undefined : v.maxBad}
        >
          <NumberInput
            label={v.maxFrames}
            value={form.max}
            placeholder={v.noLimit}
            min={1}
            invalid={!maxOk}
            onChange={(max) => set({ max })}
            onClear={() => set({ max: null })}
          />
        </Row>
        <Row label={v.similar} help={v.similarHelp}>
          <Segmented<Similar | "off">
            label={v.similar}
            value={form.similar ?? "off"}
            onChange={(s) => set({ similar: s === "off" ? null : s })}
            options={[
              { value: "off", label: v.similarOff },
              { value: "low", label: v.similarLow },
              { value: "mid", label: v.similarMid },
              { value: "high", label: v.similarHigh },
            ]}
          />
        </Row>
      </Group>
      <Group title={v.result}>
        <Row
          label={v.resultCount}
          help={
            ok && (upTo || x.capped)
              ? [upTo && v.resultSimilar, x.capped && v.estimateCapped]
                  .filter(Boolean)
                  .join(" · ")
              : undefined
          }
        >
          <b className={styles.resultBig}>
            {ok ? v.estimateCount(count, upTo) : "—"}
          </b>
        </Row>
      </Group>
    </Dialog>
  );
}

/** UI-13: FFmpeg (and the engine, W4) got in the sheet itself; once nothing is missing the
 * file picker opens again and the sheet becomes UI-12. */
function Need({
  engine,
  engineInstall,
  downloads,
  onReady,
  onClose,
}: Readonly<{
  engine: EngineStatus;
  engineInstall: EngineInstall;
  downloads: Downloads;
  onReady: () => void;
  onClose: () => void;
}>) {
  const { t } = useI18n();
  const v = t.video;
  const { rows, components, loaded } = useComponentRows(
    engine,
    engineInstall,
    downloads,
  );
  const ffmpeg = components.find((c) => c.kind === "ffmpeg");
  const need = rows.filter(
    (r) => (r.key === "engine" || r.key === ffmpeg?.name) && r.state !== "ok",
  );
  const ready = loaded && need.length === 0;
  const toGet = need.filter((r) => r.state === "get" || r.state === "err");
  const failed = need.some((r) => r.state === "err");
  const getting = need.some((r) => r.state === "run");

  useEffect(() => {
    if (ready) onReady();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  if (!loaded || ready) return null;
  const both = need.length > 1;

  return (
    <Dialog
      size="md"
      title={v.title}
      description={v.desc}
      status={failed ? { tone: "danger", text: v.getFailed } : null}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{v.cancel}</Button>
          <Button
            variant="primary"
            icon="download"
            busy={getting && toGet.length === 0}
            disabled={toGet.length === 0}
            onClick={() => toGet.forEach((r) => r.get())}
          >
            {failed ? t.install.retry : v.getContinue}
          </Button>
        </>
      }
    >
      <Band>
        {both
          ? v.needBoth
          : v.needFfmpeg(ffmpeg ? formatBytes(ffmpeg.bytes) : "")}{" "}
        {v.needCaption}
      </Band>
      <Group title={v.needTitle}>
        {need.map((r) => (
          <NeedRow key={r.key} row={r} />
        ))}
      </Group>
    </Dialog>
  );
}

/** One component in UI-13: name and size, then progress with Cancel or the failure. */
function NeedRow({ row: r }: Readonly<{ row: ComponentRow }>) {
  const { t } = useI18n();
  const v = t.video;
  return (
    <Row
      label={
        <span className={styles.needName}>
          <Icon name={r.icon} size="sm" />
          {r.name}
        </span>
      }
      help={r.state === "run" ? r.line : r.meta}
      error={r.state === "err" ? `${v.getFailed} · ${r.error}` : undefined}
    >
      {r.state === "run" && (
        <span className={styles.needProg}>
          <span className={styles.bar}>
            {r.share === null ? (
              <Skeleton width="100%" />
            ) : (
              <ProgressBar value={r.share} max={1} label={r.name} />
            )}
          </span>
          <Button icon="close" onClick={r.cancel}>
            {v.cancel}
          </Button>
        </span>
      )}
      {r.state === "off" && (
        <span className={styles.muted}>{t.install.comingSoon}</span>
      )}
    </Row>
  );
}
