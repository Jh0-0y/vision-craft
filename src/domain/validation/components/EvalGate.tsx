import { useState } from "react";

import type { AutolabelLive } from "@/domain/autolabel/queries/autolabel";
import type { EngineStatus } from "@/domain/engine/apis/engine.dto";
import type { Run, RunProgress } from "@/domain/training/apis/run.dto";
import { stopTraining } from "@/domain/training/queries/run";
import type { AppError } from "@/shared/api/common.dto";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { useStore } from "@/shared/store/rootStore";
import { errorMessage } from "@/utils/errorMessage";
import { jobFailKey } from "@/utils/modelReject";
import type { BusyJob } from "@/utils/trainingRun";

/** How long Stop … and Start waits for the worker to let go (TrainingPage's). */
const FREE_TRIES = 60;

export interface GateProps {
  busy: BusyJob | null;
  engine: EngineStatus | undefined;
  engineSize: string;
  autolabel: {
    live: AutolabelLive | null;
    running: boolean;
    stop: () => Promise<unknown>;
  };
  runs: Run[];
  progress: RunProgress | null;
  runName: (id: string) => string;
  /** Get Now: install the engine, then `then`. */
  onGetEngine: (then: () => void) => void;
  onViewComponents: () => void;
}

/**
 * UI-49·50 ④⑤: Run checks the engine (UI-38 dialog, Get Now then runs) and then another job
 * on the GPU (UI-39 dialog, Stop … and Start). `launch` may throw JOB_BUSY while a stopped job
 * lets go; it is tried again every second.
 */
export function useEvalGate(
  p: GateProps,
  engineText: (size: string) => string,
) {
  const { t } = useI18n();
  const r = t.runs;
  const toast = useStore((s) => s.toast);
  const [askEngine, setAskEngine] = useState<(() => void) | null>(null);
  const [askBusy, setAskBusy] = useState<(() => Promise<unknown>) | null>(null);
  const [freeing, setFreeing] = useState(false);
  const fail = (e: AppError) =>
    toast({ tone: "err", title: errorMessage(e, t.errors) });

  const gate = (launch: () => Promise<unknown>) => {
    if (!p.engine?.installed)
      setAskEngine(() => () => void launch().catch(fail));
    else if (p.busy !== null || p.autolabel.running) setAskBusy(() => launch);
    else void launch().catch(fail);
  };

  const running = p.runs.find((x) => x.state === "running");
  const stopAndStart = async (launch: () => Promise<unknown>) => {
    setFreeing(true);
    try {
      await (p.autolabel.running ? p.autolabel.stop() : stopTraining());
      for (let i = 0; ; i++) {
        try {
          await launch();
          return;
        } catch (e) {
          if ((e as AppError).code !== "JOB_BUSY" || i >= FREE_TRIES) throw e;
          await new Promise((ok) => setTimeout(ok, 1000));
        }
      }
    } catch (e) {
      fail(e as AppError);
    } finally {
      setFreeing(false);
      setAskBusy(null);
    }
  };
  const busyText = p.autolabel.running
    ? r.busyAutolabel(
        p.autolabel.live?.tally.done ?? 0,
        p.autolabel.live?.total ?? 0,
      )
    : running
      ? r.busyRun(
          p.runName(running.id),
          p.progress?.runId === running.id && p.progress.epoch
            ? p.progress.epoch
            : (running.checkpointEpoch ?? 0) + 1,
          running.epochs,
          running.checkpointEpoch,
        )
      : r.busyOther;

  const dialogs = (
    <>
      {askEngine && (
        <Dialog
          kind="alert"
          title={r.engineTitle}
          description={engineText(p.engineSize)}
          onClose={() => setAskEngine(null)}
          footer={
            <>
              <Button onClick={() => setAskEngine(null)}>{r.cancel}</Button>
              <Button onClick={p.onViewComponents}>
                {t.trainingSets.sheet.viewComponents}
              </Button>
              <Button
                variant="primary"
                icon="cpu"
                autoFocus
                onClick={() => {
                  const then = askEngine;
                  setAskEngine(null);
                  p.onGetEngine(then);
                }}
              >
                {t.trainingSets.sheet.getNow(p.engineSize)}
              </Button>
            </>
          }
        />
      )}
      {askBusy && (
        <Dialog
          kind="alert"
          title={r.busyTitle}
          description={busyText}
          onClose={() => !freeing && setAskBusy(null)}
          footer={
            <>
              <Button
                autoFocus
                disabled={freeing}
                onClick={() => setAskBusy(null)}
              >
                {r.cancel}
              </Button>
              {(p.autolabel.running || running) && (
                <Button
                  variant="primary"
                  disabled={freeing}
                  onClick={() => void stopAndStart(askBusy)}
                >
                  {p.autolabel.running
                    ? r.stopAutolabelStart
                    : r.stopRunStart(p.runName(running!.id))}
                </Button>
              )}
            </>
          }
        />
      )}
    </>
  );
  return { gate, dialogs };
}

/** A failed validation's line: a command's error code or a worker's (`class_mismatch` …). */
export function useFailText() {
  const { t } = useI18n();
  return (code: string) => {
    if (code === "CLASS_MISMATCH" || code === "class_mismatch")
      return t.evaluate.classMismatch;
    const own = (t.errors as Record<string, string>)[code];
    return own ?? t.scores.failed[jobFailKey(code)];
  };
}
