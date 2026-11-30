import { Fragment, useRef, useState } from "react";
import { Menu } from "@tauri-apps/api/menu";

import { TileNote } from "@/domain/training/components/TileFields";
import runs from "@/domain/training/components/Runs.module.css";
import sets from "@/domain/training/components/TrainingSets.module.css";
import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import type { Model } from "@/domain/training/apis/run.dto";
import type { SetItem } from "@/domain/training/apis/training.dto";
import cmp from "@/domain/validation/components/Compare.module.css";
import CompareDetail from "@/domain/validation/components/CompareDetail";
import styles from "@/domain/validation/components/Evaluate.module.css";
import {
  type GateProps,
  useEvalGate,
  useFailText,
} from "@/domain/validation/components/EvalGate";
import SizeFields, {
  comboOk,
  useComboErrors,
} from "@/domain/validation/components/SizeFields";
import type {
  CompareRow,
  useCompare,
} from "@/domain/validation/queries/compare";
import type { ValScore } from "@/domain/validation/apis/validation.dto";
import type { ValLive } from "@/domain/validation/queries/validation";
import Button from "@/shared/components/ui/Button";
import { Badge } from "@/shared/components/ui/Chip";
import {
  focusFirstInvalid,
  Group,
  Row,
} from "@/shared/components/ui/DialogParts";
import { Checkbox, Select } from "@/shared/components/ui/Field";
import { EmptyState, ProgressBar } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import StopConfirm from "@/shared/components/ui/StopConfirm";
import PageHead, {
  PageBack,
  PageHeadGrow,
} from "@/shared/components/ui/PageHead";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { startOverlap } from "@/utils/trainingSet";
import {
  apShort,
  bestOf,
  type Column,
  type Combo,
  COLUMNS,
  paramsShort,
  sortRows,
  tally,
  valShare,
  valueOf,
} from "@/utils/evaluate";

const PLAIN_HEAD = {
  tally: "TP/FP/FN",
  sizes: "AP S/M/L",
  params: "Params",
} as const;

/** A UI-51 cell; "—" for what a score from before P15a doesn't have. */
function cell(s: ValScore, c: Col): string {
  if (sortable(c)) {
    const v = valueOf(s, c);
    if (v === null) return "—";
    return c === "ms" ? String(Math.round(v)) : v.toFixed(2);
  }
  if (c === "tally") {
    const n = tally(s);
    return n ? `${n.tp}/${n.fp}/${n.fn}` : "—";
  }
  if (c === "sizes") {
    const a = s.detail?.size_ap;
    return a
      ? [a.small, a.medium, a.large]
          .map((x) => apShort(x["mAP50-95"]))
          .join("/")
      : "—";
  }
  return s.detail?.params ? paramsShort(s.detail.params) : "—";
}

/** One model's ticks in UI-50: Full with its Image Size, Tiled with Tile Size and Overlap. */
export interface Pick {
  full: boolean;
  tiled: boolean;
  fullSize: number;
  tileSize: number;
  /** px; left out = the start value for the Tile Size (PM H12). */
  overlap?: number;
}

/** UI-50·51·52 state kept above the tabs; the sidebar's Compare Models goes back to `set`. */
export interface CompareUi {
  view: "set" | "res" | "det";
  /** UI-52: the shown comparison's row key. */
  row?: string;
  setId?: string;
  picks: Record<string, Pick>;
  sort: { col: Column; desc: boolean };
}

export const COMPARE_UI: CompareUi = {
  view: "set",
  picks: {},
  sort: { col: "mAP50-95", desc: true },
};

const HEAD: Record<Column, string> = {
  mAP50: "mAP50",
  "mAP50-95": "50-95",
  mAP75: "AP75",
  precision: "P",
  recall: "R",
  f1: "F1",
  ms: "ms",
};
/** UI-51 columns in order: the sortable ones and three that only show a value. */
const COLS = [
  "mAP50",
  "mAP50-95",
  "mAP75",
  "precision",
  "recall",
  "f1",
  "tally",
  "sizes",
  "ms",
  "params",
] as const;
type Col = (typeof COLS)[number];
const sortable = (c: Col): c is Column =>
  (COLUMNS as readonly string[]).includes(c);

/** UI-50 Compare Models setup, UI-51 its table and UI-52 a row's detail. */
export default function ComparePage({
  session,
  classes,
  onOpenImage,
  models,
  modelName,
  sets: all,
  setLabel,
  compare,
  live,
  ui,
  onUi,
  gateProps,
}: Readonly<{
  session: string;
  classes: LabelClass[];
  onOpenImage: (imageId: string) => void;
  models: Model[];
  modelName: (m: Model) => string;
  sets: SetItem[];
  setLabel: (s: SetItem) => string;
  compare: ReturnType<typeof useCompare>;
  live: ValLive | null;
  ui: CompareUi;
  onUi: (u: CompareUi) => void;
  gateProps: GateProps;
}>) {
  const { t, locale } = useI18n();
  const [stopConfirm, setStopConfirm] = useState(false);
  const ev = t.evaluate;
  const al = t.autolabel;
  const failText = useFailText();
  const { gate, dialogs } = useEvalGate(gateProps, ev.engineCompare);
  const ready = all.filter((s) => s.set.files === "ready");
  const set = ready.find((s) => s.set.id === ui.setId) ?? ready[0];
  const bodyRef = useRef<HTMLDivElement>(null);
  const errorsOf = useComboErrors();
  // First visit: the first two models at Full, their Trained Size.
  const pickOf = (m: Model, i: number): Pick =>
    ui.picks[m.id] ?? {
      full: i < 2,
      tiled: false,
      fullSize: m.imgsz,
      tileSize: m.imgsz,
    };
  const setPick = (m: Model, i: number, o: Partial<Pick>) =>
    onUi({ ...ui, picks: { ...ui.picks, [m.id]: { ...pickOf(m, i), ...o } } });

  const combos: Combo[] = [];
  models.forEach((m, i) => {
    const p = pickOf(m, i);
    const base = { modelId: m.id, setId: set?.set.id ?? "" };
    if (p.full)
      combos.push({ ...base, mode: "full", size: p.fullSize, overlap: 0 });
    if (p.tiled)
      combos.push({
        ...base,
        mode: "tiled",
        size: p.tileSize,
        overlap: p.overlap ?? startOverlap(p.tileSize, m),
      });
  });
  const picked = new Set(combos.map((c) => c.modelId)).size;
  // Under the table (PM H12 3): the first right Tiled row's example; wrong ones say why under their row.
  const noted = combos.find((c) => c.mode === "tiled" && comboOk(c));
  const nBad = combos.reduce((n, c) => {
    const e = errorsOf(c);
    return n + Number(!!e.size) + Number(!!e.overlap);
  }, 0);
  // D9: wrong values keep Compare on and land on the first one; only what can't run is off.
  const off =
    models.length < 2 ||
    combos.length === 0 ||
    !set ||
    !!gateProps.engine?.updateNeeded;

  const run = () => {
    if (nBad > 0) {
      if (ui.view !== "set") onUi({ ...ui, view: "set" });
      requestAnimationFrame(() => focusFirstInvalid(bodyRef.current));
      return;
    }
    gate(async () => {
      compare.start(set!.set.id, combos);
      onUi({ ...ui, view: "res" });
    });
  };

  const nameOf = (id: string) => {
    const m = models.find((x) => x.id === id);
    return m ? modelName(m) : "—";
  };
  const modeOf = (c: Combo) =>
    c.mode === "full" ? ev.modeFull(c.size) : ev.modeTiled(c.size, c.overlap);
  const setName = (id: string) => {
    const s = all.find((x) => x.set.id === id);
    return s ? setLabel(s) : t.runs.deletedSet;
  };

  const history = async () => {
    const when = (ms: number) =>
      new Date(ms).toLocaleString(locale, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    const menu = await Menu.new({
      items: [
        { id: "head", text: ev.historyHead, enabled: false },
        ...(compare.history.length === 0
          ? [{ id: "none", text: ev.historyEmpty, enabled: false }]
          : compare.history.map((h, i) => ({
              id: `h${i}`,
              text: `${when(h.at)} — ${ev.historyRow(setName(h.setId), h.rows.length)}`,
              action: () => {
                compare.show(h);
                onUi({ ...ui, view: "res" });
              },
            }))),
      ],
    });
    await menu.popup();
  };

  const detailRow =
    ui.view === "det"
      ? compare.shown?.rows.find((r) => r.key === ui.row && r.score)
      : undefined;
  const head = (
    <PageHead>
      {detailRow ? (
        <>
          <PageBack onClick={() => onUi({ ...ui, view: "res" })}>
            {t.shell.items.compare}
          </PageBack>
          <h2>{nameOf(detailRow.combo.modelId)}</h2>
          <span className={`${runs.num} ${styles.muted}`}>
            {modeOf(detailRow.combo)}
          </span>
        </>
      ) : (
        <h2>{t.shell.items.compare}</h2>
      )}
      <PageHeadGrow />
      <Button
        icon="history"
        aria-haspopup="menu"
        onClick={() => void history()}
      >
        {ev.history}
      </Button>
      {detailRow ? null : compare.running ? (
        <>
          <Button onClick={() => setStopConfirm(true)}>
            {t.notify.job.stop}
          </Button>
          {stopConfirm && (
            <StopConfirm
              title={t.notify.job.ask(t.notify.job.names.compare)}
              text={t.notify.job.kept.val}
              onKeep={() => setStopConfirm(false)}
              onStop={() => {
                setStopConfirm(false);
                void compare.stop();
              }}
            />
          )}
        </>
      ) : (
        <Button variant="primary" icon="play" disabled={off} onClick={run}>
          {ev.compareRun}
        </Button>
      )}
    </PageHead>
  );

  if (models.length < 2 && ui.view === "set")
    return (
      <div className={sets.page}>
        {head}
        <EmptyState icon="chart-bar" title={ev.needTwo} />
      </div>
    );

  let body;
  if (detailRow) {
    body = (
      <div className={sets.pbody}>
        <CompareDetail
          session={session}
          detail={detailRow.score!.detail}
          classes={classes}
          onOpenImage={onOpenImage}
        />
      </div>
    );
  } else if (ui.view !== "set" && compare.shown) {
    const shown = compare.shown;
    const best = bestOf(shown.rows.map((r) => r.score));
    const order = compare.running
      ? shown.rows
      : sortRows(shown.rows, ui.sort.col, ui.sort.desc);
    const sortBy = (col: Column) =>
      onUi({
        ...ui,
        sort: {
          col,
          // ms: smaller is better, so it starts ascending.
          desc: ui.sort.col === col ? !ui.sort.desc : col !== "ms",
        },
      });
    const chip = (r: CompareRow) => {
      if (r.state === "run") {
        const pct =
          live?.valId === r.valId
            ? Math.round(valShare(live?.progress ?? null) * 100)
            : 0;
        return (
          <span className={styles.rowBar}>
            <Badge tone="accent">{ev.chip.run}</Badge>
            <div>
              <ProgressBar
                value={pct}
                max={100}
                label={`${nameOf(r.combo.modelId)} ${modeOf(r.combo)}`}
              />
            </div>
            <span className={runs.num}>{pct}%</span>
          </span>
        );
      }
      if (r.state === "fail")
        return (
          <span className={styles.rowBar}>
            <Badge tone="err">{ev.chip.fail}</Badge>
            <span>{failText(r.error ?? "")}</span>
          </span>
        );
      return (
        <Badge tone="neutral">
          {r.state === "wait" ? ev.chip.wait : ev.chip.stop}
        </Badge>
      );
    };
    body = (
      <div className={sets.pbody}>
        <p className={styles.muted}>{setName(shown.setId)}</p>
        <table className={sets.tbl}>
          <thead>
            <tr>
              <th>{ev.model}</th>
              <th>{ev.modeCol}</th>
              {COLS.map((c) =>
                !sortable(c) ? (
                  <th
                    key={c}
                    className={sets.r}
                    title={c === "tally" ? ev.tallyTip : undefined}
                  >
                    {PLAIN_HEAD[c]}
                  </th>
                ) : (
                  <th
                    key={c}
                    className={sets.r}
                    aria-sort={
                      !compare.running && ui.sort.col === c
                        ? ui.sort.desc
                          ? "descending"
                          : "ascending"
                        : undefined
                    }
                  >
                    <button
                      type="button"
                      className={styles.sortb}
                      disabled={compare.running}
                      aria-label={ev.sortBy(HEAD[c])}
                      onClick={() => sortBy(c)}
                    >
                      {HEAD[c]}
                      {!compare.running && ui.sort.col === c && (
                        <Icon
                          name={ui.sort.desc ? "arrow-down" : "arrow-up"}
                          size="sm"
                        />
                      )}
                    </button>
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {order.map((r) => {
              const open = () => onUi({ ...ui, view: "det", row: r.key });
              return (
                <tr
                  key={r.key}
                  className={r.score ? cmp.rowOpen : undefined}
                  onClick={r.score ? open : undefined}
                >
                  <td className={styles.mname}>
                    {r.score ? (
                      <button
                        type="button"
                        className={cmp.nameb}
                        aria-label={ev.openRow(
                          nameOf(r.combo.modelId),
                          modeOf(r.combo),
                        )}
                        onClick={(e) => {
                          e.stopPropagation();
                          open();
                        }}
                      >
                        {nameOf(r.combo.modelId)}
                      </button>
                    ) : (
                      nameOf(r.combo.modelId)
                    )}
                  </td>
                  <td className={runs.num}>{modeOf(r.combo)}</td>
                  {r.score ? (
                    COLS.map((c) => (
                      <td
                        key={c}
                        className={`${sets.r} ${runs.num} ${sortable(c) && best.get(c) !== undefined && best.get(c) === valueOf(r.score!, c) ? styles.best : ""}`}
                      >
                        {cell(r.score!, c)}
                      </td>
                    ))
                  ) : (
                    <td colSpan={COLS.length}>{chip(r)}</td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  } else {
    body = (
      <div ref={bodyRef} className={sets.pbody}>
        <Group>
          <Row label={ev.data}>
            {set ? (
              <Select
                aria-label={ev.data}
                value={set.set.id}
                onChange={(e) => onUi({ ...ui, setId: e.target.value })}
              >
                {ready.map((s) => (
                  <option key={s.set.id} value={s.set.id}>
                    {setLabel(s)}
                  </option>
                ))}
              </Select>
            ) : (
              <span className={styles.muted}>{ev.noSets}</span>
            )}
          </Row>
        </Group>
        <table className={sets.tbl}>
          <thead>
            <tr>
              <th>{ev.model}</th>
              <th>{ev.colFull}</th>
              <th>{ev.colTiled}</th>
              <th className={sets.r}>{ev.trainedCol}</th>
            </tr>
          </thead>
          <tbody>
            {models.map((m, i) => {
              const p = pickOf(m, i);
              const name = modelName(m);
              const tiledOverlap = p.overlap ?? startOverlap(p.tileSize, m);
              const fullErr = p.full
                ? errorsOf({ mode: "full", size: p.fullSize, overlap: 0 }).size
                : null;
              const tiledErr = p.tiled
                ? errorsOf({
                    mode: "tiled",
                    size: p.tileSize,
                    overlap: tiledOverlap,
                  })
                : null;
              const err = fullErr ?? tiledErr?.size ?? tiledErr?.overlap;
              return (
                <Fragment key={m.id}>
                  <tr>
                    <td>
                      <span className={styles.mname}>
                        <Icon name="layers" size="sm" />
                        {name}
                      </span>
                    </td>
                    <td>
                      <span className={styles.cell}>
                        <Checkbox
                          label=""
                          aria-label={ev.pick(name, al.full)}
                          checked={p.full}
                          onChange={() => setPick(m, i, { full: !p.full })}
                        />
                        <SizeFields
                          mode="full"
                          label={name}
                          size={p.fullSize}
                          overlap={0}
                          disabled={!p.full}
                          onChange={(v) =>
                            v.size !== undefined &&
                            setPick(m, i, { fullSize: v.size })
                          }
                        />
                      </span>
                    </td>
                    <td>
                      <span className={styles.cell}>
                        <Checkbox
                          label=""
                          aria-label={ev.pick(name, al.tiled)}
                          checked={p.tiled}
                          onChange={() => setPick(m, i, { tiled: !p.tiled })}
                        />
                        <SizeFields
                          mode="tiled"
                          label={name}
                          size={p.tileSize}
                          overlap={tiledOverlap}
                          auto={p.overlap === undefined}
                          disabled={!p.tiled}
                          onChange={(v) =>
                            setPick(m, i, {
                              ...(v.size !== undefined && { tileSize: v.size }),
                              ...(v.overlap !== undefined && {
                                overlap: v.overlap,
                              }),
                            })
                          }
                        />
                      </span>
                    </td>
                    <td className={`${sets.r} ${styles.muted}`}>{m.imgsz}px</td>
                  </tr>
                  {/* D9: the wrong value's sentence right under its row. */}
                  {err && (
                    <tr>
                      <td />
                      <td colSpan={3}>
                        <span className={styles.err} role="alert">
                          <Icon name="alert-circle" size="sm" />
                          {err}
                        </span>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        {noted && (
          <TileNote
            size={noted.size}
            overlap={noted.overlap}
            onOverlap={(overlap) => {
              const i = models.findIndex((m) => m.id === noted.modelId);
              setPick(models[i], i, { overlap });
            }}
          />
        )}
        {nBad > 0 && <span className={styles.err}>{ev.toFixRun(nBad)}</span>}
        {combos.length > 0 && (
          <p className={styles.muted}>{ev.rows(picked, combos.length)}</p>
        )}
      </div>
    );
  }

  return (
    <div className={sets.page}>
      {head}
      {body}
      {dialogs}
    </div>
  );
}
