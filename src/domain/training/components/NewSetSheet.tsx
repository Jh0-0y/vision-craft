import { useState } from "react";

import styles from "@/domain/training/components/TrainingSets.module.css";
import type { Dataset } from "@/domain/dataset/apis/dataset.dto";
import type {
  Defaults,
  NewTrainingSet,
} from "@/domain/training/apis/training.dto";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Checkbox, Field, TextInput } from "@/shared/components/ui/Field";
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
  const [reviewedOnly, setReviewedOnly] = useState(true);
  const [tried, setTried] = useState(false);
  const [open, setOpen] = useState(false);
  const problems = formProblems(f);
  const recommended = {
    keepPct: defaults.keepPct,
    emptySome: false,
    emptyTargetPct: defaults.emptyTargetPct,
    bgWarnPct: defaults.bgWarnPct,
  };
  const changed = (
    Object.keys(recommended) as (keyof typeof recommended)[]
  ).filter((k) => f[k] !== recommended[k]).length;
  // Advanced values show their problem at once and block "Create" (S08-adv-err).
  const ADVANCED: FormProblem[] = ["keepPct", "emptyTargetPct", "bgWarnPct"];
  const live = (p: FormProblem) =>
    problems.includes(p) ? ts.problems[p] : undefined;
  const advancedBad = ADVANCED.some((p) => problems.includes(p));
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
  const LABEL = {
    keepPct: ts.keepPct,
    emptyTargetPct: ts.emptyTarget,
    bgWarnPct: ts.bgWarn,
  };
  const pct = (
    key: "keepPct" | "emptyTargetPct" | "bgWarnPct",
    min: number,
    max: number,
    disabled: boolean,
  ) => (
    <span className={styles.unit}>
      <TextInput
        type="number"
        step={5}
        min={min}
        max={max}
        disabled={disabled}
        aria-label={LABEL[key]}
        aria-invalid={problems.includes(key) || undefined}
        aria-describedby={problems.includes(key) ? `${key}-err` : undefined}
        value={Number.isNaN(f[key]) ? "" : f[key]}
        onChange={num(key)}
      />
      <span>%</span>
    </span>
  );
  const labeled = dataset.labeledCount + dataset.negativeCount;
  const unreviewed = labeled - dataset.reviewedCount;
  const included = reviewedOnly ? dataset.reviewedCount : labeled;
  const unlabeled = dataset.imageCount - labeled;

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
      reviewedOnly,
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
          <Button
            variant="primary"
            disabled={pending || advancedBad || included === 0}
            onClick={submit}
          >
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
      <div className={styles.advh}>
        <Button
          variant="plain"
          icon={open ? "chevron-down" : "chevron-right"}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {ts.advanced}
        </Button>
        {open ? (
          <>
            <span className={styles.sp} />
            <Button
              variant="plain"
              icon="undo"
              disabled={changed === 0}
              onClick={() => setF({ ...f, ...recommended })}
            >
              {ts.advancedReset}
            </Button>
          </>
        ) : (
          <span className={styles.sum}>
            {changed === 0 ? ts.advancedSame : ts.advancedChanged(changed)}
          </span>
        )}
      </div>
      {open && (
        <div className={styles.adv}>
          <AdvField
            label={ts.keepPct}
            range={ts.range(5, 100, defaults.keepPct)}
            desc={f.tile ? ts.keepPctDesc : ts.tileOnly}
            problem={live("keepPct")}
            errId="keepPct-err"
          >
            {pct("keepPct", 5, 100, !f.tile)}
          </AdvField>
          <AdvField
            group
            label={ts.emptyTiles}
            range={ts.recommendedAll}
            desc={f.tile ? ts.emptyTilesDesc : ts.tileOnly}
          >
            <Segmented
              label={ts.emptyTiles}
              value={f.emptySome ? "some" : "all"}
              options={[
                { value: "all", label: ts.emptyAll, disabled: !f.tile },
                { value: "some", label: ts.emptySome, disabled: !f.tile },
              ]}
              onChange={(v) => setF({ ...f, emptySome: v === "some" })}
            />
          </AdvField>
          {f.emptySome && (
            <AdvField
              sub
              label={ts.emptyTarget}
              range={ts.range(5, 50, defaults.emptyTargetPct)}
              desc={f.tile ? ts.emptyTargetDesc : ts.tileOnly}
              problem={live("emptyTargetPct")}
              errId="emptyTargetPct-err"
            >
              {pct("emptyTargetPct", 5, 50, !f.tile)}
            </AdvField>
          )}
          <AdvField
            label={ts.bgWarn}
            range={ts.range(10, 90, defaults.bgWarnPct)}
            desc={ts.bgWarnDesc}
            problem={live("bgWarnPct")}
            errId="bgWarnPct-err"
          >
            {pct("bgWarnPct", 10, 90, false)}
          </AdvField>
        </div>
      )}
      <Checkbox
        label={
          <>
            {ts.reviewedOnly}
            <span className={styles.checkSub}>
              {ts.reviewedOnlySub(dataset.reviewedCount, unreviewed)}
            </span>
          </>
        }
        checked={reviewedOnly}
        onChange={(e) => setReviewedOnly(e.target.checked)}
      />
      {included === 0 && reviewedOnly && labeled > 0 && (
        <Note tone="warning">{ts.noReviewed}</Note>
      )}
      <div className={styles.est}>
        <div>
          <b className={styles.num}>{ts.estImages(included)}</b>
          {!reviewedOnly && (
            <span>
              {ts.estImagesSub(dataset.labeledCount, dataset.negativeCount)}
            </span>
          )}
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

/** One advanced setting: label with its range and suggestion, the control, its meaning or problem. */
function AdvField({
  label,
  range,
  desc,
  problem,
  errId,
  group,
  sub,
  children,
}: Readonly<{
  label: string;
  range: string;
  desc: string;
  problem?: string;
  errId?: string;
  group?: boolean;
  sub?: boolean;
  children: React.ReactNode;
}>) {
  return (
    <div className={`${styles.afield} ${sub ? styles.asub : ""}`}>
      <div className={styles.alb}>
        <span>{label}</span>
        <span className={styles.rg}>{range}</span>
      </div>
      <div className={`${styles.ar} ${group ? styles.asg : ""}`}>
        {children}
        {problem ? (
          <span id={errId} className={styles.problem} role="alert">
            {problem}
          </span>
        ) : (
          <span className={styles.ds}>{desc}</span>
        )}
      </div>
    </div>
  );
}
