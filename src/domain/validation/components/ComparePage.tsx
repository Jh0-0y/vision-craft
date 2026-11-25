import { Menu } from "@tauri-apps/api/menu";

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
import SizeFields, { comboOk } from "@/domain/validation/components/SizeFields";
import type {
  CompareRow,
  useCompare,
} from "@/domain/validation/queries/compare";
import type { ValLive } from "@/domain/validation/queries/validation";
import Button from "@/shared/components/ui/Button";
import { Badge } from "@/shared/components/ui/Chip";
import { Checkbox, Select } from "@/shared/components/ui/Field";
import { EmptyState, ProgressBar } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { tileGrid } from "@/utils/autolabel";
import {
  bestOf,
  type Column,
  type Combo,
  COLUMNS,
  sortRows,
  valShare,
  valueOf,
} from "@/utils/evaluate";

/** One model's ticks in UI-50: Full with its Image Size, Tiled with Tile Size and Overlap. */
export interface Pick {
  full: boolean;
  tiled: boolean;
  fullSize: number;
  tileSize: number;
  overlap: number;
}

/** UI-50·51 state kept above the tabs; the sidebar's Compare Models goes back to `set`. */
export interface CompareUi {
  view: "set" | "res";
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
  precision: "P",
  recall: "R",
  f1: "F1",
};

/** UI-50 Compare Models setup and UI-51 its table. */
export default function ComparePage({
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
  const ev = t.evaluate;
  const al = t.autolabel;
  const failText = useFailText();
  const { gate, dialogs } = useEvalGate(gateProps, ev.engineCompare);
  const ready = all.filter((s) => s.set.files === "ready");
  const set = ready.find((s) => s.set.id === ui.setId) ?? ready[0];
  // First visit: the first two models at Full, their Trained Size.
  const pickOf = (m: Model, i: number): Pick =>
    ui.picks[m.id] ?? {
      full: i < 2,
      tiled: false,
      fullSize: m.imgsz,
      tileSize: m.imgsz,
      overlap: 20,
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
        overlap: p.overlap,
      });
  });
  const picked = new Set(combos.map((c) => c.modelId)).size;
  const firstTiled = combos.find((c) => c.mode === "tiled");
  const grid = firstTiled
    ? tileGrid(1920, 1080, firstTiled.size, firstTiled.overlap / 100)
    : null;
  const off =
    models.length < 2 ||
    combos.length === 0 ||
    !set ||
    !combos.every(comboOk) ||
    !!gateProps.engine?.updateNeeded;

  const run = () =>
    gate(async () => {
      compare.start(set!.set.id, combos);
      onUi({ ...ui, view: "res" });
    });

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

  const head = (
    <div className={sets.phead}>
      <h2>{t.shell.items.compare}</h2>
      <span className={sets.sp} />
      <Button
        icon="history"
        aria-haspopup="menu"
        onClick={() => void history()}
      >
        {ev.history}
      </Button>
      {compare.running ? (
        <Button onClick={() => void compare.stop()}>{ev.stop}</Button>
      ) : (
        <Button variant="primary" icon="play" disabled={off} onClick={run}>
          {ev.compareRun}
        </Button>
      )}
    </div>
  );

  if (models.length < 2 && ui.view === "set")
    return (
      <div className={sets.page}>
        {head}
        <EmptyState icon="chart-bar" title={ev.needTwo} />
      </div>
    );

  let body;
  if (ui.view === "res" && compare.shown) {
    const shown = compare.shown;
    const best = bestOf(shown.rows.map((r) => r.score));
    const order = compare.running
      ? shown.rows
      : sortRows(shown.rows, ui.sort.col, ui.sort.desc);
    const sortBy = (col: Column) =>
      onUi({
        ...ui,
        sort: { col, desc: ui.sort.col === col ? !ui.sort.desc : true },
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
              {COLUMNS.map((c) => (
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
              ))}
            </tr>
          </thead>
          <tbody>
            {order.map((r) => (
              <tr key={r.key}>
                <td className={styles.mname}>{nameOf(r.combo.modelId)}</td>
                <td className={runs.num}>{modeOf(r.combo)}</td>
                {r.score ? (
                  COLUMNS.map((c) => {
                    const v = valueOf(r.score!, c);
                    return (
                      <td
                        key={c}
                        className={`${sets.r} ${runs.num} ${best.get(c) === v ? styles.best : ""}`}
                      >
                        {v.toFixed(2)}
                      </td>
                    );
                  })
                ) : (
                  <td colSpan={COLUMNS.length}>{chip(r)}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  } else {
    body = (
      <div className={sets.pbody}>
        <div className={styles.fl}>
          <span className={styles.lab}>{ev.data}</span>
          {set ? (
            <Select
              className={styles.wide}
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
        </div>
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
              return (
                <tr key={m.id}>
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
                      {p.full ? (
                        <SizeFields
                          mode="full"
                          label={name}
                          size={p.fullSize}
                          overlap={0}
                          onSize={(v) => setPick(m, i, { fullSize: v })}
                          onOverlap={() => undefined}
                        />
                      ) : (
                        <span className={styles.muted}>—</span>
                      )}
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
                      {p.tiled ? (
                        <SizeFields
                          mode="tiled"
                          label={name}
                          size={p.tileSize}
                          overlap={p.overlap}
                          onSize={(v) => setPick(m, i, { tileSize: v })}
                          onOverlap={(v) => setPick(m, i, { overlap: v })}
                        />
                      ) : (
                        <span className={styles.muted}>—</span>
                      )}
                    </span>
                  </td>
                  <td className={`${sets.r} ${styles.muted}`}>{m.imgsz}px</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {firstTiled && grid && comboOk(firstTiled) && (
          <div className={styles.tex}>
            <Icon name="grid" size="sm" />
            <span>
              {al.tileExample(firstTiled.size, firstTiled.overlap)}{" "}
              <b>{al.tileCount(grid.x, grid.y)}</b>
            </span>
          </div>
        )}
        {!combos.every(comboOk) && (
          <span className={styles.err}>{al.sizeBad}</span>
        )}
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
