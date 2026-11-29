import { useState } from "react";

import type { Dataset } from "@/domain/dataset/apis/dataset.dto";
import { useChooseDataset } from "@/domain/dataset/queries/dataset";
import { usePickWorkspace } from "@/domain/workspace/queries/workspace";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Group, RadioRow } from "@/shared/components/ui/DialogParts";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** UI-06: an older folder with data in more than one dataset (ADR-012 decision 4). The project
 * can't be used until one is picked, so the sheet has no Cancel: Esc does nothing and the way
 * out is opening another project. */
export default function PickDataset({
  session,
  candidates,
}: Readonly<{ session: string; candidates: Dataset[] }>) {
  // hooks
  const { t } = useI18n();
  const p = t.project;
  const [id, setId] = useState(candidates[0]?.id);

  // queries
  const { choose, isLoading } = useChooseDataset(session);
  const { pick } = usePickWorkspace();

  return (
    <Dialog
      size="sm"
      title={p.pickTitle(candidates.length)}
      description={p.pickBody}
      status={{ text: p.pickLater }}
      onClose={() => {}}
      footer={
        <>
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
      <Group>
        <DatasetRadios datasets={candidates} id={id} onPick={setId} />
      </Group>
    </Dialog>
  );
}

/** One radio row per dataset: name and date on the left, image count on the right (D3-06). */
export function DatasetRadios({
  datasets,
  id,
  onPick,
}: Readonly<{
  datasets: Dataset[];
  id: string | undefined;
  onPick: (id: string) => void;
}>) {
  const { t, locale } = useI18n();
  const date = (ms: number) =>
    new Date(ms).toLocaleDateString(locale, { month: "long", day: "numeric" });
  return (
    <div role="radiogroup">
      {datasets.map((d) => (
        <RadioRow
          key={d.id}
          name="dataset"
          checked={id === d.id}
          onChange={() => onPick(d.id)}
          label={d.name}
          help={date(d.createdAt)}
          value={t.project.imageCount(d.imageCount)}
        />
      ))}
    </div>
  );
}
