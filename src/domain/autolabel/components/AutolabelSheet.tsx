import { useState } from "react";

import styles from "@/domain/autolabel/components/Autolabel.module.css";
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
import type { AppError } from "@/shared/api/common.dto";
import Button, { IconButton } from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Note } from "@/shared/components/ui/Feedback";
import { Field, Select, TextInput } from "@/shared/components/ui/Field";
import Segmented from "@/shared/components/ui/Segmented";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { shortName } from "@/utils/scores";
import { byFamily } from "@/utils/weights";

const BATCHES = [1, 4, 8, 16, 32];
const TILE = { size: 640, overlap: 0.2, mergeIou: 0.5 };
const norm = (s: string) => s.trim().toLowerCase();

/** A model on the sheet: where it comes from, its mode and its class choices. */
interface Row {
  ref: ModelRef;
  tile: typeof TILE | null;
  /** By model class number; undefined = not touched (name match or Discard). */
  picks: Record<number, ClassTarget | null>;
}

const refValue = (r: ModelRef) =>
  r.kind === "model" ? `model:${r.id}` : `pretrained:${r.file}`;

function refOf(v: string): ModelRef {
  const [kind, ...rest] = v.split(":");
  const x = rest.join(":");
  return kind === "model" ? { kind, id: x } : { kind: "pretrained", file: x };
}

/** Default class choice: the dataset class of the same name, else Discard (ADR-011 6). */
function defaultPick(name: string, classes: LabelClass[]): ClassTarget | null {
  const c = classes.find((k) => norm(k.name) === norm(name));
  return c ? { kind: "existing", classId: c.id } : null;
}

/** C1 sheet (prototype #autolabel). Counts come from Rust so the button equals the run. */
export default function AutolabelSheet({
  session,
  datasetId,
  scope: firstScope,
  selectedIds,
  unlabeledCount,
  allCount,
  models,
  weights,
  classes,
  firstModel,
  busy,
  pending,
  error,
  onStart,
  onClose,
}: Readonly<{
  session: string;
  datasetId: string;
  scope: Scope;
  selectedIds: string[];
  unlabeledCount: number;
  allCount: number;
  /** Trained and imported models. */
  models: Model[];
  /** Installed official weights. */
  weights: ComponentState[];
  classes: LabelClass[];
  firstModel: ModelRef | null;
  busy: boolean;
  pending: boolean;
  error: AppError | null;
  onStart: (n: NewAutolabel, label: string) => void;
  onClose: () => void;
}>) {
  const { t, locale } = useI18n();
  const al = t.autolabel;
  const [scope, setScope] = useState<Scope>(firstScope);
  const [addToHuman, setAddToHuman] = useState(false);
  const [redoReviewed, setRedoReviewed] = useState(false);
  const [rows, setRows] = useState<Row[]>(
    firstModel ? [{ ref: firstModel, tile: null, picks: {} }] : [],
  );
  const [more, setMore] = useState(false);
  const [conf, setConf] = useState(0.25);
  const [wbfIou, setWbfIou] = useState(0.55);
  const [perClassMax, setPerClassMax] = useState<number | null>(null);
  const [batch, setBatch] = useState<number | null>(null);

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

  const when = (ms: number) =>
    new Date(ms).toLocaleString(locale, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  const nameOf = (r: ModelRef) => {
    if (r.kind === "pretrained") return r.file.replace(/\.pt$/, "");
    const m = models.find((x) => x.id === r.id);
    if (!m) return "";
    return m.source === "imported"
      ? shortName(m.originalName ?? "")
      : `${when(m.createdAt)} · ${m.kind}`;
  };
  const kindOf = (r: ModelRef) =>
    r.kind === "pretrained"
      ? al.official
      : models.find((x) => x.id === r.id)?.source === "imported"
        ? al.imported
        : al.trained;

  const picksOf = (i: number): (ClassTarget | null)[] =>
    (names[i] ?? []).map((n, k) =>
      k in rows[i].picks ? rows[i].picks[k] : defaultPick(n, classes),
    );
  const used = new Set(rows.map((r) => refValue(r.ref)));
  const trained = models.filter((m) => m.source === "run");
  const imported = models.filter((m) => m.source === "imported");
  const canAdd =
    weights.some((w) => !used.has(`pretrained:${w.name}.pt`)) ||
    models.some((m) => !used.has(`model:${m.id}`));

  const n = groups ? targetCount(groups, { addToHuman, redoReviewed }) : 0;
  const classesReady = rows.every((_, i) => names[i] !== undefined);
  const emptyModel = rows.some(
    (_, i) => names[i] !== undefined && picksOf(i).every((p) => p === null),
  );
  const tiled = rows.some((r) => r.tile);
  const minutes = Math.max(
    1,
    Math.round((n * rows.length * (tiled ? 4 : 1)) / 30),
  );
  const tileOk = rows.every(
    (r) =>
      !r.tile ||
      (Number.isInteger(r.tile.size) &&
        r.tile.size >= 320 &&
        r.tile.size <= 1280 &&
        r.tile.size % 32 === 0 &&
        r.tile.overlap >= 0 &&
        r.tile.overlap <= 0.5 &&
        r.tile.mergeIou >= 0.1 &&
        r.tile.mergeIou <= 0.9),
  );
  const numbersOk =
    conf >= 0 &&
    conf <= 1 &&
    wbfIou >= 0 &&
    wbfIou <= 1 &&
    (perClassMax === null ||
      (Number.isInteger(perClassMax) && perClassMax >= 1));
  const ready =
    !busy &&
    !pending &&
    n > 0 &&
    rows.length > 0 &&
    classesReady &&
    !emptyModel &&
    tileOk &&
    numbersOk;

  const setRow = (i: number, f: (r: Row) => Row) =>
    setRows((rs) => rs.map((r, k) => (k === i ? f(r) : r)));
  const num = (v: string) => (v === "" ? NaN : Number(v));

  const submit = () => {
    if (!ready) return;
    const picked: PickedModel[] = rows.map((r, i) => ({
      weights: r.ref,
      tile: r.tile,
      classes: picksOf(i),
    }));
    const label = rows
      .map((r) => nameOf(r.ref) + (r.tile ? al.tileSuffix : ""))
      .join(" + ");
    onStart(
      {
        datasetId,
        scope,
        imageIds: scope === "selected" ? selectedIds : [],
        addToHuman,
        redoReviewed,
        models: picked,
        conf,
        wbfIou,
        perClassMax,
        batch,
      },
      label,
    );
  };

  const summary = groups && [
    groups.none > 0 && al.partNone(groups.none),
    groups.auto > 0 && al.partAuto(groups.auto),
    groups.autoReviewed > 0 &&
      (redoReviewed
        ? al.partRedo(groups.autoReviewed)
        : al.partSkipRev(groups.autoReviewed)),
    groups.human > 0 &&
      (addToHuman ? al.partAdd(groups.human) : al.partSkipHuman(groups.human)),
  ];

  return (
    <Dialog
      width="var(--sheet-width-wide)"
      title={al.title}
      description={al.desc}
      onClose={onClose}
      footer={
        <>
          <span className={styles.summary}>
            {al.total(n)}
            {summary && summary.some(Boolean) && (
              <> ({summary.filter(Boolean).join(" · ")})</>
            )}
            {" · "}
            {al.models(rows.length)} · {al.eta(minutes)}
          </span>
          <Button onClick={onClose}>{al.cancel}</Button>
          <Button
            variant="primary"
            icon="sparkles"
            disabled={!ready}
            onClick={submit}
          >
            {al.start(n)}
          </Button>
        </>
      }
    >
      <fieldset className={styles.group}>
        <legend>{al.target}</legend>
        <div className={styles.radios3}>
          <Radio
            name="scope"
            checked={scope === "selected"}
            disabled={selectedIds.length === 0}
            onChange={() => setScope("selected")}
            label={al.selected(selectedIds.length)}
            hint={selectedIds.length === 0 ? al.selectFirst : undefined}
          />
          <Radio
            name="scope"
            checked={scope === "unlabeled"}
            onChange={() => setScope("unlabeled")}
            label={al.unlabeled(unlabeledCount)}
          />
          <Radio
            name="scope"
            checked={scope === "all"}
            onChange={() => setScope("all")}
            label={al.all(allCount)}
          />
        </div>
      </fieldset>

      {groups && groups.human > 0 && (
        <fieldset className={styles.group}>
          <legend>{al.human(groups.human)}</legend>
          <div className={styles.radios2}>
            <Radio
              name="human"
              checked={!addToHuman}
              onChange={() => setAddToHuman(false)}
              label={al.skipDefault}
              hint={al.keepHuman}
            />
            <Radio
              name="human"
              checked={addToHuman}
              onChange={() => setAddToHuman(true)}
              label={al.add}
              hint={al.addHint}
            />
          </div>
          <p className={styles.hint}>{al.humanNote(groups.humanMixed)}</p>
        </fieldset>
      )}
      {groups && groups.auto > 0 && (
        <fieldset className={styles.group}>
          <legend>{al.autoUnrev(groups.auto)}</legend>
          <p className={styles.hint}>{al.autoUnrevNote}</p>
        </fieldset>
      )}
      {groups && groups.autoReviewed > 0 && (
        <fieldset className={styles.group}>
          <legend>{al.autoRev(groups.autoReviewed)}</legend>
          <div className={styles.radios2}>
            <Radio
              name="redo"
              checked={!redoReviewed}
              onChange={() => setRedoReviewed(false)}
              label={al.skipDefault}
              hint={al.keepReviewed}
            />
            <Radio
              name="redo"
              checked={redoReviewed}
              onChange={() => setRedoReviewed(true)}
              label={al.redo}
              hint={al.redoHint}
            />
          </div>
          <p className={styles.hint}>{al.revNote}</p>
        </fieldset>
      )}

      <fieldset className={styles.group}>
        <legend className={styles.legendRow}>
          <span>{al.models(rows.length)}</span>
          {canAdd && (
            <Select
              aria-label={al.addModel}
              value=""
              onChange={(e) =>
                e.target.value &&
                setRows((rs) => [
                  ...rs,
                  { ref: refOf(e.target.value), tile: null, picks: {} },
                ])
              }
            >
              <option value="">{al.addModel}</option>
              {byFamily(weights).map(([family, ws]) => (
                <optgroup key={family} label={family}>
                  {ws.map(
                    (w) =>
                      !used.has(`pretrained:${w.name}.pt`) && (
                        <option key={w.name} value={`pretrained:${w.name}.pt`}>
                          {al.modelOption(w.name, al.official)}
                        </option>
                      ),
                  )}
                </optgroup>
              ))}
              {trained.length > 0 && (
                <optgroup label={t.models.group.mine}>
                  {trained.map(
                    (m) =>
                      !used.has(`model:${m.id}`) && (
                        <option key={m.id} value={`model:${m.id}`}>
                          {al.modelOption(
                            nameOf({ kind: "model", id: m.id }),
                            al.trained,
                          )}
                        </option>
                      ),
                  )}
                </optgroup>
              )}
              {imported.length > 0 && (
                <optgroup label={t.models.group.imported}>
                  {imported.map(
                    (m) =>
                      !used.has(`model:${m.id}`) && (
                        <option key={m.id} value={`model:${m.id}`}>
                          {al.modelOption(
                            nameOf({ kind: "model", id: m.id }),
                            al.imported,
                          )}
                        </option>
                      ),
                  )}
                </optgroup>
              )}
            </Select>
          )}
        </legend>
        {rows.map((r, i) => {
          const list = names[i];
          const picks = list ? picksOf(i) : [];
          const unmatched = list
            ? list.filter((nm) => !defaultPick(nm, classes)).length
            : 0;
          return (
            <div key={refValue(r.ref)} className={styles.model}>
              <div className={styles.modelHead}>
                <b>{nameOf(r.ref)}</b>
                <span className={styles.pill}>{kindOf(r.ref)}</span>
                <span className={styles.sp} />
                <Segmented
                  label={al.mode}
                  value={r.tile ? "tile" : "full"}
                  onChange={(v) =>
                    setRow(i, (x) => ({
                      ...x,
                      tile: v === "tile" ? { ...TILE } : null,
                    }))
                  }
                  options={[
                    { value: "full", label: al.full },
                    { value: "tile", label: al.tile },
                  ]}
                />
                {rows.length > 1 && (
                  <IconButton
                    icon="close"
                    label={al.remove}
                    onClick={() =>
                      setRows((rs) => rs.filter((_, k) => k !== i))
                    }
                  />
                )}
              </div>
              {r.tile && (
                <>
                  <div className={styles.cols3}>
                    <Field label={al.tileSize}>
                      <TextInput
                        type="number"
                        step={32}
                        min={320}
                        max={1280}
                        value={Number.isNaN(r.tile.size) ? "" : r.tile.size}
                        onChange={(e) =>
                          setRow(i, (x) => ({
                            ...x,
                            tile: { ...x.tile!, size: num(e.target.value) },
                          }))
                        }
                      />
                    </Field>
                    <Field label={al.overlap}>
                      <span className={styles.unit}>
                        <TextInput
                          type="number"
                          step={5}
                          min={0}
                          max={50}
                          value={
                            Number.isNaN(r.tile.overlap)
                              ? ""
                              : Math.round(r.tile.overlap * 100)
                          }
                          onChange={(e) =>
                            setRow(i, (x) => ({
                              ...x,
                              tile: {
                                ...x.tile!,
                                overlap: num(e.target.value) / 100,
                              },
                            }))
                          }
                        />
                        <span>%</span>
                      </span>
                    </Field>
                    <Field label={al.mergeIou}>
                      <TextInput
                        type="number"
                        step={0.05}
                        min={0.1}
                        max={0.9}
                        value={
                          Number.isNaN(r.tile.mergeIou) ? "" : r.tile.mergeIou
                        }
                        onChange={(e) =>
                          setRow(i, (x) => ({
                            ...x,
                            tile: { ...x.tile!, mergeIou: num(e.target.value) },
                          }))
                        }
                      />
                    </Field>
                  </div>
                  <p className={styles.hint}>{al.tileNote}</p>
                </>
              )}
              {!list ? (
                <p className={styles.hint}>{al.loadingClasses}</p>
              ) : (
                <>
                  <p className={styles.hint}>
                    {unmatched > 0
                      ? al.classesUnmatched(unmatched)
                      : al.classesMatched(list.length)}
                  </p>
                  <ul className={styles.classes}>
                    {list.map((nm, k) => {
                      const p = picks[k];
                      const v = !p
                        ? ""
                        : p.kind === "new"
                          ? "new"
                          : `existing:${p.classId}`;
                      return (
                        <li key={k}>
                          <span className={styles.cname}>{nm}</span>
                          <span aria-hidden>→</span>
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
                              setRow(i, (row) => ({
                                ...row,
                                picks: { ...row.picks, [k]: next },
                              }));
                            }}
                          >
                            <option value="">{al.discard}</option>
                            {classes.map((c) => (
                              <option key={c.id} value={`existing:${c.id}`}>
                                {al.existing(c.name)}
                              </option>
                            ))}
                            {!classes.some(
                              (c) => norm(c.name) === norm(nm),
                            ) && <option value="new">{al.newClass}</option>}
                          </Select>
                        </li>
                      );
                    })}
                  </ul>
                  {picks.every((p) => p === null) && (
                    <Note tone="warning">{al.noClasses}</Note>
                  )}
                </>
              )}
            </div>
          );
        })}
        {rows.length > 1 && (
          <p className={styles.hint}>{al.wbfNote(rows.length)}</p>
        )}
      </fieldset>

      <button
        type="button"
        className={styles.more}
        aria-expanded={more}
        onClick={() => setMore((m) => !m)}
      >
        {al.advanced}
      </button>
      {more && (
        <div className={styles.cols2}>
          <Field label={al.conf}>
            <TextInput
              type="number"
              step={0.05}
              min={0}
              max={1}
              value={Number.isNaN(conf) ? "" : conf}
              onChange={(e) => setConf(num(e.target.value))}
            />
            <span className={styles.hint}>{al.confNote}</span>
          </Field>
          <Field label={al.wbfIou}>
            <TextInput
              type="number"
              step={0.05}
              min={0}
              max={1}
              disabled={rows.length < 2}
              value={Number.isNaN(wbfIou) ? "" : wbfIou}
              onChange={(e) => setWbfIou(num(e.target.value))}
            />
            {rows.length < 2 && (
              <span className={styles.hint}>{al.wbfOnlyMany}</span>
            )}
          </Field>
          <Field label={al.perClass}>
            <TextInput
              type="number"
              min={1}
              placeholder={al.noLimit}
              value={perClassMax ?? ""}
              onChange={(e) =>
                setPerClassMax(
                  e.target.value === "" ? null : num(e.target.value),
                )
              }
            />
          </Field>
          <Field label={al.batch}>
            <Select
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
            <span className={styles.hint}>{al.batchNote}</span>
          </Field>
        </div>
      )}
      {busy && <Note tone="warning">{al.busy}</Note>}
      {error && <ErrorNote error={error} />}
    </Dialog>
  );
}

function Radio({
  name,
  checked,
  disabled,
  onChange,
  label,
  hint,
}: Readonly<{
  name: string;
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
  label: string;
  hint?: string;
}>) {
  return (
    <label className={styles.radio} aria-disabled={disabled || undefined}>
      <input
        type="radio"
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
      />
      <span>
        <b>{label}</b>
        {hint && <span className={styles.hint}>{hint}</span>}
      </span>
    </label>
  );
}
