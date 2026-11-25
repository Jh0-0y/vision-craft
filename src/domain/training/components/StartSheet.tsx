import { useState } from "react";

import styles from "@/domain/training/components/Runs.module.css";
import type { ComponentState } from "@/domain/components/apis/components.dto";
import type {
  Model,
  NewRun,
  Run,
  StartWeights,
} from "@/domain/training/apis/run.dto";
import type { Defaults, SetItem } from "@/domain/training/apis/training.dto";
import ErrorNote from "@/domain/training/components/ErrorNote";
import { useModelName, useStartCheck } from "@/domain/training/queries/run";
import type { AppError } from "@/shared/api/common.dto";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Note } from "@/shared/components/ui/Feedback";
import { NumberInput, Select } from "@/shared/components/ui/Field";
import Icon from "@/shared/components/ui/Icon";
import Term from "@/shared/components/ui/Term";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { shortName } from "@/utils/scores";
import {
  ADVANCED_FIELDS,
  type AdvancedValues,
  advancedDefaults,
  advancedProblems,
  advancedToSend,
} from "@/utils/trainingRun";
import { byFamily } from "@/utils/weights";

const BATCHES = [-1, 4, 8, 16, 32, 64];
const round3 = (v: number) => Math.round(v * 1000) / 1000;

const encode = (w: StartWeights) =>
  w.kind === "pretrained"
    ? `pretrained:${w.file}`
    : w.kind === "model"
      ? `model:${w.id}`
      : `checkpoint:${w.runId}`;

function decode(v: string): StartWeights {
  const [kind, ...rest] = v.split(":");
  const x = rest.join(":");
  if (kind === "model") return { kind, id: x };
  if (kind === "checkpoint") return { kind, runId: x };
  return { kind: "pretrained", file: x };
}

/** UI-37 Start Training. `from` fills it (Train Again, Retry with Smaller Batch, a model's ⋯). */
export default function StartSheet({
  session,
  sets,
  runs,
  runName,
  models,
  weights,
  getting,
  defaults,
  device,
  from,
  pending,
  error,
  onStart,
  onGetWeights,
  onOpenSets,
  onClose,
}: Readonly<{
  session: string;
  /** This dataset's sets, any state (one without files says so). */
  sets: SetItem[];
  runs: Run[];
  runName: (runId: string) => string;
  models: Model[];
  weights: ComponentState[];
  /** Weights downloading now. */
  getting: string[];
  defaults: Defaults;
  /** The engine's device (`mps`, `cuda`, `cpu`). */
  device: string;
  from: Partial<NewRun>;
  pending: boolean;
  error: AppError | null;
  onStart: (n: NewRun) => void;
  onGetWeights: (name: string) => void;
  onOpenSets: () => void;
  onClose: () => void;
}>) {
  const { t } = useI18n();
  const r = t.runs;
  const usable = sets.filter((s) => s.set.files !== "building");
  const [setId, setSetId] = useState(
    from.setId && usable.some((s) => s.set.id === from.setId)
      ? from.setId
      : ((usable.find((s) => s.set.files === "ready") ?? usable[0])?.set.id ??
          ""),
  );
  const firstWeight =
    weights.find((w) => w.installed === "yes") ?? weights.at(0);
  const [w, setW] = useState(
    from.weights
      ? encode(from.weights)
      : firstWeight
        ? `pretrained:${firstWeight.name}.pt`
        : "",
  );
  const set = usable.find((s) => s.set.id === setId)?.set;
  const [epochs, setEpochs] = useState(from.epochs ?? defaults.epochs);
  const [imgsz, setImgsz] = useState(
    from.imgsz ?? set?.tile?.size ?? defaults.imgsz,
  );
  const [batch, setBatch] = useState(from.batch ?? defaults.batch);
  const [seed, setSeed] = useState(from.seed ?? defaults.trainSeed);
  // A run on another machine's GPU comes back on this engine's device.
  const [dev, setDev] = useState(from.device === "cpu" ? "cpu" : device);
  const [adv, setAdv] = useState<AdvancedValues>(() =>
    advancedDefaults(from.advanced),
  );
  const [more, setMore] = useState(false);

  const bad = {
    epochs: !(Number.isInteger(epochs) && epochs >= 1 && epochs <= 10000),
    imgsz: !(
      Number.isInteger(imgsz) &&
      imgsz >= 320 &&
      imgsz <= 1280 &&
      imgsz % 32 === 0
    ),
    seed: !(Number.isInteger(seed) && seed >= 0),
  };
  const advBad = advancedProblems(adv);
  const formOk = !Object.values(bad).some(Boolean) && advBad.length === 0;
  const n: NewRun | null =
    setId && w && formOk
      ? {
          setId,
          weights: decode(w),
          epochs,
          imgsz,
          batch,
          seed,
          advanced: advancedToSend(adv),
          // Left out = the engine's own device.
          device: dev === device ? undefined : dev,
        }
      : null;
  const check = useStartCheck(session, n);
  const nameOfModel = useModelName(session);
  const code = check.error?.code;

  const pickedWeight = w.startsWith("pretrained:")
    ? weights.find((c) => `pretrained:${c.name}.pt` === w)
    : undefined;
  const model = w.startsWith("model:")
    ? models.find((m) => `model:${m.id}` === w)
    : undefined;
  const lent = w.startsWith("checkpoint:")
    ? runs.find((x) => `checkpoint:${x.id}` === w)
    : undefined;
  const namesDiffer =
    !!model && !!set && set.classes.some((c) => model.classes[c.no] !== c.name);
  const valMixed = check.warnings.find((x) => x.kind === "valMixed");
  const mine = models.filter((m) => m.runId !== null && m.kind === "best");
  const imported = models.filter((m) => m.source === "imported");
  const advSummary = `Patience ${adv.patience} · Workers ${adv.workers} · Optimizer ${
    adv.optimizer === "auto" ? r.optimizerAuto : adv.optimizer
  } · lr0 ${adv.lr0} · Mosaic ${adv.mosaic}`;

  const blocked =
    !n ||
    pending ||
    check.checking ||
    check.error !== null ||
    (pickedWeight !== undefined && pickedWeight.installed !== "yes");

  const row = (label: React.ReactNode, body: React.ReactNode) => (
    <>
      <span className={styles.lab}>{label}</span>
      <div className={styles.val}>{body}</div>
    </>
  );

  return (
    <Dialog
      width="var(--sheet-width-wide)"
      title={r.sheetTitle}
      onClose={onClose}
      footer={
        <>
          <span className={styles.foot}>{r.sheetFoot}</span>
          <Button onClick={onClose}>{r.cancel}</Button>
          <Button
            variant="primary"
            icon="play"
            disabled={blocked}
            onClick={() => n && onStart(n)}
          >
            {r.startNow}
          </Button>
        </>
      }
    >
      <div className={styles.form}>
        {row(
          r.set,
          <>
            <Select
              aria-label={r.set}
              value={setId}
              onChange={(e) => {
                setSetId(e.target.value);
                const s = usable.find((x) => x.set.id === e.target.value);
                if (s?.set.tile) setImgsz(s.set.tile.size);
              }}
            >
              {usable.map((s) => (
                <option key={s.set.id} value={s.set.id}>
                  {t.training.setOption(s.set.name, s.trainImages, s.valImages)}
                </option>
              ))}
            </Select>
            {code === "SET_FILES_MISSING" && (
              <Note
                tone="danger"
                actions={<Button onClick={onOpenSets}>{r.buildAgain}</Button>}
              >
                {r.noFiles}
              </Note>
            )}
            {code === "NO_TRAIN_BOXES" && (
              <Note tone="danger">{r.noBoxes}</Note>
            )}
          </>,
        )}
        {row(
          r.base,
          <>
            <Select
              aria-label={r.base}
              value={w}
              onChange={(e) => setW(e.target.value)}
            >
              {lent && (
                <option value={w}>{`${runName(lent.id)} · last.pt`}</option>
              )}
              {byFamily(weights).map(([family, ws]) => (
                <optgroup key={family} label={family}>
                  {ws.map((c) => (
                    // Weight components are named after their file (components.json).
                    <option key={c.name} value={`pretrained:${c.name}.pt`}>
                      {c.installed === "yes"
                        ? c.name
                        : `${c.name} · ${r.notDownloaded}`}
                    </option>
                  ))}
                </optgroup>
              ))}
              {mine.length > 0 && (
                <optgroup label={r.mine}>
                  {mine.map((m) => (
                    <option key={m.id} value={`model:${m.id}`}>
                      {nameOfModel(m)}
                    </option>
                  ))}
                </optgroup>
              )}
              {imported.length > 0 && (
                <optgroup label={r.imported}>
                  {imported.map((m) => (
                    <option key={m.id} value={`model:${m.id}`}>
                      {shortName(nameOfModel(m))}
                    </option>
                  ))}
                </optgroup>
              )}
            </Select>
            {pickedWeight && pickedWeight.installed !== "yes" && (
              <Note
                tone="warning"
                actions={
                  <Button
                    icon="download"
                    disabled={getting.includes(pickedWeight.name)}
                    onClick={() => onGetWeights(pickedWeight.name)}
                  >
                    {r.getNow}
                  </Button>
                }
              >
                {r.noWeights}
              </Note>
            )}
            {lent && (
              <span className={styles.help}>
                {r.fromLast(lent.checkpointEpoch ?? lent.epochsDone)}
              </span>
            )}
            {model?.runId && <span className={styles.help}>{r.fromBest}</span>}
            {namesDiffer && <Note tone="info">{r.namesDiffer}</Note>}
            {valMixed && (
              <Note tone="warning">{r.valMixed(valMixed.images)}</Note>
            )}
            {model && model.source === "imported" && (
              <Note tone="warning">{r.importedVal}</Note>
            )}
          </>,
        )}
        {row(
          <Term id="epochs" />,
          <NumberInput
            label={t.terms.epochs.name}
            value={Number.isNaN(epochs) ? null : epochs}
            min={1}
            max={10000}
            invalid={bad.epochs}
            onChange={setEpochs}
            onClear={() => setEpochs(NaN)}
          />,
        )}
        {row(
          <Term id="imageSize" />,
          <>
            <span className={styles.inline}>
              <NumberInput
                label={t.terms.imageSize.name}
                value={Number.isNaN(imgsz) ? null : imgsz}
                min={320}
                max={1280}
                step={32}
                invalid={bad.imgsz}
                onChange={setImgsz}
                onClear={() => setImgsz(NaN)}
              />
              <span className={styles.muted}>px</span>
            </span>
            {bad.imgsz ? (
              <span className={styles.bad}>{t.training.problems.imgsz}</span>
            ) : set?.tile ? (
              <span className={styles.help}>
                {set.tile.size === imgsz
                  ? r.sameTile(imgsz)
                  : r.imgszNotTile(imgsz, set.tile.size)}
              </span>
            ) : null}
          </>,
        )}
        {row(
          <Term id="batch" />,
          <Select
            aria-label={t.terms.batch.name}
            value={batch}
            onChange={(e) => setBatch(Number(e.target.value))}
          >
            {/* A batch from an earlier run that isn't in the list stays pickable. */}
            {[...new Set([...BATCHES, batch])].map((b) => (
              <option key={b} value={b}>
                {b === -1 ? t.training.batchAuto : b}
              </option>
            ))}
          </Select>,
        )}
        {row(
          r.device,
          <Select
            aria-label={r.device}
            value={dev}
            onChange={(e) => setDev(e.target.value)}
          >
            {[...new Set([device, "cpu"])].map((d) => (
              <option key={d} value={d}>
                {d.toUpperCase()}
              </option>
            ))}
          </Select>,
        )}
        <span />
        <button
          type="button"
          className={styles.advBtn}
          aria-expanded={more}
          onClick={() => setMore((m) => !m)}
        >
          <Icon name={more ? "chevron-down" : "chevron-right"} size="sm" />
          <b>{r.advanced}</b>
          {!more && <span className={styles.muted}>{advSummary}</span>}
        </button>
        {more && (
          <>
            <span />
            <div className={styles.adv}>
              {ADVANCED_FIELDS.map((f) => (
                <label key={f.key}>
                  <span>{advLabel[f.key]}</span>
                  <NumberInput
                    label={advLabel[f.key]}
                    value={Number.isNaN(adv[f.key]) ? null : adv[f.key]}
                    min={f.min}
                    max={f.max}
                    step={f.step}
                    invalid={advBad.includes(f.key)}
                    // Optimizer auto picks its own lr0 (Ultralytics), so the field says nothing then.
                    disabled={f.key === "lr0" && adv.optimizer === "auto"}
                    onChange={(v) => setAdv({ ...adv, [f.key]: round3(v) })}
                    onClear={() => setAdv({ ...adv, [f.key]: NaN })}
                  />
                </label>
              ))}
              <label>
                <span>Optimizer</span>
                <Select
                  value={adv.optimizer}
                  onChange={(e) =>
                    setAdv({
                      ...adv,
                      optimizer: e.target.value as AdvancedValues["optimizer"],
                    })
                  }
                >
                  <option value="auto">{r.optimizerAuto}</option>
                  <option value="SGD">SGD</option>
                  <option value="AdamW">AdamW</option>
                </Select>
              </label>
              <label>
                <Term id="seed" />
                <NumberInput
                  label={t.terms.seed.name}
                  value={Number.isNaN(seed) ? null : seed}
                  min={0}
                  invalid={bad.seed}
                  onChange={setSeed}
                  onClear={() => setSeed(NaN)}
                />
              </label>
              {advBad.length > 0 && (
                <span className={styles.bad} role="alert">
                  {advBad
                    .map((k) => {
                      const f = ADVANCED_FIELDS.find((x) => x.key === k)!;
                      return `${advLabel[k]} ${r.outOfRange(f.min, f.max)}`;
                    })
                    .join(" · ")}
                </span>
              )}
            </div>
          </>
        )}
      </div>
      {(error ??
        (check.error &&
          !["SET_FILES_MISSING", "NO_TRAIN_BOXES"].includes(check.error.code) &&
          !(
            code === "WEIGHTS_MISSING" &&
            pickedWeight &&
            pickedWeight.installed !== "yes"
          ) &&
          check.error)) && <ErrorNote error={(error ?? check.error)!} />}
    </Dialog>
  );
}

/** Ultralytics' own names (yolo CLI), the same in both languages. */
const advLabel: Record<(typeof ADVANCED_FIELDS)[number]["key"], string> = {
  patience: "Patience",
  workers: "Workers",
  lr0: "lr0",
  fliplr: "Flip LR",
  flipud: "Flip UD",
  degrees: "Degrees",
  scale: "Scale",
  mosaic: "Mosaic",
  mixup: "Mixup",
};
