import { useState } from "react";

import { Menu } from "@tauri-apps/api/menu";

import styles from "@/domain/autolabel/components/Autolabel.module.css";
import {
  TileFields,
  TileNote,
  tileFieldsOk,
} from "@/domain/training/components/TileFields";
import type {
  ModelRef,
  NewAutolabel,
  PickedModel,
  Scope,
} from "@/domain/autolabel/apis/autolabel.dto";
import { targetCount } from "@/domain/autolabel/apis/autolabel.dto";
import {
  useAutolabelGroups,
  useModelClasses,
} from "@/domain/autolabel/queries/autolabel";
import type { ComponentState } from "@/domain/components/apis/components.dto";
import type { ClassTarget } from "@/domain/dataset/apis/dataset.dto";
import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import type { Model } from "@/domain/training/apis/run.dto";
import ErrorNote from "@/domain/training/components/ErrorNote";
import { useModelName } from "@/domain/training/queries/run";
import type { AppError } from "@/shared/api/common.dto";
import Button, { IconButton } from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import {
  Checkbox,
  Field,
  NumberInput,
  Select,
  Switch,
} from "@/shared/components/ui/Field";
import Icon from "@/shared/components/ui/Icon";
import Segmented from "@/shared/components/ui/Segmented";
import Term from "@/shared/components/ui/Term";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { sizeOk } from "@/utils/autolabel";
import { overlapShare, startOverlap } from "@/utils/trainingSet";
import { shortName } from "@/utils/scores";
import { byFamily } from "@/utils/weights";

const BATCHES = [1, 4, 8, 16, 32];
/** Official weights are trained at 640. */
const PRETRAINED_SIZE = 640;
const norm = (s: string) => s.trim().toLowerCase();

/** A model card: where it comes from, Full or Tiled, and its size (Image Size or Tile Size). */
interface Row {
  ref: ModelRef;
  tiled: boolean;
  size: number;
  /** Tiled only, px; null = the start value for the Tile Size (PM H12). */
  overlap: number | null;
}

const refValue = (r: ModelRef) =>
  r.kind === "model" ? `model:${r.id}` : `pretrained:${r.file}`;

/** Default class choice: the project class of the same name, else Ignore (ADR-011 6). */
function defaultPick(name: string, classes: LabelClass[]): ClassTarget | null {
  const c = classes.find((k) => norm(k.name) === norm(name));
  return c ? { kind: "existing", classId: c.id } : null;
}

/** UI-16 sheet. Counts come from Rust so the footer equals the run. */
export default function AutolabelSheet({
  session,
  datasetId,
  scope: firstScope,
  selectedIds,
  notReviewedCount,
  allCount,
  models,
  weights,
  classes,
  firstModel,
  training,
  busy,
  pending,
  error,
  engineReady,
  engineSize,
  onStart,
  onGetEngine,
  onViewComponents,
  onClose,
}: Readonly<{
  session: string;
  datasetId: string;
  scope: Scope;
  selectedIds: string[];
  notReviewedCount: number;
  allCount: number;
  /** Trained and imported models. */
  models: Model[];
  /** Installed official weights. */
  weights: ComponentState[];
  classes: LabelClass[];
  firstModel: ModelRef | null;
  /** A training run is going: autolabel waits for it. */
  training: boolean;
  busy: boolean;
  pending: boolean;
  error: AppError | null;
  engineReady: boolean;
  /** The engine's download size, "" when unknown. */
  engineSize: string;
  onStart: (n: NewAutolabel, label: string) => void;
  /** Get Now: install the engine, then start `n`. */
  onGetEngine: (n: NewAutolabel, label: string) => void;
  onViewComponents: () => void;
  onClose: () => void;
}>) {
  const { t } = useI18n();
  const nameOfModel = useModelName(session);
  const al = t.autolabel;

  const trainedSize = (r: ModelRef) =>
    r.kind === "model"
      ? (models.find((m) => m.id === r.id)?.imgsz ?? PRETRAINED_SIZE)
      : PRETRAINED_SIZE;
  const rowOf = (ref: ModelRef): Row => ({
    ref,
    tiled: false,
    size: trainedSize(ref),
    overlap: null,
  });
  const overlapOf = ({ ref, size, overlap }: Row) =>
    overlap ??
    startOverlap(
      size,
      ref.kind === "model" ? models.find((m) => m.id === ref.id) : undefined,
    );

  const [scope, setScope] = useState<Scope>(firstScope);
  const [redoReviewed, setRedoReviewed] = useState(false);
  const [addToHuman, setAddToHuman] = useState(false);
  const [rows, setRows] = useState<Row[]>(
    firstModel ? [rowOf(firstModel)] : [],
  );
  /** By normalized model class name; missing = the default pick. */
  const [picks, setPicks] = useState<Record<string, ClassTarget | null>>({});
  const [more, setMore] = useState(false);
  const [conf, setConf] = useState<number | null>(0.25);
  const [wbfIou, setWbfIou] = useState<number | null>(0.55);
  const [mergeIou, setMergeIou] = useState<number | null>(0.5);
  /** UI-16 Edge Margin: 8 px suggested (A1 report; not measured, ADR-008). */
  const [edgeMargin, setEdgeMargin] = useState<number | null>(8);
  const [perClassMax, setPerClassMax] = useState<number | null>(null);
  const [batch, setBatch] = useState<number | null>(null);
  const [askEngine, setAskEngine] = useState<{
    n: NewAutolabel;
    label: string;
  } | null>(null);

  const groups = useAutolabelGroups(
    session,
    datasetId,
    scope,
    scope === "selected" ? selectedIds : [],
  );
  const names = useModelClasses(
    session,
    rows.map((r) => r.ref),
  );

  const nameOf = (r: ModelRef) => {
    if (r.kind === "pretrained") return r.file.replace(/\.pt$/, "");
    const m = models.find((x) => x.id === r.id);
    if (!m) return "";
    return shortName(nameOfModel(m));
  };
  const kindOf = (r: ModelRef) =>
    r.kind === "pretrained"
      ? al.official
      : models.find((x) => x.id === r.id)?.source === "imported"
        ? al.imported
        : al.mine;

  const pickOf = (name: string) =>
    norm(name) in picks ? picks[norm(name)] : defaultPick(name, classes);
  /** One table row per class name over all models, in model order. */
  const tableNames = [
    ...new Map(
      names.flatMap((ns) => ns ?? []).map((n) => [norm(n), n]),
    ).values(),
  ];

  const used = new Set(rows.map((r) => refValue(r.ref)));
  const trained = models.filter((m) => m.source === "run");
  const imported = models.filter((m) => m.source === "imported");
  const candidates: ModelRef[] = [
    ...byFamily(weights).flatMap(([, ws]) =>
      ws.map((w): ModelRef => ({ kind: "pretrained", file: `${w.name}.pt` })),
    ),
    ...trained.map((m): ModelRef => ({ kind: "model", id: m.id })),
    ...imported.map((m): ModelRef => ({ kind: "model", id: m.id })),
  ];
  const addable = candidates.filter((r) => !used.has(refValue(r)));

  const n = groups ? targetCount(groups, { addToHuman, redoReviewed }) : 0;
  const classesReady = rows.every((_, i) => names[i] !== undefined);
  const ignoredAll = rows.filter(
    (_, i) =>
      names[i] !== undefined && names[i].every((nm) => pickOf(nm) === null),
  );
  const tiled = rows.some((r) => r.tiled);
  const within = (v: number | null, lo: number, hi: number) =>
    v !== null && v >= lo && v <= hi;
  const rowOk = (r: Row) =>
    r.tiled ? tileFieldsOk(r.size, overlapOf(r)) : sizeOk(r.size);
  const numbersOk =
    within(conf, 0.05, 0.95) &&
    (rows.length < 2 || within(wbfIou, 0.3, 0.9)) &&
    (!tiled || within(mergeIou, 0.3, 0.9)) &&
    (!tiled || marginOk(edgeMargin)) &&
    (perClassMax === null ||
      (Number.isInteger(perClassMax) && perClassMax >= 1));
  const ready =
    !training &&
    !busy &&
    !pending &&
    n > 0 &&
    rows.length > 0 &&
    classesReady &&
    ignoredAll.length === 0 &&
    rows.every(rowOk) &&
    numbersOk;

  const setRow = (i: number, f: (r: Row) => Row) =>
    setRows((rs) => rs.map((r, k) => (k === i ? f(r) : r)));

  const addMenu = async () => {
    const item = (r: ModelRef) => ({
      id: refValue(r),
      text: `${nameOf(r)} (${kindOf(r)})`,
      action: () => setRows((rs) => [...rs, rowOf(r)]),
    });
    const groupsOf = [
      addable.filter((r) => r.kind === "pretrained"),
      addable.filter((r) =>
        trained.some((m) => refValue(r) === `model:${m.id}`),
      ),
      addable.filter((r) =>
        imported.some((m) => refValue(r) === `model:${m.id}`),
      ),
    ].filter((g) => g.length > 0);
    const menu = await Menu.new({
      items: groupsOf.flatMap((g, i) => [
        ...(i > 0 ? [{ item: "Separator" as const }] : []),
        ...g.map(item),
      ]),
    });
    await menu.popup();
  };

  const request = (): [NewAutolabel, string] => {
    const picked: PickedModel[] = rows.map((r, i) => ({
      weights: r.ref,
      tile: r.tiled
        ? {
            size: r.size,
            // Rust turns the share back into stride = size − overlap px (trainingSet.test).
            overlap: overlapShare(r.size, overlapOf(r)),
            mergeIou: mergeIou!,
            edgeMargin: edgeMargin!,
          }
        : null,
      imgsz: r.tiled ? null : r.size,
      classes: (names[i] ?? []).map(pickOf),
    }));
    const label = rows
      .map((r) => nameOf(r.ref) + (r.tiled ? ` ${al.tiled}` : ""))
      .join(" + ");
    return [
      {
        datasetId,
        scope,
        imageIds: scope === "selected" ? selectedIds : [],
        addToHuman,
        redoReviewed,
        models: picked,
        conf: conf!,
        wbfIou: wbfIou ?? 0.55,
        perClassMax,
        batch,
      },
      label,
    ];
  };
  const submit = () => {
    if (!ready) return;
    const [req, label] = request();
    if (engineReady) onStart(req, label);
    else setAskEngine({ n: req, label });
  };

  const fmt = (v: number | null) => (v === null ? al.noLimit : String(v));
  const summary = [
    `Confidence ${fmt(conf)}`,
    `${al.wbfIou} ${fmt(wbfIou)}`,
    `${al.mergeIou} ${fmt(mergeIou)}`,
    `${t.terms.edgeMargin.name} ${edgeMargin === null ? al.noLimit : `${edgeMargin}px`}`,
    `${al.perClass} ${fmt(perClassMax)}`,
    `Batch ${batch === null ? al.batchAuto : batch}`,
  ].join(" · ");

  return (
    <Dialog
      width="var(--sheet-width-wide)"
      title={al.title}
      onClose={onClose}
      footer={
        <>
          <span className={training ? styles.footErr : styles.summary}>
            {training ? al.training : al.footer(n)}
          </span>
          <Button onClick={onClose}>{al.cancel}</Button>
          <Button variant="primary" disabled={!ready} onClick={submit}>
            {al.start}
          </Button>
        </>
      }
    >
      <Field label={al.images} group help={al.skipHuman}>
        <div className={styles.stack}>
          <Segmented<Scope>
            label={al.scope}
            value={scope}
            onChange={setScope}
            options={[
              { value: "notReviewed", label: al.notReviewed(notReviewedCount) },
              {
                value: "selected",
                label: al.selected(selectedIds.length),
                disabled: selectedIds.length === 0,
              },
              { value: "all", label: al.all(allCount) },
            ]}
          />
          <Switch
            checked={redoReviewed}
            onChange={setRedoReviewed}
            label={
              <>
                {al.redo} <span className={styles.muted}>{al.redoHint}</span>
              </>
            }
          />
        </div>
      </Field>

      <Field label={al.models} group help={rows.length > 0 && al.modelsHelp}>
        <div className={styles.stack}>
          {rows.length === 0 && candidates.length === 0 && (
            <div className={styles.est}>
              <span>
                {al.noModels}
                <br />
                <span className={styles.muted}>{al.noModelsHint}</span>
              </span>
              <Button variant="primary" onClick={onViewComponents}>
                {al.getWeights}
              </Button>
            </div>
          )}
          {rows.map((r, i) => {
            const name = nameOf(r.ref);
            return (
              <div key={refValue(r.ref)} className={styles.card}>
                <div className={styles.cardHead}>
                  <Icon name="layers" size="sm" />
                  <b>{name}</b>
                  <span className={styles.pill}>{kindOf(r.ref)}</span>
                  <span className={styles.sp} />
                  <span className={styles.muted}>
                    {al.trainedSize(trainedSize(r.ref))}
                  </span>
                  <IconButton
                    icon="close"
                    label={al.remove(name)}
                    onClick={() =>
                      setRows((rs) => rs.filter((_, k) => k !== i))
                    }
                  />
                </div>
                <div className={styles.cardSet}>
                  <Segmented
                    label={al.mode}
                    value={r.tiled ? "tiled" : "full"}
                    onChange={(v) =>
                      setRow(i, (x) => ({ ...x, tiled: v === "tiled" }))
                    }
                    options={[
                      { value: "full", label: al.full },
                      { value: "tiled", label: al.tiled },
                    ]}
                  />
                  {r.tiled ? (
                    <span className={styles.fl}>
                      <TileFields
                        size={r.size}
                        overlap={overlapOf(r)}
                        auto={r.overlap === null}
                        onChange={(v) =>
                          setRow(i, (x) => ({
                            ...x,
                            ...(v.size !== undefined && { size: v.size }),
                            ...(v.overlap !== undefined && {
                              overlap: v.overlap,
                            }),
                          }))
                        }
                      />
                    </span>
                  ) : (
                    <span className={styles.fl}>
                      <Term id="imageSize" />
                      <NumberInput
                        label={t.terms.imageSize.name}
                        value={Number.isNaN(r.size) ? null : r.size}
                        min={320}
                        max={1920}
                        step={32}
                        invalid={!sizeOk(r.size)}
                        onChange={(v) => setRow(i, (x) => ({ ...x, size: v }))}
                        onClear={() => setRow(i, (x) => ({ ...x, size: NaN }))}
                      />
                      <span className={styles.muted}>px</span>
                    </span>
                  )}
                </div>
                {r.tiled ? (
                  <TileNote size={r.size} overlap={overlapOf(r)} />
                ) : (
                  !sizeOk(r.size) && (
                    <span className={styles.err} role="alert">
                      {al.sizeBad}
                    </span>
                  )
                )}
              </div>
            );
          })}
          {candidates.length > 0 && (
            <div>
              <Button
                icon="plus"
                disabled={addable.length === 0}
                onClick={() => void addMenu()}
              >
                {al.addModel}
              </Button>
            </div>
          )}
        </div>
      </Field>

      {rows.length > 0 && (
        <Field
          label={al.classes}
          group
          help={al.classesHelp}
          error={
            ignoredAll.length > 0 &&
            al.allIgnored(ignoredAll.map((r) => nameOf(r.ref)).join(", "))
          }
        >
          <table className={styles.mtab}>
            <thead>
              <tr>
                <th>{al.modelClass}</th>
                <th aria-hidden />
                <th>{al.project}</th>
              </tr>
            </thead>
            <tbody>
              {tableNames.map((nm) => {
                const p = pickOf(nm);
                const v = !p
                  ? ""
                  : p.kind === "new"
                    ? "new"
                    : `existing:${p.classId}`;
                return (
                  <tr key={norm(nm)} className={p ? undefined : styles.ign}>
                    <td className={styles.mono}>{nm}</td>
                    <td aria-hidden className={styles.arrow}>
                      →
                    </td>
                    <td>
                      <Select
                        aria-label={nm}
                        value={v}
                        onChange={(e) => {
                          const x = e.target.value;
                          const next: ClassTarget | null =
                            x === ""
                              ? null
                              : x === "new"
                                ? { kind: "new", name: nm }
                                : {
                                    kind: "existing",
                                    classId: x.slice("existing:".length),
                                  };
                          setPicks((ps) => ({ ...ps, [norm(nm)]: next }));
                        }}
                      >
                        {classes.map((c) => (
                          <option key={c.id} value={`existing:${c.id}`}>
                            {c.name}
                          </option>
                        ))}
                        {!classes.some((c) => norm(c.name) === norm(nm)) && (
                          <option value="new">{al.newClass(nm)}</option>
                        )}
                        <option value="">{al.ignore}</option>
                      </Select>
                    </td>
                  </tr>
                );
              })}
              {rows.map(
                (r, i) =>
                  names[i] === undefined && (
                    <tr key={`reading:${refValue(r.ref)}`}>
                      <td colSpan={3}>
                        <span className={styles.reading}>
                          {al.readingClasses(nameOf(r.ref))}
                        </span>
                      </td>
                    </tr>
                  ),
              )}
            </tbody>
          </table>
        </Field>
      )}

      <div className={styles.advRow}>
        <button
          type="button"
          className={styles.adv}
          aria-expanded={more}
          onClick={() => setMore((m) => !m)}
        >
          <Icon name={more ? "chevron-down" : "chevron-right"} size="sm" />
          <b>{al.advanced}</b>
          {!more && <span className={styles.muted}>{summary}</span>}
        </button>
      </div>
      {more && (
        <>
          <div className={styles.advGrid}>
            <Field label={<Term id="confidence" />} stacked>
              <NumberInput
                label={t.terms.confidence.name}
                value={conf}
                min={0.05}
                max={0.95}
                step={0.05}
                invalid={!within(conf, 0.05, 0.95)}
                onChange={(v) => setConf(round2(v))}
                onClear={() => setConf(null)}
              />
            </Field>
            <Field
              label={al.wbfIou}
              stacked
              help={rows.length < 2 ? al.wbfOnlyMany : undefined}
            >
              <NumberInput
                label={al.wbfIou}
                value={wbfIou}
                min={0.3}
                max={0.9}
                step={0.05}
                disabled={rows.length < 2}
                invalid={rows.length > 1 && !within(wbfIou, 0.3, 0.9)}
                onChange={(v) => setWbfIou(round2(v))}
                onClear={() => setWbfIou(null)}
              />
            </Field>
            <Field
              label={al.mergeIou}
              stacked
              help={tiled ? undefined : al.mergeOnlyTiled}
            >
              <NumberInput
                label={al.mergeIou}
                value={mergeIou}
                min={0.3}
                max={0.9}
                step={0.05}
                disabled={!tiled}
                invalid={tiled && !within(mergeIou, 0.3, 0.9)}
                onChange={(v) => setMergeIou(round2(v))}
                onClear={() => setMergeIou(null)}
              />
            </Field>
            <Field
              label={<Term id="edgeMargin" />}
              stacked
              help={tiled ? undefined : al.mergeOnlyTiled}
            >
              <span className={styles.fl}>
                <NumberInput
                  label={t.terms.edgeMargin.name}
                  value={edgeMargin}
                  min={0}
                  max={64}
                  disabled={!tiled}
                  invalid={tiled && !marginOk(edgeMargin)}
                  onChange={setEdgeMargin}
                  onClear={() => setEdgeMargin(null)}
                />
                <span className={styles.muted}>px</span>
              </span>
            </Field>
            <Field label={al.perClass} stacked>
              <NumberInput
                label={al.perClass}
                value={perClassMax}
                placeholder={al.noLimit}
                min={10}
                step={10}
                onChange={(v) => setPerClassMax(v < 1 ? null : v)}
                onClear={() => setPerClassMax(null)}
              />
            </Field>
            <Field label={<Term id="batch" />} stacked>
              <Select
                aria-label={t.terms.batch.name}
                value={batch ?? ""}
                onChange={(e) =>
                  setBatch(
                    e.target.value === "" ? null : Number(e.target.value),
                  )
                }
              >
                <option value="">{al.batchAuto}</option>
                {BATCHES.map((b) => (
                  <option key={b} value={b}>
                    {al.batchN(b)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Checkbox
            checked={addToHuman}
            onChange={(e) => setAddToHuman(e.target.checked)}
            label={al.addHuman}
          />
        </>
      )}
      {busy && !training && <p className={styles.err}>{al.busy}</p>}
      {error && <ErrorNote error={error} />}
      {askEngine && (
        <Dialog
          kind="alert"
          title={al.engineTitle}
          description={al.engineText(engineSize)}
          onClose={() => setAskEngine(null)}
          footer={
            <>
              <Button onClick={() => setAskEngine(null)}>{al.cancel}</Button>
              <Button onClick={onViewComponents}>{al.viewComponents}</Button>
              <Button
                variant="primary"
                onClick={() => onGetEngine(askEngine.n, askEngine.label)}
              >
                {al.getNow}
              </Button>
            </>
          }
        />
      )}
    </Dialog>
  );
}

/** Edge Margin: a whole number of pixels, 0~64 (the worker refuses others). */
const marginOk = (v: number | null) =>
  v !== null && Number.isInteger(v) && v >= 0 && v <= 64;

/** Steppers add 0.05 in floats; keep two decimals. */
const round2 = (v: number) => Math.round(v * 100) / 100;
