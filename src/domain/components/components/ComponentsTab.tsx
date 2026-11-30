import { Fragment, useEffect, useRef, useState } from "react";

import type { ComponentState } from "@/domain/components/apis/components.dto";
import {
  type ComponentRow,
  type Downloads,
  useComponentRows,
} from "@/domain/components/queries/componentRows";
import {
  useDeleteComponent,
  useDownloads,
} from "@/domain/components/queries/components";
import type { EngineStatus } from "@/domain/engine/apis/engine.dto";
import {
  useDeleteEngine,
  useEngineInstall,
  useEngineStatus,
} from "@/domain/engine/queries/engine";
import cs from "@/domain/components/components/ComponentsTab.module.css";
import styles from "@/domain/settings/components/SettingsScreen.module.css";
import Button from "@/shared/components/ui/Button";
import { Badge } from "@/shared/components/ui/Chip";
import Dialog from "@/shared/components/ui/Dialog";
import {
  Conseq,
  DeleteConseq,
  Group,
  Inset,
  Row,
} from "@/shared/components/ui/DialogParts";
import { ProgressBar } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { formatBytes } from "@/utils/bytes";
import { errorMessage } from "@/utils/errorMessage";
import { byFamily } from "@/utils/weights";

const SIZES = ["n", "s", "m", "l", "x"] as const;

/** The base models request last scrolled to, so coming back to the tab does not scroll again. */
let shownWeights = 0;

/** UI-64 (and 64a on Windows with NVIDIA): the engine, FFmpeg and the base models. `toWeights`
 * goes up when the Models page asks for the base models group (D9b-04). */
export default function ComponentsTab({
  toWeights = 0,
}: Readonly<{ toWeights?: number }>) {
  const { t } = useI18n();
  const { engine } = useEngineStatus();

  if (!engine) {
    return (
      <span className={styles.load} aria-label={t.install.installing}>
        <i className={styles.spinner} />
      </span>
    );
  }
  return <Cards engine={engine} toWeights={toWeights} />;
}

type Confirm = { kind: "remove"; row: ComponentRow; meta: string } | "gpu";

function Cards({
  engine,
  toWeights,
}: Readonly<{ engine: EngineStatus; toWeights: number }>) {
  // hooks
  const { t } = useI18n();
  const s = t.settings;
  const weightsRef = useRef<HTMLDivElement>(null);

  // state
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  // queries: install and download events reach every window, so this one follows the main
  // window's too; it sends no notifications (the main window does).
  const engineInstall = useEngineInstall(undefined, engine.downloadBytes);
  const downloads = useDownloads();
  const { rows, components } = useComponentRows(
    engine,
    engineInstall,
    downloads,
  );
  const { remove: removeEngine } = useDeleteEngine();
  const { remove: removeComponent } = useDeleteComponent();

  const { choice, installed } = engine;
  const variant = installed?.variant ?? choice.variant;
  const build =
    variant === "mac-arm64"
      ? s.macBuild
      : variant === "win-cuda"
        ? s.gpuBuild
        : s.cpuBuild;
  const busy = engine.installing || engineInstall.line !== null;
  const canSwitch =
    !busy && choice.variant === "win-cuda" && installed?.variant === "win-cpu";
  const oldDriver =
    choice.reason === "old-driver" && installed?.variant === "win-cpu";
  const gpuSize = engine.downloadBytes ? formatBytes(engine.downloadBytes) : "";
  const engineSize = installed ? formatBytes(engine.diskBytes) : gpuSize;

  const cards = rows.filter((r) => r.key === "engine" || r.name === "FFmpeg");
  const ffmpeg = components.find((c) => c.kind === "ffmpeg");
  const weights = components.filter((c) => c.kind === "weight");
  const hasWeights = weights.length > 0;

  // D9b-04: from the Models page, scroll to the base models group and focus it.
  useEffect(() => {
    const el = weightsRef.current;
    if (!el || toWeights === shownWeights) return;
    shownWeights = toWeights;
    el.scrollIntoView({ block: "start" });
    el.focus();
  }, [toWeights, hasWeights]);

  return (
    <>
      <Group>
        {cards.map((r) => {
          const isEngine = r.key === "engine";
          const meta = isEngine
            ? [build, engineSize].filter(Boolean).join(" · ")
            : ffmpeg && ffmpeg.bytes > 0
              ? formatBytes(ffmpeg.bytes)
              : "";
          return (
            <Fragment key={r.key}>
              <Row
                label={r.name}
                help={
                  <>
                    {meta}
                    {isEngine && canSwitch && (
                      <>
                        {" · "}
                        <span className={styles.acc}>{s.gpuAvailable}</span>
                      </>
                    )}
                    {isEngine && r.state === "ok" && oldDriver && (
                      <span className={styles.warnl}>
                        <Icon name="alert-triangle" size="sm" />
                        {s.oldDriver}
                      </span>
                    )}
                  </>
                }
                error={r.state === "err" ? r.error : undefined}
              >
                <span className={styles.side}>
                  {r.state === "ok" && (
                    <>
                      <Badge tone="ok">
                        <Icon name="check" size="sm" />
                        {s.installed}
                      </Badge>
                      {isEngine && (canSwitch || oldDriver) && (
                        <Button
                          variant="primary"
                          disabled={!canSwitch}
                          onClick={() => setConfirm("gpu")}
                        >
                          {s.switchGpu}
                        </Button>
                      )}
                      <Button
                        variant="plain"
                        onClick={() =>
                          setConfirm({ kind: "remove", row: r, meta })
                        }
                      >
                        {s.remove}
                      </Button>
                    </>
                  )}
                  {r.state === "get" && (
                    <>
                      <Badge tone="warn">
                        {isEngine && engine.updateNeeded
                          ? t.install.updateNeededChip
                          : s.needed}
                      </Badge>
                      <Button variant="primary" icon="download" onClick={r.get}>
                        {r.resume ? t.install.resume : s.get}
                      </Button>
                    </>
                  )}
                  {r.state === "run" && (
                    <Button onClick={r.cancel}>{t.install.cancel}</Button>
                  )}
                  {r.state === "err" && (
                    <Button icon="refresh" onClick={r.get}>
                      {t.install.retry}
                    </Button>
                  )}
                  {r.state === "off" && (
                    <span className={styles.muted}>{t.install.comingSoon}</span>
                  )}
                </span>
              </Row>
              {r.state === "run" && (
                <Inset>
                  <div className={styles.prog}>
                    <ProgressBar value={r.share} max={1} label={r.name} />
                    <span className={styles.n}>
                      {r.share === null ? "" : `${Math.round(r.share * 100)}%`}
                    </span>
                    <span className={styles.meta}>{r.line}</span>
                  </div>
                </Inset>
              )}
            </Fragment>
          );
        })}
      </Group>
      {hasWeights && (
        <div ref={weightsRef} tabIndex={-1} className={cs.target}>
          <Group title={s.startWeights} extra={s.startWeightsHelp}>
            <Weights weights={weights} downloads={downloads} />
          </Group>
        </div>
      )}
      {confirm === "gpu" && (
        <Dialog
          size="alert"
          title={s.switchGpuTitle}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <Button onClick={() => setConfirm(null)}>
                {t.install.cancel}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  engineInstall.install("win-cuda");
                  setConfirm(null);
                }}
              >
                {gpuSize ? s.switchGpuConfirm(gpuSize) : s.switchGpu}
              </Button>
            </>
          }
        >
          <Conseq
            rows={[
              { icon: "gpu", text: t.install.gpuFound },
              { icon: "download", text: t.install.gpuGet(gpuSize) },
              { icon: "alert-triangle", text: t.install.gpuBlocks },
            ]}
          />
        </Dialog>
      )}
      {confirm && confirm !== "gpu" && (
        <Dialog
          size="alert"
          warn="danger"
          title={
            confirm.row.key === "engine" ? s.removeEngineAsk : s.removeFfmpegAsk
          }
          onClose={() => setConfirm(null)}
          footer={
            <>
              <Button onClick={() => setConfirm(null)}>
                {t.install.cancel}
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  if (confirm.row.key === "engine") removeEngine();
                  else removeComponent(confirm.row.key);
                  setConfirm(null);
                }}
              >
                {confirm.row.key === "engine"
                  ? s.removeEngineButton
                  : s.removeFfmpegButton}
              </Button>
            </>
          }
        >
          <DeleteConseq
            gone={[
              [confirm.row.name, confirm.meta].filter(Boolean).join(" · "),
            ]}
            keep={[
              confirm.row.key === "engine"
                ? s.removeEngineKeep
                : s.removeFfmpegKeep,
            ]}
          />
        </Dialog>
      )}
    </>
  );
}

/** Base models: a family per row, a chip per size (✓ downloaded, ↓ get). Failures show under it. */
function Weights({
  weights,
  downloads,
}: Readonly<{ weights: ComponentState[]; downloads: Downloads }>) {
  const { t } = useI18n();
  const s = t.settings;
  const failed = weights.filter((w) => downloads.failed[w.name]);

  return (
    <>
      {byFamily(weights).map(([family, ws]) => (
        <Row key={family} label={family}>
          <span className={cs.chips}>
            {SIZES.map((z) => {
              const w = ws.find((x) => x.name.endsWith(z));
              return (
                w && <WeightChip key={z} size={z} w={w} downloads={downloads} />
              );
            })}
          </span>
        </Row>
      ))}
      {failed.length > 0 && (
        <Inset>
          {failed.map((w) => (
            <div key={w.name} className={styles.errl} role="alert">
              <Icon name="alert-circle" size="sm" />
              {s.weightFailed(
                w.name,
                errorMessage(downloads.failed[w.name], t.errors),
              )}
            </div>
          ))}
        </Inset>
      )}
    </>
  );
}

function WeightChip({
  size,
  w,
  downloads,
}: Readonly<{ size: string; w: ComponentState; downloads: Downloads }>) {
  const { t } = useI18n();
  const prog = downloads.progress[w.name];

  if (w.installed === "yes") {
    return (
      <span
        className={`${cs.chip} ${cs.ok}`}
        role="img"
        aria-label={`${w.name} ${t.settings.installed}`}
      >
        <Icon name="check" size="sm" />
        {size}
      </span>
    );
  }
  if (prog) {
    const total = prog.total || w.bytes;
    const share = total > 0 ? prog.done / total : 0;
    return (
      <span className={cs.chip} role="img" aria-label={w.name}>
        {size} {`${Math.round(share * 100)}%`}
      </span>
    );
  }
  const failed = !!downloads.failed[w.name];
  const label = failed
    ? t.install.retry
    : w.installed === "partial"
      ? t.install.resume
      : t.settings.get;
  return (
    <button
      type="button"
      className={cs.chip}
      aria-label={`${label} ${w.name}`}
      title={label}
      onClick={() => downloads.download(w.name)}
    >
      <Icon name={failed ? "refresh" : "download"} size="sm" />
      {size}
    </button>
  );
}
