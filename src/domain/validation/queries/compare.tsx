import { useEffect, useEffectEvent, useRef, useState } from "react";

import { listValScores } from "@/domain/validation/apis/validation";
import type { ValScore } from "@/domain/validation/apis/validation.dto";
import type { useValidation } from "@/domain/validation/queries/validation";
import type { AppError } from "@/shared/api/common.dto";
import { type Combo, newValOf } from "@/utils/evaluate";

export type RowState = "wait" | "run" | "done" | "fail" | "stop";

export interface CompareRow {
  key: string;
  combo: Combo;
  state: RowState;
  valId: string | null;
  score: ValScore | null;
  /** Failed: the error code (`CLASS_MISMATCH`, a worker code …). */
  error: string | null;
}

/** One Compare Models run (UI-51), kept in History while the app runs. */
export interface Comparison {
  at: number;
  setId: string;
  rows: CompareRow[];
  stopped: boolean;
}

/** History keeps the last six (UI-50). */
const HISTORY = 6;
/** Seconds a row waits for a stopped job to let the worker go. */
const FREE_TRIES = 60;

/**
 * UI-50·51: measures each row with the validation job, one after another (one job at a time).
 * Lives above the tabs so a comparison goes on in another section.
 * shortcut: History is memory only (gone when the app quits, like the inbox); a table that
 * groups `val_scores` would keep it.
 */
export function useCompare(validation: ReturnType<typeof useValidation>) {
  const [shown, setShown] = useState<Comparison | null>(null);
  const [history, setHistory] = useState<Comparison[]>([]);
  const [running, setRunning] = useState(false);
  /** The last comparison that ran to its end (not stopped), for the end toast. */
  const [last, setLast] = useState<Comparison | null>(null);
  const cur = useRef<Comparison | null>(null);
  const stopping = useRef(false);
  const busyTries = useRef(0);

  const put = (c: Comparison) => {
    cur.current = c;
    setShown(c);
  };
  const patch = (key: string, o: Partial<CompareRow>) => {
    const c = cur.current!;
    put({
      ...c,
      rows: c.rows.map((r) => (r.key === key ? { ...r, ...o } : r)),
    });
  };
  const finish = () => {
    const c = cur.current!;
    const end = {
      ...c,
      stopped: stopping.current,
      rows: c.rows.map((r) =>
        r.state === "wait" || r.state === "run"
          ? { ...r, state: "stop" as const }
          : r,
      ),
    };
    put(end);
    setRunning(false);
    setHistory((h) => [end, ...h].slice(0, HISTORY));
    if (!end.stopped) setLast(end);
  };
  const next = async () => {
    const row = cur.current!.rows.find((r) => r.state === "wait");
    if (!row || stopping.current) {
      finish();
      return;
    }
    patch(row.key, { state: "run" });
    try {
      const valId = await validation.start(newValOf(row.combo), "compare");
      patch(row.key, { valId });
      // Stop pressed while this row was starting.
      if (stopping.current) void validation.stop();
    } catch (e) {
      const code = (e as AppError).code;
      // A job stopped by Stop … and Start lets the worker go a moment later (EvalGate).
      if (code === "JOB_BUSY" && busyTries.current++ < FREE_TRIES) {
        patch(row.key, { state: "wait" });
        setTimeout(() => void next(), 1000);
        return;
      }
      // Refused before the worker (class mismatch, missing files …): this row only.
      patch(row.key, { state: "fail", error: code });
      void next();
    }
  };

  const ended = useEffectEvent(async () => {
    const live = validation.live;
    const c = cur.current;
    if (!live?.end || live.source !== "compare" || !c) return;
    const row = c.rows.find((r) => r.valId === live.valId);
    if (row?.state !== "run") return;
    const st = live.end.state;
    if (st === "done") {
      const scores = await listValScores(row.combo.modelId).catch(() => []);
      const score = scores.find((s) => s.id === live.valId) ?? null;
      patch(row.key, score ? { state: "done", score } : { state: "stop" });
    } else if (st === "killed") {
      patch(row.key, { state: "stop" });
    } else {
      patch(row.key, { state: "fail", error: live.end.code ?? "" });
    }
    void next();
  });
  useEffect(() => {
    void ended();
  }, [validation.live?.end]);

  return {
    shown,
    history,
    running,
    ended: last,
    /** The row the worker is on. */
    current: running ? shown?.rows.find((r) => r.state === "run") : undefined,
    show: setShown,
    start: (setId: string, combos: Combo[]) => {
      stopping.current = false;
      busyTries.current = 0;
      put({
        at: Date.now(),
        setId,
        stopped: false,
        rows: combos.map((combo, i) => ({
          key: String(i),
          combo,
          state: "wait",
          valId: null,
          score: null,
          error: null,
        })),
      });
      setRunning(true);
      void next();
    },
    stop: async () => {
      stopping.current = true;
      // Between rows nothing runs: finish now; else the job's end finishes it.
      if (cur.current?.rows.some((r) => r.state === "run" && r.valId))
        await validation.stop();
      else finish();
    },
  };
}
