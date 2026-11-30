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
import { useModelName, useStartCheck } from "@/domain/training/queries/run";
import type { AppError } from "@/shared/api/common.dto";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import {
  Advanced,
  Band,
  focusFirstInvalid,
  Group,
  Heading,
  Kv,
  Row,
} from "@/shared/components/ui/DialogParts";
import { NumberInput, Select } from "@/shared/components/ui/Field";
import Segmented from "@/shared/components/ui/Segmented";
import Term from "@/shared/components/ui/Term";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { errorMessage } from "@/utils/errorMessage";
import { shortName } from "@/utils/scores";
import {
  ADVANCED_FIELDS,
  advancedChanged,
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
  const { t, locale } = useI18n();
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
  // D9: only what can't be done turns Start off; wrong values keep it on and take focus there.
  const blocked =
    !setId ||
    !w ||
    pending ||
    check.checking ||
    check.error !== null ||
    (pickedWeight !== undefined && pickedWeight.installed !== "yes");

  const f = r.form;
  const fmt = (x: number) => x.toLocaleString(locale);
  const picked = usable.find((s) => s.set.id === setId);
  const family = pickedWeight
    ? byFamily(weights).find(([, ws]) => ws.includes(pickedWeight))?.[0]
    : undefined;
  const changed = advancedChanged(adv, seed, defaults.trainSeed);
  const advDef = advancedDefaults();
  // shortcut: a deleted newest run keeps its number in Rust but is not in `runs`; ask Rust for
  // the next number if that shows up.
  const nextNo = Math.max(0, ...runs.map((x) => x.no)) + 1;
  // shortcut: time per epoch of the last finished run on the same set, size, batch and device;
  // nothing shown without one. Move to Rust if the engine ever reports its own estimate.
  const like = runs
    .filter(
      (x) =>
        x.state === "done" &&
        x.endedAt !== null &&
        x.epochsDone > 0 &&
        x.setId === setId &&
        x.imgsz === imgsz &&
        x.batch === batch &&
        x.device === dev,
    )
    .sort((a, b) => b.createdAt - a.createdAt)[0];
  const etaMin =
    like && like.endedAt !== null && !bad.epochs
      ? Math.max(
          1,
          Math.round(
            ((like.endedAt - like.createdAt) / like.epochsDone / 60000) *
              epochs,
          ),
        )
      : null;
  const noWeights =
    pickedWeight !== undefined && pickedWeight.installed !== "yes";
  const setError =
    code === "SET_FILES_MISSING"
      ? f.noFilesRow
      : code === "NO_TRAIN_BOXES"
        ? r.noBoxes
        : undefined;
  const otherError =
    error ??
    (check.error &&
    !["SET_FILES_MISSING", "NO_TRAIN_BOXES"].includes(check.error.code) &&
    !(code === "WEIGHTS_MISSING" && noWeights)
      ? check.error
      : null);
  const fixes =
    Object.values(bad).filter(Boolean).length +
    advBad.length +
    (setError ? 1 : 0);
  const status = pending
    ? null
    : fixes > 0
      ? { tone: "danger" as const, text: t.dialog.toFix(fixes) }
      : noWeights
        ? { tone: "warning" as const, text: f.getFirst }
        : null;
  const advRow = (
    key: (typeof ADVANCED_FIELDS)[number]["key"],
    help?: string,
  ) => {
    const fd = ADVANCED_FIELDS.find((x) => x.key === key)!;
    // Optimizer auto picks its own lr0 (Ultralytics), so the field says nothing then.
    const off = key === "lr0" && adv.optimizer === "auto";
    return (
      <Row
        key={key}
        label={f.advLabels[key]}
        help={off ? f.lr0Help : help}
        off={off}
        changed={adv[key] !== advDef[key]}
        error={advBad.includes(key) ? r.outOfRange(fd.min, fd.max) : undefined}
      >
        <NumberInput
          label={f.advLabels[key]}
          value={Number.isNaN(adv[key]) ? null : adv[key]}
          min={fd.min}
          max={fd.max}
          step={fd.step}
          invalid={advBad.includes(key)}
          disabled={off}
          onChange={(v) => setAdv({ ...adv, [key]: round3(v) })}
          onClear={() => setAdv({ ...adv, [key]: NaN })}
        />
      </Row>
    );
  };

  return (
    <Dialog
      size="lg"
      title={r.sheetTitle}
      description={f.desc}
      busy={pending}
      onClose={onClose}
      status={status}
      aside={
        <>
          <Heading>{f.summary}</Heading>
          <b className={styles.big}>{r.runName(nextNo)}</b>
          <Kv
            rows={[
              [f.set, picked?.set.name ?? ""],
              [
                f.images,
                f.imageCount(
                  fmt((picked?.trainImages ?? 0) + (picked?.valImages ?? 0)),
                ),
              ],
              [f.classes, f.classCount(picked?.set.classes.length ?? 0)],
              ...(etaMin === null
                ? []
                : [[f.eta, f.etaValue(etaMin)] as [string, string]]),
            ]}
          />
        </>
      }
      footer={
        <>
          <Button disabled={pending} onClick={onClose}>
            {r.cancel}
          </Button>
          <Button
            variant="primary"
            icon="play"
            busy={pending}
            disabled={blocked && !pending}
            onClick={(e) => {
              const box = e.currentTarget.closest("dialog");
              if (!formOk && advBad.length > 0 && !more) {
                setMore(true);
                setTimeout(() => focusFirstInvalid(box));
                return;
              }
              if (focusFirstInvalid(box)) return;
              if (n) onStart(n);
            }}
          >
            {r.startNow}
          </Button>
        </>
      }
    >
      {code === "SET_FILES_MISSING" && (
        <Band
          tone="danger"
          title={f.noFilesTitle}
          action={<Button onClick={onOpenSets}>{r.buildAgain}</Button>}
        >
          {f.noFilesText}
        </Band>
      )}
      {code === "NO_TRAIN_BOXES" && <Band tone="danger" title={r.noBoxes} />}
      {otherError && (
        <Band tone="danger" title={errorMessage(otherError, t.errors)} />
      )}
      {noWeights && (
        <Band
          tone="warning"
          title={f.noWeightsTitle(pickedWeight.name)}
          action={
            <Button
              icon="download"
              disabled={getting.includes(pickedWeight.name)}
              onClick={() => onGetWeights(pickedWeight.name)}
            >
              {r.getNow}
            </Button>
          }
        >
          {f.noWeightsText}
        </Band>
      )}
      {valMixed && <Band tone="warning" title={r.valMixed(valMixed.images)} />}
      {model && model.source === "imported" && (
        <Band tone="warning" title={r.importedVal} />
      )}
      {namesDiffer && <Band tone="info" title={r.namesDiffer} />}

      <Group title={f.dataModel}>
        <Row
          label={f.set}
          help={
            picked &&
            f.setHelp(
              fmt(picked.trainImages),
              fmt(picked.valImages),
              picked.set.tile?.size ?? null,
            )
          }
          error={setError}
        >
          <Select
            aria-label={f.set}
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
        </Row>
        <Row
          label={f.base}
          help={
            pickedWeight
              ? `${family ?? ""} · ${pickedWeight.installed === "yes" ? f.got : f.notGot}`
              : lent
                ? r.fromLast(lent.checkpointEpoch ?? lent.epochsDone)
                : model?.runId
                  ? r.fromBest
                  : model
                    ? f.imported
                    : undefined
          }
        >
          <Select
            aria-label={f.base}
            value={w}
            onChange={(e) => setW(e.target.value)}
          >
            {lent && (
              <option value={w}>{`${runName(lent.id)} · last.pt`}</option>
            )}
            {byFamily(weights).map(([fam, ws]) => (
              <optgroup key={fam} label={fam}>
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
        </Row>
      </Group>

      <Group title={f.settings}>
        <Row
          label={<Term id="epochs" />}
          help={f.epochsHelp}
          error={bad.epochs ? r.outOfRange(1, 10000) : undefined}
        >
          <NumberInput
            label={t.terms.epochs.name}
            value={Number.isNaN(epochs) ? null : epochs}
            min={1}
            max={10000}
            invalid={bad.epochs}
            onChange={setEpochs}
            onClear={() => setEpochs(NaN)}
          />
        </Row>
        <Row
          label={<Term id="imageSize" />}
          help={
            set?.tile && !bad.imgsz
              ? set.tile.size === imgsz
                ? r.sameTile(imgsz)
                : r.imgszNotTile(imgsz, set.tile.size)
              : f.imgszHelp
          }
          error={bad.imgsz ? t.training.problems.imgsz : undefined}
        >
          <NumberInput
            label={t.terms.imageSize.name}
            value={Number.isNaN(imgsz) ? null : imgsz}
            min={320}
            max={1280}
            step={32}
            invalid={bad.imgsz}
            onChange={setImgsz}
            onClear={() => setImgsz(NaN)}
            unit="px"
          />
        </Row>
        <Row label={<Term id="batch" />} help={f.batchHelp}>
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
          </Select>
        </Row>
        <Row label={f.device} help={f.deviceHelp(dev) || undefined}>
          <Segmented
            label={f.device}
            value={dev}
            options={[...new Set([device, "cpu"])].map((d) => ({
              value: d,
              label: d.toUpperCase(),
            }))}
            onChange={setDev}
          />
        </Row>
      </Group>

      <Advanced
        changed={changed}
        open={more}
        onToggle={() => setMore((m) => !m)}
        onReset={() => {
          setAdv(advancedDefaults());
          setSeed(defaults.trainSeed);
        }}
      >
        {advRow("patience", f.patienceHelp)}
        {advRow("workers")}
        <Row label={f.optimizer} changed={adv.optimizer !== advDef.optimizer}>
          <Segmented
            label={f.optimizer}
            value={adv.optimizer}
            options={[
              { value: "auto", label: r.optimizerAuto },
              { value: "SGD", label: "SGD" },
              { value: "AdamW", label: "AdamW" },
            ]}
            onChange={(v) => setAdv({ ...adv, optimizer: v })}
          />
        </Row>
        {ADVANCED_FIELDS.filter(
          (x) => x.key !== "patience" && x.key !== "workers",
        ).map((x) => advRow(x.key))}
        <Row
          label={<Term id="seed" />}
          changed={seed !== defaults.trainSeed}
          error={
            bad.seed ? r.outOfRange(0, Number.MAX_SAFE_INTEGER) : undefined
          }
        >
          <NumberInput
            label={t.terms.seed.name}
            value={Number.isNaN(seed) ? null : seed}
            min={0}
            invalid={bad.seed}
            onChange={setSeed}
            onClear={() => setSeed(NaN)}
          />
        </Row>
      </Advanced>
    </Dialog>
  );
}
