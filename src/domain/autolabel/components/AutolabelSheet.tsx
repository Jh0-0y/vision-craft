import { useState } from "react";

import { Menu } from "@tauri-apps/api/menu";

import styles from "@/domain/autolabel/components/Autolabel.module.css";
import { tileFieldsOk, tileOk } from "@/domain/training/components/TileFields";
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
  Advanced,
  Band,
  Group,
  Heading,
  Inset,
  Kv,
  Row,
  focusFirstInvalid,
} from "@/shared/components/ui/DialogParts";
import { NumberInput, Select, Switch } from "@/shared/components/ui/Field";
import Segmented from "@/shared/components/ui/Segmented";
import Term from "@/shared/components/ui/Term";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import {
  AUTOLABEL_ADVANCED,
  autolabelAdvancedChanged,
  sizeOk,
} from "@/utils/autolabel";
import { overlapOk, overlapShare, startOverlap } from "@/utils/trainingSet";
import { shortName } from "@/utils/scores";
import { byFamily } from "@/utils/weights";

const BATCHES = [1, 4, 8, 16, 32];
/** Official weights are trained at 640. */
const PRETRAINED_SIZE = 640;
const D = AUTOLABEL_ADVANCED;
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
  engineInstalling,
  engineDone,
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
  engineInstalling: boolean;
  /** Engine bytes downloaded so far, "" when unknown. */
  engineDone: string;
  /** The engine's download size, "" when unknown. */
  engineSize: string;
  onStart: (n: NewAutolabel, label: string) => void;
  /** Get Now: installs the engine only; Start stays the person's (D3, vc-pm). */
  onGetEngine: () => void;
  onViewComponents: () => void;
  onClose: () => void;
}>) {
  const { t } = useI18n();
  const nameOfModel = useModelName(session);
  const al = t.autolabel;
  const ns = t.trainingSets.sheet;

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
  const [addToHuman, setAddToHuman] = useState(D.addToHuman);
  const [rows, setRows] = useState<Row[]>(
    firstModel ? [rowOf(firstModel)] : [],
  );
  /** By normalized model class name; missing = the default pick. */
  const [picks, setPicks] = useState<Record<string, ClassTarget | null>>({});
  const [more, setMore] = useState(false);
  const [conf, setConf] = useState(D.conf);
  const [wbfIou, setWbfIou] = useState(D.wbfIou);
  const [mergeIou, setMergeIou] = useState(D.mergeIou);
  const [edgeMargin, setEdgeMargin] = useState(D.edgeMargin);
  const [perClassMax, setPerClassMax] = useState(D.perClassMax);
  const [batch, setBatch] = useState(D.batch);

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
  /** Class names of the models that would bring nothing: their selects are the wrong values. */
  const badNames = new Set(
    rows.flatMap((r, i) =>
      ignoredAll.includes(r) ? (names[i] ?? []).map(norm) : [],
    ),
  );
  const firstBad = tableNames.find((nm) => badNames.has(norm(nm)));
  const tiled = rows.some((r) => r.tiled);
  const within = (v: number | null, lo: number, hi: number) =>
    v !== null && v >= lo && v <= hi;
  const rowOk = (r: Row) =>
    r.tiled ? tileFieldsOk(r.size, overlapOf(r)) : sizeOk(r.size);
  const perClassOk =
    perClassMax === null || (Number.isInteger(perClassMax) && perClassMax >= 1);
  const numberChecks = [
    within(conf, 0.05, 0.95),
    rows.length < 2 || within(wbfIou, 0.3, 0.9),
    !tiled || within(mergeIou, 0.3, 0.9),
    !tiled || marginOk(edgeMargin),
    perClassOk,
  ];
  const advFixes = numberChecks.filter((ok) => !ok).length;
  const fixes =
    advFixes +
    rows.filter((r) => !rowOk(r)).length +
    (ignoredAll.length > 0 ? 1 : 0);
  // D9: wrong values keep Start on (it goes to the first one); only what can't run turns it off.
  const canRun =
    !training &&
    !busy &&
    !pending &&
    engineReady &&
    n > 0 &&
    rows.length > 0 &&
    classesReady;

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
  const submit = (dialog: HTMLElement | null) => {
    if (!canRun || focusFirstInvalid(dialog)) return;
    if (fixes > 0) {
      // The wrong value is in the folded advanced box: open it, then land on it.
      if (advFixes > 0 && !more) {
        setMore(true);
        requestAnimationFrame(() => focusFirstInvalid(dialog));
      }
      return;
    }
    const [req, label] = request();
    onStart(req, label);
  };

  const adv = {
    conf,
    wbfIou,
    mergeIou,
    edgeMargin,
    perClassMax,
    batch,
    addToHuman,
  };
  const changed = autolabelAdvancedChanged(adv);
  const reset = () => {
    setConf(D.conf);
    setWbfIou(D.wbfIou);
    setMergeIou(D.mergeIou);
    setEdgeMargin(D.edgeMargin);
    setPerClassMax(D.perClassMax);
    setBatch(D.batch);
    setAddToHuman(D.addToHuman);
  };
  const f = t.runs.form;
  const picked = tableNames.map((nm) => [nm, pickOf(nm)] as const);
  const newNames = picked
    .filter(([, p]) => p?.kind === "new")
    .map(([nm]) => nm);
  const ignoredNames = picked.filter(([, p]) => p === null).map(([nm]) => nm);
  const status = training
    ? { tone: "danger" as const, text: al.training }
    : busy
      ? { tone: "danger" as const, text: al.busy }
      : rows.length === 0
        ? { tone: "warning" as const, text: al.noModelsStatus }
        : fixes > 0
          ? { tone: "danger" as const, text: t.dialog.toFix(fixes) }
          : !engineReady
            ? { tone: "warning" as const, text: al.engineFirst }
            : { text: al.footer(n) };

  return (
    <Dialog
      size="lg"
      title={al.title}
      description={al.desc}
      status={status}
      busy={pending}
      onClose={onClose}
      aside={
        <>
          <Heading>{al.makes}</Heading>
          <div className={styles.sumHead}>
            <b className={styles.big}>{t.project.imageCount(n)}</b>
            <span className={styles.muted}>{al.scopeNote}</span>
          </div>
          <Kv
            rows={[
              [
                al.models,
                rows.length ? rows.map((r) => nameOf(r.ref)).join(" + ") : "—",
              ],
              [
                al.mode2,
                rows.length
                  ? rows
                      .map((r) => `${r.tiled ? al.tiled : al.full} ${r.size}`)
                      .join(" + ")
                  : "—",
              ],
              [al.newClasses, al.countOf(newNames.length, newNames.join(", "))],
              [
                al.ignored,
                al.countOf(ignoredNames.length, ignoredNames.join(", ")),
              ],
              [f.adv, changed ? f.changed(changed) : f.advDefault],
            ]}
          />
        </>
      }
      footer={
        <>
          <Button disabled={pending} onClick={onClose}>
            {al.cancel}
          </Button>
          <Button
            variant="primary"
            disabled={!canRun}
            busy={pending}
            onClick={(e) => submit(e.currentTarget.closest("dialog"))}
          >
            {al.start}
          </Button>
        </>
      }
    >
      {!engineReady && (
        <Band
          tone="warning"
          title={al.engineNeed(engineSize)}
          action={
            <Button
              icon="download"
              busy={engineInstalling}
              onClick={onGetEngine}
            >
              {al.getNow}
            </Button>
          }
        >
          {engineInstalling
            ? al.engineBandGetting(engineDone, engineSize)
            : al.engineBand}{" "}
          <Button
            variant="plain"
            className={styles.inlineBtn}
            onClick={onViewComponents}
          >
            {al.viewComponents}
          </Button>
        </Band>
      )}
      {error && <ErrorNote error={error} />}

      <Group title={al.images}>
        <Row label={al.scope} help={al.skipHuman} wide>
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
        </Row>
        <Row label={al.redo} help={al.redoHint}>
          <Switch
            label={null}
            aria-label={al.redo}
            checked={redoReviewed}
            onChange={setRedoReviewed}
          />
        </Row>
      </Group>

      <Group title={al.models} extra={rows.length > 0 && al.modelsHelpShort}>
        {rows.length === 0 && candidates.length === 0 && (
          <Row label={al.noModels} help={al.noModelsHint}>
            <Button onClick={onViewComponents}>{al.getWeights}</Button>
          </Row>
        )}
        {rows.flatMap((r, i) => {
          const name = nameOf(r.ref);
          const key = refValue(r.ref);
          const overlap = overlapOf(r);
          const head = [
            <Row
              key={key}
              label={name}
              help={`${kindOf(r.ref)} · ${al.trainedSize(trainedSize(r.ref))}`}
            >
              <IconButton
                icon="close"
                label={al.remove(name)}
                onClick={() => setRows((rs) => rs.filter((_, k) => k !== i))}
              />
            </Row>,
            <Row key={`${key}:mode`} label={al.mode2} sub>
              <Segmented
                label={`${name} ${al.mode2}`}
                value={r.tiled ? "tiled" : "full"}
                onChange={(v) =>
                  setRow(i, (x) => ({ ...x, tiled: v === "tiled" }))
                }
                options={[
                  { value: "full", label: al.full },
                  { value: "tiled", label: al.tiled },
                ]}
              />
            </Row>,
          ];
          if (!r.tiled)
            return [
              ...head,
              <Row
                key={`${key}:size`}
                label={<Term id="imageSize" />}
                sub
                error={!sizeOk(r.size) && al.sizeBad}
              >
                <NumberInput
                  label={`${name} ${t.terms.imageSize.name}`}
                  value={Number.isNaN(r.size) ? null : r.size}
                  min={320}
                  max={1920}
                  step={32}
                  unit="px"
                  invalid={!sizeOk(r.size)}
                  onChange={(v) => setRow(i, (x) => ({ ...x, size: v }))}
                  onClear={() => setRow(i, (x) => ({ ...x, size: NaN }))}
                />
              </Row>,
            ];
          return [
            ...head,
            <Row
              key={`${key}:tile`}
              label={<Term id="tileSize" />}
              sub
              error={!tileOk(r.size, 1920) && ns.tileBad(1920)}
            >
              <NumberInput
                label={`${name} ${t.terms.tileSize.name}`}
                value={Number.isNaN(r.size) ? null : r.size}
                min={320}
                max={1920}
                step={32}
                unit="px"
                invalid={!tileOk(r.size, 1920)}
                // A set overlap follows a valid tile down so it stays within half of it (TileFields).
                onChange={(v) =>
                  setRow(i, (x) =>
                    x.overlap !== null && tileOk(v, 1920) && x.overlap > v / 2
                      ? { ...x, size: v, overlap: Math.floor(v / 2) }
                      : { ...x, size: v },
                  )
                }
                onClear={() => setRow(i, (x) => ({ ...x, size: NaN }))}
              />
            </Row>,
            <Row
              key={`${key}:overlap`}
              label={<Term id="overlapPx" />}
              sub
              error={
                tileOk(r.size, 1920) &&
                !overlapOk(r.size, overlap) &&
                ns.overlapBad(r.size)
              }
            >
              <NumberInput
                label={`${name} ${t.terms.overlapPx.name}`}
                value={Number.isNaN(overlap) ? null : overlap}
                min={0}
                max={Number.isNaN(r.size) ? undefined : Math.floor(r.size / 2)}
                step={32}
                unit="px"
                invalid={!overlapOk(r.size, overlap)}
                onChange={(v) => setRow(i, (x) => ({ ...x, overlap: v }))}
                onClear={() => setRow(i, (x) => ({ ...x, overlap: NaN }))}
              />
            </Row>,
          ];
        })}
        {candidates.length > 0 && (
          <Inset>
            <Button
              variant="plain"
              icon="plus"
              disabled={addable.length === 0}
              onClick={() => void addMenu()}
            >
              {al.addModel}
            </Button>
          </Inset>
        )}
      </Group>

      {rows.length > 0 && (
        <Group title={al.classMatch} extra={al.classesHelp}>
          {tableNames.map((nm) => {
            const p = pickOf(nm);
            const v = !p
              ? ""
              : p.kind === "new"
                ? "new"
                : `existing:${p.classId}`;
            const bad = badNames.has(norm(nm));
            return (
              <Row
                key={norm(nm)}
                label={
                  <span className={styles.mono}>
                    {nm} <span className={styles.muted}>→</span>
                  </span>
                }
                short
                off={!p}
                error={
                  nm === firstBad &&
                  al.allIgnored(ignoredAll.map((r) => nameOf(r.ref)).join(", "))
                }
              >
                <Select
                  aria-label={nm}
                  aria-invalid={bad || undefined}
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
              </Row>
            );
          })}
          {rows.map(
            (r, i) =>
              names[i] === undefined && (
                <Row
                  key={`reading:${refValue(r.ref)}`}
                  label={al.readingClasses(nameOf(r.ref))}
                  off
                />
              ),
          )}
        </Group>
      )}

      <Advanced
        changed={changed}
        open={more}
        onToggle={() => setMore((m) => !m)}
        onReset={reset}
      >
        <Row
          label={<Term id="confidence" />}
          help={al.confHelp}
          changed={conf !== D.conf}
          error={!within(conf, 0.05, 0.95) && al.between(0.05, 0.95)}
        >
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
        </Row>
        <Row
          label={al.wbfIou}
          help={al.wbfOnlyMany}
          off={rows.length < 2}
          changed={wbfIou !== D.wbfIou}
          error={!numberChecks[1] && al.between(0.3, 0.9)}
        >
          <NumberInput
            label={al.wbfIou}
            value={wbfIou}
            min={0.3}
            max={0.9}
            step={0.05}
            disabled={rows.length < 2}
            invalid={!numberChecks[1]}
            onChange={(v) => setWbfIou(round2(v))}
            onClear={() => setWbfIou(null)}
          />
        </Row>
        <Row
          label={al.mergeIou}
          help={al.mergeOnlyTiled}
          off={!tiled}
          changed={mergeIou !== D.mergeIou}
          error={!numberChecks[2] && al.between(0.3, 0.9)}
        >
          <NumberInput
            label={al.mergeIou}
            value={mergeIou}
            min={0.3}
            max={0.9}
            step={0.05}
            disabled={!tiled}
            invalid={!numberChecks[2]}
            onChange={(v) => setMergeIou(round2(v))}
            onClear={() => setMergeIou(null)}
          />
        </Row>
        <Row
          label={<Term id="edgeMargin" />}
          help={al.mergeOnlyTiled}
          off={!tiled}
          changed={edgeMargin !== D.edgeMargin}
          error={!numberChecks[3] && al.marginBad}
        >
          <NumberInput
            label={t.terms.edgeMargin.name}
            value={edgeMargin}
            min={0}
            max={64}
            unit="px"
            disabled={!tiled}
            invalid={!numberChecks[3]}
            onChange={setEdgeMargin}
            onClear={() => setEdgeMargin(null)}
          />
        </Row>
        <Row
          label={al.perClass}
          changed={perClassMax !== D.perClassMax}
          error={!perClassOk && al.perClassBad}
        >
          <NumberInput
            label={al.perClass}
            value={perClassMax}
            placeholder={al.noLimit}
            min={10}
            step={10}
            invalid={!perClassOk}
            onChange={(v) => setPerClassMax(v < 1 ? null : v)}
            onClear={() => setPerClassMax(null)}
          />
        </Row>
        <Row label={<Term id="batch" />} short changed={batch !== D.batch}>
          <Select
            aria-label={t.terms.batch.name}
            value={batch ?? ""}
            onChange={(e) =>
              setBatch(e.target.value === "" ? null : Number(e.target.value))
            }
          >
            <option value="">{al.batchAuto}</option>
            {BATCHES.map((b) => (
              <option key={b} value={b}>
                {al.batchN(b)}
              </option>
            ))}
          </Select>
        </Row>
        <Row label={al.addHuman} changed={addToHuman !== D.addToHuman}>
          <Switch
            label={null}
            aria-label={al.addHuman}
            checked={addToHuman}
            onChange={setAddToHuman}
          />
        </Row>
      </Advanced>
    </Dialog>
  );
}

/** Edge Margin: a whole number of pixels, 0~64 (the worker refuses others). */
const marginOk = (v: number | null) =>
  v !== null && Number.isInteger(v) && v >= 0 && v <= 64;

/** Arrow keys add 0.05 in floats; keep two decimals. */
const round2 = (v: number) => Math.round(v * 100) / 100;
