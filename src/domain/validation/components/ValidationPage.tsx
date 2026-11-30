import { type CSSProperties, useRef, useState } from "react";

import { swatch } from "@/domain/labeling/components/ClassPanel";
import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import ImportModel from "@/domain/model_import/components/ImportModel";
import inf from "@/domain/inference/components/Inference.module.css";
import { TileNote } from "@/domain/training/components/TileFields";
import runs from "@/domain/training/components/Runs.module.css";
import sets from "@/domain/training/components/TrainingSets.module.css";
import type { Model } from "@/domain/training/apis/run.dto";
import type { SetItem } from "@/domain/training/apis/training.dto";
import styles from "@/domain/validation/components/Evaluate.module.css";
import {
  type GateProps,
  useEvalGate,
  useFailText,
} from "@/domain/validation/components/EvalGate";
import {
  comboOk,
  tileChange,
  useComboErrors,
} from "@/domain/validation/components/SizeFields";
import {
  useValScores,
  type useValidation,
} from "@/domain/validation/queries/validation";
import type { AppError } from "@/shared/api/common.dto";
import Button from "@/shared/components/ui/Button";
import {
  Caption,
  focusFirstInvalid,
  Group,
  Inset,
  Row,
} from "@/shared/components/ui/DialogParts";
import { NumberInput, Select } from "@/shared/components/ui/Field";
import PageHead from "@/shared/components/ui/PageHead";
import {
  EmptyState,
  Note,
  ProgressBar,
  Skeleton,
} from "@/shared/components/ui/Feedback";
import Segmented from "@/shared/components/ui/Segmented";
import Term from "@/shared/components/ui/Term";
import StopConfirm from "@/shared/components/ui/StopConfirm";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { startOverlap } from "@/utils/trainingSet";
import { type Combo, newValOf, scoreFor, valShare } from "@/utils/evaluate";

/** UI-49 choice, kept above the tabs; `err` is the failure shown for it. */
export interface ValChoice extends Partial<Combo> {
  err?: string | null;
}

/** UI-48·49 Validation: one model on one Training Set's val, Full or Tiled. */
export default function ValidationPage({
  session,
  models,
  modelName,
  sets: all,
  classes,
  setLabel,
  validation,
  choice,
  onChoice,
  gateProps,
  onGoTraining,
  onGoSets,
  onCompare,
}: Readonly<{
  session: string;
  /** My models (each run's best and the imported ones). */
  models: Model[];
  modelName: (m: Model) => string;
  sets: SetItem[];
  classes: LabelClass[];
  setLabel: (s: SetItem) => string;
  validation: ReturnType<typeof useValidation>;
  choice: ValChoice;
  onChoice: (c: ValChoice) => void;
  gateProps: GateProps;
  onGoTraining: () => void;
  onGoSets: () => void;
  onCompare: () => void;
}>) {
  const { t } = useI18n();
  const [stopConfirm, setStopConfirm] = useState(false);
  const ev = t.evaluate;
  const al = t.autolabel;
  const failText = useFailText();
  const { gate, dialogs } = useEvalGate(gateProps, ev.engineVal);
  const ready = all.filter((s) => s.set.files === "ready");
  const panelRef = useRef<HTMLElement>(null);
  const errorsOf = useComboErrors();

  const model = models.find((m) => m.id === choice.modelId) ?? models[0];
  const set =
    ready.find((s) => s.set.id === choice.setId) ??
    ready.find((s) => s.set.id === model?.setId) ??
    ready[0];
  // Tiles start at the training set's Tile Size (PM H12, H14 2); a whole image at the model's size.
  const size =
    choice.size ??
    (choice.mode === "tiled" ? model?.tileSize : null) ??
    model?.imgsz ??
    640;
  const combo: Combo | null =
    model && set
      ? {
          modelId: model.id,
          setId: set.set.id,
          mode: choice.mode ?? "full",
          size,
          overlap: choice.overlap ?? startOverlap(size, model),
        }
      : null;
  const scores = useValScores(session, model?.id);
  const live =
    validation.live?.source === "val" && !validation.live.end
      ? validation.live
      : null;
  // A failure shows for the way it was asked until a choice changes (UI-49 ③).
  const end = validation.live?.source === "val" ? validation.live.end : null;
  const failed =
    choice.err ??
    (combo &&
    end &&
    end.state !== "done" &&
    end.state !== "killed" &&
    JSON.stringify(validation.live?.newVal) === JSON.stringify(newValOf(combo))
      ? (end.code ?? "")
      : null);
  const shown = combo && !live && !failed ? scoreFor(scores, combo) : null;
  const pick = (o: ValChoice) => onChoice({ ...choice, ...o, err: null });

  if (models.length === 0)
    return (
      <div className={sets.page}>
        <PageHead>
          <h2>{t.shell.items.val}</h2>
        </PageHead>
        <EmptyState
          icon="gauge"
          title={ev.valEmptyTitle}
          text={ev.valEmptyText}
          actions={
            <>
              <Button
                variant="primary"
                icon="arrow-right"
                onClick={onGoTraining}
              >
                {ev.goTraining}
              </Button>
              <ImportModel
                session={session}
                disabled={gateProps.busy !== null}
              />
            </>
          }
        />
      </div>
    );

  const run = () => {
    if (!combo) return;
    onChoice({ ...combo, err: null });
    gate(() =>
      validation.start(newValOf(combo)).catch((e: AppError) => {
        // JOB_BUSY goes back to the gate, which waits for a stopped job to let go.
        if (e.code === "JOB_BUSY") throw e;
        onChoice({ ...combo, err: e.code });
      }),
    );
  };
  const share = valShare(live?.progress ?? null);
  const errors = combo ? errorsOf(combo) : { size: null, overlap: null };
  const nBad = Number(!!errors.size) + Number(!!errors.overlap);
  // D9: wrong values keep Run on and land on the first one; only what can't run is off.
  const off = !combo || !!gateProps.engine?.updateNeeded;
  const go = () => {
    if (combo && !comboOk(combo)) {
      focusFirstInvalid(panelRef.current);
      return;
    }
    run();
  };
  const lock = !!live;
  const pct = Math.round(share * 100);
  // D9-05: the inference panel's parts — model, data, one settings box, the run section at its foot.
  const panel = (
    <aside ref={panelRef} className={inf.ires} aria-label={ev.settings}>
      <Group title={ev.model}>
        <Inset>
          <Caption>{al.trainedSize(model.imgsz)}</Caption>
          <Select
            className={inf.fill}
            aria-label={ev.model}
            value={model.id}
            disabled={lock}
            onChange={(e) => {
              const m = models.find((x) => x.id === e.target.value)!;
              pick({ modelId: m.id, size: m.imgsz, overlap: undefined });
            }}
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {modelName(m)}
              </option>
            ))}
          </Select>
        </Inset>
      </Group>
      <Group title={ev.data}>
        {set ? (
          <Inset>
            <Select
              className={inf.fill}
              aria-label={ev.data}
              value={set.set.id}
              disabled={lock}
              onChange={(e) => pick({ setId: e.target.value })}
            >
              {ready.map((s) => (
                <option key={s.set.id} value={s.set.id}>
                  {setLabel(s)}
                </option>
              ))}
            </Select>
          </Inset>
        ) : (
          <Inset>
            <Caption>{ev.noSets}</Caption>
            <Button variant="plain" onClick={onGoSets}>
              {ev.toSets}
            </Button>
          </Inset>
        )}
      </Group>
      {combo && (
        <Group title={ev.settingsHead} locked={lock}>
          <Row label={ev.mode} off={lock}>
            <Segmented
              label={ev.mode}
              value={combo.mode}
              disabled={lock}
              options={[
                { value: "full", label: al.full },
                { value: "tiled", label: al.tiled },
              ]}
              onChange={(mode) => pick({ mode })}
            />
          </Row>
          {combo.mode === "full" ? (
            <Row label={<Term id="imageSize" />} off={lock} error={errors.size}>
              <NumberInput
                label={t.terms.imageSize.name}
                unit="px"
                value={Number.isNaN(combo.size) ? null : combo.size}
                min={320}
                max={1920}
                step={32}
                invalid={!!errors.size}
                disabled={lock}
                onChange={(size) => pick({ size })}
                onClear={() => pick({ size: NaN })}
              />
            </Row>
          ) : (
            <>
              <Row
                label={<Term id="tileSize" />}
                off={lock}
                error={errors.size}
              >
                <NumberInput
                  label={t.terms.tileSize.name}
                  unit="px"
                  value={Number.isNaN(combo.size) ? null : combo.size}
                  min={320}
                  max={1920}
                  step={32}
                  invalid={!!errors.size}
                  disabled={lock}
                  onChange={(v) =>
                    pick(
                      tileChange(
                        v,
                        combo.overlap,
                        choice.overlap === undefined,
                      ),
                    )
                  }
                  onClear={() => pick({ size: NaN })}
                />
              </Row>
              <Row
                label={<Term id="overlapPx" />}
                off={lock}
                error={errors.overlap}
              >
                <NumberInput
                  label={t.terms.overlapPx.name}
                  unit="px"
                  value={Number.isNaN(combo.overlap) ? null : combo.overlap}
                  min={0}
                  max={
                    Number.isNaN(combo.size)
                      ? undefined
                      : Math.floor(combo.size / 2)
                  }
                  step={32}
                  invalid={!!errors.overlap}
                  disabled={lock}
                  onChange={(overlap) => pick({ overlap })}
                  onClear={() => pick({ overlap: NaN })}
                />
              </Row>
            </>
          )}
        </Group>
      )}
      {combo?.mode === "tiled" && comboOk(combo) && !lock && (
        <TileNote
          size={combo.size}
          overlap={combo.overlap}
          onOverlap={(overlap) => pick({ overlap })}
        />
      )}
      <div className={inf.runbar}>
        {live ? (
          <>
            <div className={inf.runHead}>
              <b role="status">{ev.runningTitle}</b>
              <span className={`${styles.muted} ${runs.num}`}>{pct}%</span>
            </div>
            <ProgressBar value={pct} max={100} label={ev.runningTitle} />
            <div className={inf.runBtns}>
              <Button onClick={() => setStopConfirm(true)}>
                {t.notify.job.stop}
              </Button>
              {stopConfirm && (
                <StopConfirm
                  title={t.notify.job.ask(t.notify.job.names.val)}
                  text={t.notify.job.kept.val}
                  onKeep={() => setStopConfirm(false)}
                  onStop={() => {
                    setStopConfirm(false);
                    void validation.stop();
                  }}
                />
              )}
            </div>
          </>
        ) : (
          <>
            {nBad > 0 && (
              <span className={styles.err}>{t.dialog.toFix(nBad)}</span>
            )}
            <div className={inf.runBtns}>
              <Button variant="primary" icon="play" disabled={off} onClick={go}>
                {ev.run}
              </Button>
            </div>
          </>
        )}
      </div>
    </aside>
  );
  const color = (no: number) => {
    const c = set?.set.classes.find((x) => x.no === no);
    const k = classes.find((x) => x.id === c?.classId);
    return k
      ? (swatch(k.color) as Record<string, string>)["--c"]
      : "var(--chart-1)";
  };
  const fixed = (v: number, d: number) => v.toFixed(d);

  return (
    <div className={sets.page}>
      <PageHead>
        <h2>{t.shell.items.val}</h2>
      </PageHead>
      <div className={inf.work}>
        <div className={sets.pbody}>
          {failed !== null && !live && (
            <Note tone="danger">
              <b>{failText(failed)}</b>
            </Note>
          )}
          {live && (
            <>
              <div className={`${runs.rsum} ${styles.sum4}`} aria-busy="true">
                {["mAP50", "mAP50-95", "Precision", "Recall"].map((k) => (
                  <div key={k}>
                    <span>{k}</span>
                    <Skeleton width={48} />
                  </div>
                ))}
              </div>
              <table className={sets.tbl} aria-busy="true">
                <tbody>
                  {[0, 1].map((i) => (
                    <tr key={i}>
                      {[120, 40, 40, 50, 60].map((w, k) => (
                        <td key={k}>
                          <Skeleton width={w} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {!live && failed === null && !shown && (
            <EmptyState
              icon="gauge"
              title={ev.noResultTitle}
              text={ev.noResultText}
            />
          )}
          {shown && (
            <>
              <div className={`${runs.rsum} ${styles.sum4}`}>
                <div>
                  <span>mAP50</span>
                  <b className={runs.num}>{fixed(shown.metrics.mAP50, 3)}</b>
                </div>
                <div>
                  <span>mAP50-95</span>
                  <b className={runs.num}>
                    {fixed(shown.metrics["mAP50-95"], 3)}
                  </b>
                </div>
                <div>
                  <span>Precision</span>
                  <b className={runs.num}>
                    {fixed(shown.metrics.precision, 2)}
                  </b>
                </div>
                <div>
                  <span>Recall</span>
                  <b className={runs.num}>{fixed(shown.metrics.recall, 2)}</b>
                </div>
              </div>
              <table className={sets.tbl}>
                <thead>
                  <tr>
                    <th>{ev.classCol}</th>
                    <th className={sets.r}>P</th>
                    <th className={sets.r}>R</th>
                    <th className={sets.r}>mAP50</th>
                    <th className={sets.r}>mAP50-95</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.perClass.map((c) => (
                    <tr key={c.cls}>
                      <td>
                        <span
                          className={runs.dot}
                          style={{ "--c": color(c.cls) } as CSSProperties}
                        />
                        {set?.set.classes.find((x) => x.no === c.cls)?.name ??
                          String(c.cls)}
                      </td>
                      <td className={`${sets.r} ${runs.num}`}>
                        {fixed(c.precision, 2)}
                      </td>
                      <td className={`${sets.r} ${runs.num}`}>
                        {fixed(c.recall, 2)}
                      </td>
                      <td className={`${sets.r} ${runs.num}`}>
                        {fixed(c.mAP50, 2)}
                      </td>
                      <td className={`${sets.r} ${runs.num}`}>
                        {fixed(c["mAP50-95"], 2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className={runs.under}>
                {ev.sameAsYolo}{" "}
                <button
                  type="button"
                  className={sets.linkb}
                  onClick={onCompare}
                >
                  {ev.toCompare}
                </button>
                .
              </p>
            </>
          )}
        </div>
        {panel}
      </div>
      {dialogs}
    </div>
  );
}
