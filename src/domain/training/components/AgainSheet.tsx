import { useState } from "react";

import styles from "@/domain/training/components/Runs.module.css";
import type { Run } from "@/domain/training/apis/run.dto";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Band, Group } from "@/shared/components/ui/DialogParts";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { againChoices, runBanner, runChip } from "@/utils/trainingRun";

export type Again = "resume" | "new" | "same";

/** UI-42a Train Again: resume (when it can), a new run from these weights, or the same way. */
export default function AgainSheet({
  run,
  name,
  hasBest,
  pending,
  onPick,
  onClose,
}: Readonly<{
  run: Run;
  name: string;
  hasBest: boolean;
  pending: boolean;
  onPick: (a: Again) => void;
  onClose: () => void;
}>) {
  const { t } = useI18n();
  const r = t.runs;
  const c = againChoices(run, hasBest);
  const [pick, setPick] = useState<Again>(c.pick);
  const n = run.state === "done" ? run.epochs : run.epochsDone;
  const banner = runBanner(run);
  const why =
    c.resume === null && run.state !== "done"
      ? banner === "engineChanged"
        ? r.whyEngine
        : r.whyNot
      : null;
  const opts: [Again, string, string][] = [
    ...(c.resume !== null
      ? [
          ["resume", r.resume(c.resume), r.resumeText()] as [
            Again,
            string,
            string,
          ],
        ]
      : []),
    ...(c.newFrom
      ? [
          ["new", r.newFrom, r.newFromText(c.newFrom)] as [
            Again,
            string,
            string,
          ],
        ]
      : []),
    ["same", r.same, r.sameText],
  ];

  return (
    <Dialog
      size="sm"
      title={r.againTitle}
      description={`${r.againSub(name, r.chip[runChip(run)], n, run.epochs)}${
        c.newFrom ? ` · ${r.hasWeights(c.newFrom)}` : ""
      }`}
      busy={pending}
      onClose={onClose}
      footer={
        <>
          <Button disabled={pending} onClick={onClose}>
            {r.cancel}
          </Button>
          <Button variant="primary" busy={pending} onClick={() => onPick(pick)}>
            {r.continue}
          </Button>
        </>
      }
    >
      {why && <Band tone="neutral" title={why} />}
      <div role="radiogroup" aria-label={r.againTitle}>
        <Group>
          {opts.map(([k, title, text]) => (
            <label key={k} className={styles.choice}>
              <input
                type="radio"
                name="again"
                checked={pick === k}
                onChange={() => setPick(k)}
              />
              <b>{title}</b>
              <span>{text}</span>
            </label>
          ))}
        </Group>
      </div>
    </Dialog>
  );
}
