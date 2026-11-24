import { useState } from "react";

import sets from "@/domain/training/components/TrainingSets.module.css";
import styles from "@/domain/training/components/Training.module.css";
import type { ComponentState } from "@/domain/components/apis/components.dto";
import type {
  Model,
  NewRun,
  Run,
  StartWeights,
} from "@/domain/training/apis/run.dto";
import type { Defaults, SetItem } from "@/domain/training/apis/training.dto";
import ErrorNote from "@/domain/training/components/ErrorNote";
import type { AppError } from "@/shared/api/common.dto";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import Icon from "@/shared/components/ui/Icon";
import { Field, Select, TextInput } from "@/shared/components/ui/Field";
import { Note } from "@/shared/components/ui/Feedback";
import Term from "@/shared/components/ui/Term";
import { shortName } from "@/utils/scores";
import { byFamily } from "@/utils/weights";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

const BATCHES = [-1, 4, 8, 16, 32, 64];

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

/** S11: start a training run. `from` fills it from an earlier run or a lent checkpoint. */
export default function StartSheet({
  readySets,
  allSets,
  runs,
  models,
  weights,
  defaults,
  device,
  from,
  pending,
  error,
  onStart,
  onClose,
}: Readonly<{
  readySets: SetItem[];
  allSets: SetItem[];
  runs: Run[];
  models: Model[];
  weights: ComponentState[];
  defaults: Defaults;
  device: string;
  from: Partial<NewRun>;
  pending: boolean;
  error: AppError | null;
  onStart: (n: NewRun) => void;
  onClose: () => void;
}>) {
  const { t, locale } = useI18n();
  const tr = t.training;
  const firstPretrained = weights.find((w) => w.installed === "yes");
  const [setId, setSetId] = useState(
    from.setId && readySets.some((s) => s.set.id === from.setId)
      ? from.setId
      : (readySets[0]?.set.id ?? ""),
  );
  const [w, setW] = useState(
    from.weights
      ? encode(from.weights)
      : firstPretrained
        ? `pretrained:${firstPretrained.name}.pt`
        : "",
  );
  const [epochs, setEpochs] = useState(from.epochs ?? defaults.epochs);
  const [imgsz, setImgsz] = useState(
    from.imgsz ??
      readySets.find((s) => s.set.id === setId)?.set.tile?.size ??
      defaults.imgsz,
  );
  const [batch, setBatch] = useState(from.batch ?? defaults.batch);
  const [seed, setSeed] = useState(from.seed ?? defaults.trainSeed);
  const [tried, setTried] = useState(false);

  const when = (ms: number) =>
    new Date(ms).toLocaleString(locale, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  const setName = (runId: string) => {
    const r = runs.find((x) => x.id === runId);
    return allSets.find((s) => s.set.id === r?.setId)?.set.name ?? "";
  };
  const problems = {
    epochs: !(Number.isInteger(epochs) && epochs >= 1),
    imgsz: !(
      Number.isInteger(imgsz) &&
      imgsz >= 320 &&
      imgsz <= 1280 &&
      imgsz % 32 === 0
    ),
    seed: !(Number.isInteger(seed) && seed >= 0),
  };
  const bad = (k: keyof typeof problems) =>
    tried && problems[k] ? (
      <span className={sets.problem} role="alert">
        {tr.problems[k]}
      </span>
    ) : null;
  const num =
    (set: (n: number) => void) => (e: React.ChangeEvent<HTMLInputElement>) =>
      set(e.target.value === "" ? NaN : Number(e.target.value));
  const lent = from.weights?.kind === "checkpoint" ? from.weights : null;
  const lentRun = lent && runs.find((r) => r.id === lent.runId);
  const note = w.startsWith("checkpoint:")
    ? tr.newFromCheckpoint
    : w.startsWith("model:")
      ? tr.newFromModel
      : null;

  const imported = models.filter((m) => m.source === "imported");
  const pickedImport = imported.find((m) => `model:${m.id}` === w);
  const setClasses =
    readySets.find((s) => s.set.id === setId)?.set.classes ?? [];
  // Same-number classes carry over; different names still start there (handoff 6, S11w-imp).
  const namesDiffer =
    !!pickedImport &&
    setClasses.some((c) => pickedImport.classes[c.no] !== c.name);

  const submit = () => {
    setTried(true);
    if (!setId || !w || Object.values(problems).some(Boolean)) return;
    onStart({ setId, weights: decode(w), epochs, imgsz, batch, seed });
  };

  return (
    <Dialog
      width={560}
      title={tr.start}
      description={tr.sheetDesc}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{tr.cancel}</Button>
          <Button
            variant="primary"
            icon="play"
            disabled={pending || !setId || !w}
            onClick={submit}
          >
            {tr.start}
          </Button>
        </>
      }
    >
      <Field label={tr.set}>
        <Select value={setId} onChange={(e) => setSetId(e.target.value)}>
          {readySets.map((s) => (
            <option key={s.set.id} value={s.set.id}>
              {tr.setOption(s.set.name, s.trainImages, s.valImages)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={tr.weights}>
        <Select value={w} onChange={(e) => setW(e.target.value)}>
          {lent && (
            <option value={encode(lent)}>
              {tr.fromCheckpoint(
                when(lentRun?.createdAt ?? 0),
                setName(lent.runId),
                lentRun?.checkpointEpoch ?? 0,
              )}
            </option>
          )}
          {byFamily(weights).map(([family, ws]) => (
            <optgroup
              key={family}
              label={`${t.models.group.pretrained} · ${family}`}
            >
              {ws.map((c) => (
                <option
                  key={c.name}
                  // Weight components are named after their file (components.json).
                  value={`pretrained:${c.name}.pt`}
                  disabled={c.installed !== "yes"}
                >
                  {c.installed === "yes"
                    ? tr.pretrained(c.name)
                    : tr.notDownloaded(c.name)}
                </option>
              ))}
            </optgroup>
          ))}
          <optgroup label={t.models.group.mine}>
            {models.map(
              (m) =>
                m.runId !== null && (
                  <option key={m.id} value={`model:${m.id}`}>
                    {tr.myModel(
                      when(m.createdAt),
                      `${setName(m.runId)} · ${m.kind}`,
                    )}
                  </option>
                ),
            )}
          </optgroup>
          {imported.length > 0 && (
            <optgroup label={t.models.group.imported}>
              {imported.map((m) => (
                <option key={m.id} value={`model:${m.id}`}>
                  {t.models.pickerOption(
                    shortName(m.originalName ?? ""),
                    m.classes.length,
                  )}
                </option>
              ))}
            </optgroup>
          )}
        </Select>
      </Field>
      {pickedImport && (
        <Note tone="warning">{t.models.startWarnUnknownVal}</Note>
      )}
      {namesDiffer && <Note tone="warning">{t.models.startWarnNames}</Note>}
      {note && (
        <div className={styles.wnew} role="note">
          <Icon name="info" size="sm" />
          <span>
            <b>{note[0]}</b> {note[1]}
          </span>
        </div>
      )}
      <div className={sets.f2col}>
        <Field label={<Term id="epochs" />}>
          <TextInput
            type="number"
            min={1}
            value={Number.isNaN(epochs) ? "" : epochs}
            onChange={num(setEpochs)}
          />
          {bad("epochs")}
        </Field>
        <Field label={<Term id="batch" />}>
          <Select
            value={batch}
            onChange={(e) => setBatch(Number(e.target.value))}
          >
            {BATCHES.map((b) => (
              <option key={b} value={b}>
                {b === -1 ? tr.batchAuto : b}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <div className={sets.f2col}>
        <Field label={tr.imgsz}>
          <span className={sets.unit}>
            <TextInput
              type="number"
              step={32}
              min={320}
              max={1280}
              value={Number.isNaN(imgsz) ? "" : imgsz}
              onChange={num(setImgsz)}
            />
            <span>px</span>
          </span>
          {bad("imgsz")}
        </Field>
        <Field label={<Term id="seed" />}>
          <TextInput
            type="number"
            min={0}
            value={Number.isNaN(seed) ? "" : seed}
            onChange={num(setSeed)}
          />
          {bad("seed")}
        </Field>
      </div>
      <p className={sets.hint}>
        {tr.device} {device} · {tr.recommended}
      </p>
      {error && <ErrorNote error={error} />}
    </Dialog>
  );
}
