import { useState } from "react";

import type { Dataset } from "@/domain/dataset/apis/dataset.dto";
import { useChooseDataset } from "@/domain/dataset/queries/dataset";
import styles from "@/domain/workspace/components/Workspace.module.css";
import { usePickWorkspace } from "@/domain/workspace/queries/workspace";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Radio } from "@/shared/components/ui/Field";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** UI-06: an older folder with data in more than one dataset (ADR-012 decision 4). The project
 * can't be used until one is picked, so the sheet has no Cancel: Esc does nothing and the way
 * out is opening another project. */
export default function PickDataset({
  session,
  candidates,
}: Readonly<{ session: string; candidates: Dataset[] }>) {
  // hooks
  const { t, locale } = useI18n();
  const p = t.project;
  const [id, setId] = useState(candidates[0]?.id);

  // queries
  const { choose, isLoading } = useChooseDataset(session);
  const { pick } = usePickWorkspace();

  const date = (ms: number) =>
    new Date(ms).toLocaleDateString(locale, { month: "long", day: "numeric" });

  return (
    <Dialog
      title={p.pickTitle(candidates.length)}
      description={p.pickBody}
      onClose={() => {}}
      footer={
        <>
          <span className={`${styles.grow} ${styles.muted}`}>
            {p.pickLater}
          </span>
          <Button onClick={() => pick()}>{p.openProject}</Button>
          <Button
            variant="primary"
            disabled={!id}
            busy={isLoading}
            onClick={() => id && choose(id)}
          >
            {p.use}
          </Button>
        </>
      }
    >
      <div className={styles.options} role="radiogroup">
        {candidates.map((d) => (
          <Radio
            key={d.id}
            className={styles.option}
            name="dataset"
            checked={id === d.id}
            onChange={() => setId(d.id)}
            label={
              <span className={styles.grow}>
                <b>{d.name}</b>
                <small>{p.pickRow(date(d.createdAt), d.imageCount)}</small>
              </span>
            }
          />
        ))}
      </div>
    </Dialog>
  );
}
