import { useState } from "react";

import type { Dataset } from "@/domain/dataset/apis/dataset.dto";
import styles from "@/domain/settings/components/SettingsScreen.module.css";
import { revealProject } from "@/domain/workspace/apis/workspace";
import {
  useChangeProjectLocation,
  useDeleteHiddenData,
  useHiddenSummary,
  useProjectFacts,
  useProjectLocation,
  useSwitchDataset,
  useWorkspace,
} from "@/domain/workspace/queries/workspace";
import Button from "@/shared/components/ui/Button";
import { useProject } from "@/domain/dataset/queries/dataset";
import { DatasetRadios } from "@/domain/workspace/components/PickDataset";
import Dialog from "@/shared/components/ui/Dialog";
import {
  Band,
  DeleteConseq,
  Group,
  Row,
} from "@/shared/components/ui/DialogParts";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { formatBytes } from "@/utils/bytes";
import { errorMessage } from "@/utils/errorMessage";

const isWindows = navigator.userAgent.includes("Windows");

/** UI-62: this project, where new projects go, the data it hides and its disk use. */
export default function ProjectTab() {
  // hooks
  const { t } = useI18n();
  const s = t.settings;

  // state
  const [switching, setSwitching] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // queries
  const { workspace } = useWorkspace();
  const open = workspace?.kind === "open";
  const location = useProjectLocation();
  const { change, isLoading: isChanging } = useChangeProjectLocation();
  const { hidden, disk } = useProjectFacts(open);

  const where = workspace && workspace.kind !== "none" ? workspace.path : "—";
  const newWhere = location ?? (location === null ? s.noLocation : " ");

  return (
    <>
      <Group title={s.groupLocation}>
        <Row label={s.thisProject} help={<Path value={where} />}>
          <Button disabled={!open} onClick={() => void revealProject()}>
            {isWindows ? s.revealWin : s.reveal}
          </Button>
        </Row>
        <Row
          label={s.newLocation}
          help={
            <>
              <Path value={newWhere} />
              {s.locationHelp}
            </>
          }
        >
          <Button busy={isChanging} onClick={change}>
            {s.change}
          </Button>
        </Row>
      </Group>
      {open && (
        <>
          <Group title={s.groupData}>
            {/* Nothing hidden: the row stays to say so, with no buttons (H10). */}
            <Row
              label={s.hiddenData}
              help={
                !hidden
                  ? " "
                  : hidden.length === 0
                    ? s.hiddenNone
                    : s.hiddenSome(
                        hidden.length,
                        hidden[0].name,
                        hidden[0].imageCount,
                      )
              }
            >
              {!!hidden?.length && (
                <Button onClick={() => setSwitching(true)}>
                  {s.switchData}
                </Button>
              )}
            </Row>
            <Row
              label={s.disk}
              help={
                disk && (
                  <>
                    {s.diskImages} {formatBytes(disk.images)}
                    {" · "}
                    {s.diskSets} {formatBytes(disk.trainingSets)}
                    {" · "}
                    {s.diskRuns} {formatBytes(disk.runs)}
                  </>
                )
              }
            >
              {disk && (
                <span className={styles.n}>
                  {formatBytes(disk.images + disk.trainingSets + disk.runs)}
                </span>
              )}
            </Row>
          </Group>
          {/* D3-17: what can't be undone sits apart, in a red box at the foot. */}
          {!!hidden?.length && (
            <Group title={s.groupDelete} danger>
              <Row
                label={s.hiddenData}
                help={s.hiddenSome(
                  hidden.length,
                  hidden[0].name,
                  hidden[0].imageCount,
                )}
              >
                <Button variant="danger" onClick={() => setDeleting(true)}>
                  {s.deleteHidden}
                </Button>
              </Row>
            </Group>
          )}
        </>
      )}
      {switching && hidden && open && (
        <SwitchData
          session={workspace.mediaSession}
          hidden={hidden}
          onClose={() => setSwitching(false)}
        />
      )}
      {deleting && !!hidden?.length && (
        <DeleteHidden hidden={hidden} onClose={() => setDeleting(false)} />
      )}
    </>
  );
}

/** D9-06: the path is the row's grey line, not a box beside the button. */
function Path({ value }: Readonly<{ value: string }>) {
  return (
    <span className={styles.path} data-selectable title={value}>
      {value}
    </span>
  );
}

/** Switch Data…: UI-06's choice, opened from Settings (ADR-012: the other data stays, hidden). */
function SwitchData({
  session,
  hidden,
  onClose,
}: Readonly<{ session: string; hidden: Dataset[]; onClose: () => void }>) {
  // hooks
  const { t, locale } = useI18n();
  const s = t.settings;
  const p = t.project;
  const [id, setId] = useState(hidden[0]?.id);

  // queries
  const project = useProject(session);
  const current = project?.kind === "ready" ? project.dataset : null;
  const { switchTo, isLoading, error } = useSwitchDataset();

  const date = (ms: number) =>
    new Date(ms).toLocaleDateString(locale, { month: "long", day: "numeric" });

  return (
    <Dialog
      size="sm"
      title={s.switchTitle}
      description={s.switchDesc}
      busy={isLoading}
      status={
        error
          ? { tone: "danger", text: s.switchFailed }
          : { text: s.switchStatus }
      }
      onClose={onClose}
      footer={
        <>
          <Button disabled={isLoading} onClick={onClose}>
            {p.cancel}
          </Button>
          <Button
            variant="primary"
            disabled={!id}
            busy={isLoading}
            onClick={() => id && switchTo(id, { onSuccess: onClose })}
          >
            {p.use}
          </Button>
        </>
      }
    >
      {error && (
        <Band tone="danger" title={s.switchFailTitle}>
          {errorMessage(error, t.errors)}
        </Band>
      )}
      {current && (
        <Group title={s.switchCurrent}>
          <Row label={current.name} help={date(current.createdAt)}>
            <span className={styles.help}>
              {p.imageCount(current.imageCount)} · {s.switchToHidden}
            </span>
          </Row>
        </Group>
      )}
      <Group title={s.switchHidden}>
        <DatasetRadios datasets={hidden} id={id} onPick={setId} />
      </Group>
    </Dialog>
  );
}

/** Delete… (H10): every hidden dataset at once, with ADR-014's rules for deleting images. */
function DeleteHidden({
  hidden,
  onClose,
}: Readonly<{ hidden: Dataset[]; onClose: () => void }>) {
  // hooks
  const { t } = useI18n();
  const s = t.settings;
  const [ids] = useState(() => hidden.map((d) => d.id));

  // queries
  const sum = useHiddenSummary(ids);
  const { remove, isDeleting, error } = useDeleteHiddenData();

  const why =
    error &&
    (error.code === "JOB_BUSY"
      ? t.images.deleteBusy
      : errorMessage(error, t.errors));

  return (
    <Dialog
      size="alert"
      warn="danger"
      title={s.deleteHiddenTitle(ids.length)}
      busy={isDeleting}
      onClose={onClose}
      footer={
        <>
          <Button disabled={isDeleting} onClick={onClose}>
            {t.project.cancel}
          </Button>
          <Button
            variant="destructive"
            busy={isDeleting}
            disabled={!sum || !!why}
            onClick={() => remove(ids, { onSuccess: onClose })}
          >
            {sum
              ? s.deleteHiddenButton(formatBytes(sum.bytes))
              : s.deleteHiddenConfirm}
          </Button>
        </>
      }
    >
      {error && (
        <Band
          tone={error.code === "JOB_BUSY" ? "warning" : "danger"}
          title={error.code === "JOB_BUSY" ? t.dialog.busyTitle : why}
        >
          {error.code === "JOB_BUSY" && t.dialog.busyText}
        </Band>
      )}
      <DeleteConseq
        gone={[
          hidden.map((d) => d.name).join(" · "),
          ...(sum
            ? [
                s.deleteHiddenGone(
                  sum.images,
                  sum.labeled,
                  sum.videos,
                  formatBytes(sum.bytes),
                ),
              ]
            : []),
        ]}
        keep={[
          ...(sum?.sets ? [s.deleteHiddenKeep(sum.sets, sum.models)] : []),
          t.images.deleteKeep,
        ]}
        note={!error && t.dialog.cantUndo}
      />
    </Dialog>
  );
}
