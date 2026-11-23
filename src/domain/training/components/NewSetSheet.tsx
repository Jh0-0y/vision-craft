import { useState } from "react";

import styles from "@/domain/training/components/TrainingSets.module.css";
import type { Dataset } from "@/domain/dataset/apis/dataset.dto";
import type {
  Defaults,
  NewTrainingSet,
} from "@/domain/training/apis/training.dto";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Field, TextInput } from "@/shared/components/ui/Field";
import Segmented from "@/shared/components/ui/Segmented";
import { Note } from "@/shared/components/ui/Feedback";
import type { AppError } from "@/shared/api/common.dto";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { errorMessage } from "@/utils/errorMessage";
import {
  type FormProblem,
  type SetForm,
  formProblems,
  strideFor,
  tileSettings,
} from "@/utils/trainingSet";

/** S08: a new training set from the dataset's current labels. */
export default function NewSetSheet({
  dataset,
  defaults,
  suggestedName,
  pending,
  error,
  onCreate,
  onClose,
}: Readonly<{
  dataset: Dataset;
  defaults: Defaults;
  suggestedName: string;
  pending: boolean;
  error: AppError | null;
  onCreate: (s: NewTrainingSet) => void;
  onClose: () => void;
}>) {
  const { t } = useI18n();
  const ts = t.trainingSets;
  const [f, setF] = useState<SetForm>({
    name: suggestedName,
    valPct: defaults.valPct,
    seed: defaults.seed,
    tile: false,
    tileSize: defaults.tileSize,
    tileStride: defaults.tileStride,
    keepPct: defaults.keepPct,
    emptySome: false,
    emptyTargetPct: defaults.emptyTargetPct,
    bgWarnPct: defaults.bgWarnPct,
  });
  const [tried, setTried] = useState(false);
  const problems = formProblems(f);
  const shown = (p: FormProblem) =>
    tried && problems.includes(p) ? (
      <span className={styles.problem} role="alert">
        {ts.problems[p]}
      </span>
    ) : null;
  const num =
    (key: keyof SetForm) => (e: React.ChangeEvent<HTMLInputElement>) =>
      setF({
        ...f,
        [key]: e.target.value === "" ? NaN : Number(e.target.value),
      });
  const included = dataset.labeledCount + dataset.negativeCount;
  const unlabeled = dataset.imageCount - included;

  const submit = () => {
    setTried(true);
    if (problems.length > 0) return;
    onCreate({
      name: f.name.trim(),
      datasetId: dataset.id,
      seed: f.seed,
      valPct: f.valPct,
      tile: tileSettings(f),
      bgWarnPct: f.bgWarnPct,
    });
  };

  return (
    <Dialog
      width={560}
      title={ts.sheetTitle}
      description={ts.sheetDesc(dataset.name)}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{ts.cancel}</Button>
          <Button variant="primary" disabled={pending} onClick={submit}>
            {ts.create}
          </Button>
        </>
      }
    >
      <Field label={ts.name}>
        <TextInput
          autoFocus
          value={f.name}
          onChange={(e) => setF({ ...f, name: e.target.value })}
        />
        {shown("name")}
      </Field>
      <div className={styles.f2col}>
        <Field label={ts.valPct}>
          <span className={styles.unit}>
            <TextInput
              type="number"
              min={1}
              max={50}
              value={Number.isNaN(f.valPct) ? "" : f.valPct}
              onChange={num("valPct")}
            />
            <span>%</span>
          </span>
          {shown("valPct")}
        </Field>
        <Field label={ts.seed}>
          <span className={styles.unit}>
            <TextInput
              type="number"
              min={0}
              value={Number.isNaN(f.seed) ? "" : f.seed}
              onChange={num("seed")}
            />
            <span>{ts.seedHint}</span>
          </span>
          {shown("seed")}
        </Field>
      </div>
      <div className={styles.tilerow}>
        <Field group label={ts.tile}>
          <Segmented
            label={ts.tile}
            value={f.tile ? "on" : "off"}
            options={[
              { value: "off", label: ts.off },
              { value: "on", label: ts.on },
            ]}
            onChange={(v) => setF({ ...f, tile: v === "on" })}
          />
        </Field>
        <Field label={ts.tileSize}>
          <TextInput
            type="number"
            step={32}
            min={320}
            max={1280}
            disabled={!f.tile}
            value={Number.isNaN(f.tileSize) ? "" : f.tileSize}
            onChange={(e) => {
              const size = Number(e.target.value);
              setF({ ...f, tileSize: size, tileStride: strideFor(size) });
            }}
          />
        </Field>
        <Field label={ts.tileStride}>
          <TextInput
            type="number"
            min={1}
            disabled={!f.tile}
            value={Number.isNaN(f.tileStride) ? "" : f.tileStride}
            onChange={num("tileStride")}
          />
        </Field>
      </div>
      {shown("tileSize")}
      {shown("tileStride")}
      <details className={styles.advanced}>
        <summary>{ts.advanced}</summary>
        <p className={styles.hint}>{ts.recommended}</p>
        <Field label={ts.keepPct}>
          <span className={styles.unit}>
            <TextInput
              type="number"
              step={5}
              min={5}
              max={100}
              disabled={!f.tile}
              value={Number.isNaN(f.keepPct) ? "" : f.keepPct}
              onChange={num("keepPct")}
            />
            <span>{ts.keepPctUnit}</span>
          </span>
          {shown("keepPct")}
        </Field>
        <div className={styles.f2col}>
          <Field group label={ts.emptyTiles}>
            <Segmented
              label={ts.emptyTiles}
              value={f.emptySome ? "some" : "all"}
              options={[
                { value: "all", label: ts.emptyAll, disabled: !f.tile },
                { value: "some", label: ts.emptySome, disabled: !f.tile },
              ]}
              onChange={(v) => setF({ ...f, emptySome: v === "some" })}
            />
          </Field>
          <Field label={ts.emptyTarget}>
            <span className={styles.unit}>
              <TextInput
                type="number"
                step={5}
                min={5}
                max={50}
                disabled={!f.tile || !f.emptySome}
                value={Number.isNaN(f.emptyTargetPct) ? "" : f.emptyTargetPct}
                onChange={num("emptyTargetPct")}
              />
              <span>%</span>
            </span>
            {shown("emptyTargetPct")}
          </Field>
        </div>
        <Field label={ts.bgWarn}>
          <span className={styles.unit}>
            <TextInput
              type="number"
              step={5}
              min={10}
              max={90}
              value={Number.isNaN(f.bgWarnPct) ? "" : f.bgWarnPct}
              onChange={num("bgWarnPct")}
            />
            <span>%</span>
          </span>
          {shown("bgWarnPct")}
        </Field>
      </details>
      <div className={styles.est}>
        <div>
          <b className={styles.num}>{ts.estImages(included)}</b>
          <span>
            {ts.estImagesSub(dataset.labeledCount, dataset.negativeCount)}
          </span>
        </div>
      </div>
      <p className={styles.hint}>
        {unlabeled > 0 && (
          <>
            {ts.unlabeledNote(unlabeled)}
            <br />
          </>
        )}
        {ts.completeNote}
      </p>
      {error && <Note tone="danger">{errorMessage(error, t.errors)}</Note>}
    </Dialog>
  );
}
