import { useState } from "react";

import sets from "@/domain/training/components/TrainingSets.module.css";
import styles from "@/domain/validation/components/Scores.module.css";
import type { Model } from "@/domain/training/apis/run.dto";
import type { SetItem } from "@/domain/training/apis/training.dto";
import type { Match, ValScore } from "@/domain/validation/apis/validation.dto";
import type { useValidation } from "@/domain/validation/queries/validation";
import { useValScores } from "@/domain/validation/queries/validation";
import Button from "@/shared/components/ui/Button";
import { Field, Select, TextInput } from "@/shared/components/ui/Field";
import { Note } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { failureBranch, jobFailKey } from "@/utils/modelReject";
import { pickSet, sliceThresholdOk } from "@/utils/scores";

const f3 = (v: number) => v.toFixed(3);
const f2 = (v: number) => v.toFixed(2);

/**
 * Scores of one model on one training set (S14): plain and, for a tiled set, slice, each with
 * the settings it used. `fixedSetId`: a run's own set; otherwise the user picks a set.
 */
export default function ScoresPanel({
  session,
  model,
  sets: candidates,
  fixedSetId,
  validation,
  jobBusy,
}: Readonly<{
  session: string;
  model: Model;
  /** Ready sets this model can be scored on. */
  sets: SetItem[];
  fixedSetId?: string;
  validation: ReturnType<typeof useValidation>;
  jobBusy: boolean;
}>) {
  const { t, locale } = useI18n();
  const ts = t.scores;
  const scores = useValScores(session, model.id);
  const [picked, setPicked] = useState("");
  const [match, setMatch] = useState<Match>("ios");
  const [threshold, setThreshold] = useState(0.5);
  const setId =
    fixedSetId ??
    pickSet(
      candidates.map((s) => s.set.id),
      picked,
    );
  const item = candidates.find((s) => s.set.id === setId);
  const tiled = !!item?.set.tile;
  const latest = (mode: ValScore["mode"]) =>
    scores.find((s) => s.setId === setId && s.mode === mode);
  const plain = latest("plain");
  const slice = latest("slice");
  const live = validation.live;
  const mine =
    live?.newVal.modelId === model.id && live.newVal.setId === setId
      ? live
      : null;
  const runningMode =
    mine && !mine.end ? (mine.newVal.slice ? "slice" : "plain") : null;
  const okThreshold = sliceThresholdOk(threshold);
  const when = (ms: number) =>
    new Date(ms).toLocaleString(locale, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

  const measure = (mode: ValScore["mode"]) =>
    void validation
      .start({
        modelId: model.id,
        setId,
        slice: mode === "slice" ? { match, threshold } : null,
      })
      .catch(() => {});

  const failure = (() => {
    const end = mine?.end;
    if (!end || end.state === "done") return null;
    if (end.state === "failed") {
      const b = failureBranch({ code: end.code ?? "", ...end.fields });
      return b ? t.models.reasons[b] : ts.failed[jobFailKey(end.code ?? "")];
    }
    return ts.failed[jobFailKey(end.state)];
  })();

  if (!fixedSetId && candidates.length === 0) {
    return <span className={styles.foot}>{ts.noSet}</span>;
  }

  const card = (mode: ValScore["mode"], main: boolean) => {
    const s = mode === "slice" ? slice : plain;
    const name =
      mode === "slice" ? ts.sliceName : tiled ? ts.tileName : ts.plainName;
    const sub =
      s &&
      (mode === "slice"
        ? ts.sliceSub(s.images)
        : tiled
          ? ts.tileSub(s.images)
          : ts.plainSub(s.images));
    const cfg = s?.settings.slice
      ? ts.sliceCfg(
          s.settings.slice.tile,
          s.settings.slice.stride,
          s.settings.slice.match === "ios" ? "IoS" : "IoU",
          s.settings.slice.threshold,
        )
      : s &&
        ts.plainCfg(
          s.settings.imgsz,
          s.settings.batch,
          s.settings.conf,
          s.settings.iou,
        );
    const running = runningMode === mode;
    const p = running ? mine?.progress : null;
    const done = Number(p?.done ?? p?.batch ?? 0);
    const total = Number(p?.total ?? p?.batches ?? 0);
    return (
      <div className={`${styles.card} ${main ? styles.main : ""}`}>
        <span className={styles.k}>
          {name}
          {sub && ` · ${sub}`}
        </span>
        {s ? (
          <span className={styles.v}>
            <b>{f3(s.metrics.mAP50)}</b> mAP50{" "}
            <b>{f3(s.metrics["mAP50-95"])}</b> mAP50-95
          </span>
        ) : (
          <span className={styles.none}>{ts.notYet}</span>
        )}
        {cfg && <span className={styles.cfg}>{cfg}</span>}
        {mode === "plain" && tiled && s && (
          <span className={styles.cfg}>{ts.tileNote}</span>
        )}
        {s && (
          <span className={styles.cfg}>
            {ts.measuredAt(when(s.createdAt), s.device)}
          </span>
        )}
        <div className={styles.cact}>
          {running ? (
            <>
              <span className={styles.busy} role="status">
                <Icon name="loader" size="sm" />
                {ts.measuring}
                {total > 0 && ` ${ts.progress(done, total)}`}
              </span>
              <Button icon="stop" onClick={() => void validation.stop()}>
                {ts.stop}
              </Button>
            </>
          ) : (
            <Button
              disabled={
                jobBusy ||
                validation.isPending ||
                item?.set.files !== "ready" ||
                (mode === "slice" && !okThreshold)
              }
              onClick={() => measure(mode)}
            >
              {s ? ts.measureAgain : ts.measure}
            </Button>
          )}
        </div>
      </div>
    );
  };

  const shown = tiled ? (slice ?? plain) : plain;
  return (
    <div className={styles.panel}>
      {!fixedSetId && (
        <Field stacked label={ts.set}>
          <Select value={setId} onChange={(e) => setPicked(e.target.value)}>
            {candidates.map((s) => (
              <option key={s.set.id} value={s.set.id}>
                {t.training.setOption(s.set.name, s.trainImages, s.valImages)}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <div className={`${styles.head} ${tiled ? styles.two : ""}`}>
        {tiled && card("slice", true)}
        {card("plain", false)}
      </div>
      {tiled && (
        <div className={sets.f2col}>
          <Field stacked label={ts.match}>
            <Select
              value={match}
              onChange={(e) => setMatch(e.target.value as Match)}
            >
              <option value="ios">IoS</option>
              <option value="iou">IoU</option>
            </Select>
          </Field>
          <Field stacked label={ts.threshold}>
            <TextInput
              type="number"
              min={0.1}
              max={0.9}
              step={0.05}
              value={Number.isNaN(threshold) ? "" : threshold}
              aria-invalid={!okThreshold}
              onChange={(e) =>
                setThreshold(
                  e.target.value === "" ? NaN : Number(e.target.value),
                )
              }
            />
            {!okThreshold && (
              <span className={sets.problem} role="alert">
                {ts.thresholdBad}
              </span>
            )}
          </Field>
        </div>
      )}
      {tiled && <span className={styles.foot}>{ts.differNote}</span>}
      {failure && <Note tone="danger">{failure}</Note>}
      {(plain?.namesDiffer || slice?.namesDiffer) && (
        <Note tone="warning">{ts.namesDiffer}</Note>
      )}
      {!!slice?.wideObjects && (
        <Note tone="warning">{ts.wide(slice.wideObjects)}</Note>
      )}
      {shown && (
        <>
          <table className={sets.tbl}>
            <thead>
              <tr>
                <th>
                  {shown.mode === "slice" ? ts.perClassSlice : ts.perClass}
                </th>
                <th className={sets.r}>P</th>
                <th className={sets.r}>R</th>
                <th className={sets.r}>mAP50</th>
                <th className={sets.r}>mAP50-95</th>
              </tr>
            </thead>
            <tbody>
              {shown.perClass.map((c) => (
                <tr key={c.cls}>
                  <td>{model.classes[c.cls] ?? c.cls}</td>
                  <td className={`${sets.r} ${sets.num}`}>{f2(c.precision)}</td>
                  <td className={`${sets.r} ${sets.num}`}>{f2(c.recall)}</td>
                  <td className={`${sets.r} ${sets.num}`}>{f2(c.mAP50)}</td>
                  <td className={`${sets.r} ${sets.num}`}>
                    {f2(c["mAP50-95"])}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <span className={styles.foot}>{ts.help}</span>
        </>
      )}
    </div>
  );
}
