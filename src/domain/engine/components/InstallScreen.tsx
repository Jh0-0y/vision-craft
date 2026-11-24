import { useState } from "react";

import type { ComponentState } from "@/domain/components/apis/components.dto";
import type { useDownloads } from "@/domain/components/queries/components";
import {
  useComponents,
  useDeleteComponent,
} from "@/domain/components/queries/components";
import type { EngineStatus } from "@/domain/engine/apis/engine.dto";
import styles from "@/domain/engine/components/Install.module.css";
import {
  type useEngineInstall,
  useDeleteEngine,
} from "@/domain/engine/queries/engine";
import Button, { IconButton } from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { ProgressBar } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { formatBytes } from "@/utils/bytes";
import { errorMessage } from "@/utils/errorMessage";
import { byFamily } from "@/utils/weights";

type Downloads = ReturnType<typeof useDownloads>;
type EngineInstall = ReturnType<typeof useEngineInstall>;

/** F7 Setup page (S17, S17b, S17c and the Windows variants). */
export default function InstallScreen({
  engine,
  engineInstall,
  downloads,
  onCopy,
}: Readonly<{
  engine: EngineStatus | undefined;
  engineInstall: EngineInstall;
  downloads: Downloads;
  onCopy: () => void;
}>) {
  const { t } = useI18n();
  const { components } = useComponents();
  const weights = components.filter((c) => c.kind === "weight");
  const ffmpeg = components.find((c) => c.kind === "ffmpeg");

  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <h2>{t.install.title}</h2>
        <p>{t.install.intro}</p>
      </div>
      {engine && (
        <EngineCard
          engine={engine}
          engineInstall={engineInstall}
          onCopy={onCopy}
        />
      )}
      <section className={styles.card} aria-label={t.install.weights}>
        <Icon name="package" size="lg" />
        <div className={styles.body}>
          <b>{t.install.weights}</b>
          <p className={styles.desc}>{t.install.weightsDesc}</p>
        </div>
        <div className={styles.side}>
          <span className={styles.size}>{t.install.weightsSource}</span>
        </div>
        <div className={styles.wide}>
          <table className={styles.table} aria-label={t.install.weights}>
            {byFamily(weights).map(([family, ws]) => (
              <tbody key={family}>
                <tr>
                  <th colSpan={3} scope="rowgroup" className={styles.family}>
                    {family}
                  </th>
                </tr>
                {ws.map((w) => (
                  <WeightRow key={w.name} weight={w} downloads={downloads} />
                ))}
              </tbody>
            ))}
          </table>
        </div>
      </section>
      {ffmpeg && <FfmpegCard ffmpeg={ffmpeg} downloads={downloads} />}
      <p className={styles.foot}>
        <Icon name="info" size="sm" />
        {t.install.foot}
      </p>
    </div>
  );
}

function EngineCard({
  engine,
  engineInstall,
  onCopy,
}: Readonly<{
  engine: EngineStatus;
  engineInstall: EngineInstall;
  onCopy: () => void;
}>) {
  const { t } = useI18n();
  const { remove } = useDeleteEngine();
  const { choice, installed } = engine;
  const busy = engine.installing || engineInstall.line !== null;
  const mac = choice.reason === "old-macos" || choice.variant === "mac-arm64";
  const variant = installed?.variant ?? choice.variant;
  const kind =
    variant === "mac-arm64"
      ? "Mac · MPS"
      : variant === "win-cuda"
        ? "Windows · CUDA"
        : variant === "win-cpu"
          ? "Windows · CPU"
          : "Mac";
  const gpu = installed?.gpu ?? choice.gpu;

  let actions;
  let size = null;
  if (busy) {
    actions = (
      <>
        <div
          className={styles.busy}
          role="progressbar"
          aria-label={t.install.installing}
        >
          <i />
        </div>
        <Button onClick={engineInstall.cancel}>{t.install.cancel}</Button>
      </>
    );
    size = (
      <span className={`${styles.size} ${styles.line}`}>
        {engineInstall.line || t.install.installing}
      </span>
    );
  } else if (installed && engine.updateNeeded) {
    actions = (
      <>
        <span className={`${styles.chip} ${styles.warn}`}>
          <Icon name="alert-triangle" size="sm" />
          {t.install.updateNeededChip}
        </span>
        <Button
          variant="primary"
          icon="download"
          onClick={() => engineInstall.install(installed.variant)}
        >
          {t.install.update}
        </Button>
      </>
    );
  } else if (installed) {
    actions = (
      <>
        <span className={`${styles.chip} ${styles.ok}`}>
          <Icon name="check" size="sm" />
          {installed.variant === "win-cpu"
            ? `${t.install.installed} · CPU`
            : t.install.installed}
        </span>
        <Button icon="trash" onClick={remove}>
          {t.install.remove}
        </Button>
      </>
    );
  } else if (engineInstall.error) {
    actions = (
      <>
        <span className={`${styles.chip} ${styles.danger}`}>
          <Icon name="x-circle" size="sm" />
          {t.install.failed}
        </span>
        <Button
          variant="primary"
          icon="refresh"
          onClick={() => engineInstall.install()}
        >
          {t.install.retry}
        </Button>
      </>
    );
  } else {
    actions = (
      <Button
        variant="primary"
        icon="download"
        disabled={choice.variant === null}
        onClick={() => engineInstall.install()}
      >
        {choice.variant === "win-cpu" &&
        (choice.reason === "old-driver" || choice.reason === "old-gpu")
          ? t.install.cpuDownload
          : t.install.download}
      </Button>
    );
  }
  if (!busy && installed) {
    size = (
      <span className={styles.size}>
        {engine.updateNeeded && engine.downloadBytes !== null
          ? t.install.updateSize(
              formatBytes(engine.downloadBytes),
              formatBytes(engine.diskBytes),
            )
          : t.install.used(formatBytes(engine.diskBytes))}
      </span>
    );
  } else if (!busy && engine.downloadBytes !== null) {
    size = (
      <span className={styles.size}>
        {t.install.downloadSize(formatBytes(engine.downloadBytes))}
      </span>
    );
  }

  return (
    <section className={styles.card} aria-label={t.install.engine}>
      <Icon name="cpu" size="lg" />
      <div className={styles.body}>
        <b>{t.install.engine}</b>
        <p className={styles.desc}>{t.install.engineDesc}</p>
      </div>
      <div className={styles.side}>
        <div className={styles.acts}>{actions}</div>
        {size}
      </div>
      <div className={styles.wide}>
        {choice.reason === "old-macos" ? (
          <OldNote title={t.install.oldMacos} text={t.install.oldMacosNote} />
        ) : (
          <>
            <div className={styles.devrow}>
              <Icon
                name={mac ? "mps" : variant === "win-cpu" ? "cpu" : "gpu"}
                size="sm"
              />
              {mac ? t.install.fitsMac : t.install.fitsPc}
              <b>
                {kind}
                {installed && !mac ? ` ${t.install.installedTag}` : ""}
              </b>
              {gpu && <span>· {gpu}</span>}
              <span className={styles.grow} />
              <Button variant="plain" icon="copy" onClick={onCopy}>
                {t.install.copyStatus}
              </Button>
            </div>
            {!installed && choice.reason === "old-gpu" && (
              <OldNote
                title={t.install.oldGpu}
                text={t.install.oldGpuNote(gpu ?? "GPU")}
              />
            )}
            {!installed && choice.reason === "old-driver" && (
              <OldNote
                title={t.install.oldDriver}
                text={t.install.oldDriverNote}
              />
            )}
          </>
        )}
        {installed && engine.updateNeeded && (
          <div className={styles.hint}>
            <Icon name="alert-triangle" size="sm" />
            <span>
              {busy ? t.install.updateCancelNote : t.install.updateNote}
            </span>
          </div>
        )}
        {engineInstall.error && !busy && (
          <p className={styles.size}>{engineInstall.error.message}</p>
        )}
      </div>
    </section>
  );
}

function OldNote({ title, text }: Readonly<{ title: string; text: string }>) {
  return (
    <div className={styles.hint}>
      <Icon name="alert-triangle" size="sm" />
      <span>
        <b>{title}</b>
        <br />
        {text}
      </span>
    </div>
  );
}

/** S17: ffmpeg for video import, the latest build for this OS. "Coming soon" on other OSes. */
function FfmpegCard({
  ffmpeg,
  downloads,
}: Readonly<{ ffmpeg: ComponentState; downloads: Downloads }>) {
  const { t } = useI18n();
  const { remove } = useDeleteComponent();
  const { name, installed } = ffmpeg;
  const p = downloads.progress[name];
  const failed = p ? undefined : downloads.failed[name];

  let side;
  if (p) {
    side = (
      <>
        <span className={styles.bar}>
          <ProgressBar value={p.done} max={p.total} label={t.install.ffmpeg} />
        </span>
        {/* The size is known only after the source answers. */}
        {p.total > 0 && (
          <span className={styles.size}>
            {t.install.progress(formatBytes(p.done), formatBytes(p.total))}
          </span>
        )}
      </>
    );
  } else if (failed) {
    side = (
      <>
        <span
          className={`${styles.chip} ${failed.code === "NO_SPACE" ? styles.warn : styles.danger}`}
        >
          <Icon name="alert-triangle" size="sm" />
          {t.install.failed}
        </span>
        <Button
          variant="primary"
          icon="refresh"
          onClick={() => downloads.download(name)}
        >
          {t.install.retry}
        </Button>
      </>
    );
  } else if (installed === "yes") {
    side = (
      <>
        <span className={`${styles.chip} ${styles.ok}`}>
          <Icon name="check" size="sm" />
          {t.install.installed}
        </span>
        <Button onClick={() => remove(name)}>{t.install.remove}</Button>
      </>
    );
  } else if (installed === "unavailable") {
    side = <span className={styles.size}>{t.install.comingSoon}</span>;
  } else {
    side = (
      <Button icon="download" onClick={() => downloads.download(name)}>
        {installed === "partial" ? t.install.resume : t.install.download}
      </Button>
    );
  }

  return (
    <section className={styles.card} aria-label={t.install.ffmpeg}>
      <Icon name="film" size="lg" />
      <div className={styles.body}>
        <b>{t.install.ffmpeg}</b>
        <p className={styles.desc}>{t.install.ffmpegDesc}</p>
        {failed && (
          <p className={styles.desc} role="alert" title={failed.message}>
            {errorMessage(failed, t.errors)}
          </p>
        )}
      </div>
      <div className={styles.side}>{side}</div>
    </section>
  );
}

function WeightRow({
  weight,
  downloads,
}: Readonly<{ weight: ComponentState; downloads: Downloads }>) {
  const { t } = useI18n();
  const { remove } = useDeleteComponent();
  const { name, bytes, installed, have } = weight;
  // yolo26n → "YOLO26 n"
  const size = name.slice(-1);
  const label = `${name.slice(0, -1).toUpperCase()} ${size}`;
  const p = downloads.progress[name];
  const failed = downloads.failed[name];

  let state;
  if (p) {
    state = (
      <>
        <span className={styles.bar}>
          <ProgressBar value={p.done} max={p.total} label={label} />
        </span>
        <span className={styles.size}>
          {t.install.progress(formatBytes(p.done), formatBytes(bytes))}
        </span>
      </>
    );
  } else if (failed?.code === "NO_SPACE") {
    state = (
      <>
        <span className={`${styles.chip} ${styles.warn}`}>
          <Icon name="alert-triangle" size="sm" />
          {t.install.noSpace(formatBytes(bytes - have))}
        </span>
        <Button icon="refresh" onClick={() => downloads.download(name)}>
          {t.install.retry}
        </Button>
      </>
    );
  } else if (failed) {
    state = (
      <>
        <span
          className={`${styles.chip} ${styles.danger}`}
          title={t.install.resumeNote(formatBytes(have), formatBytes(bytes))}
        >
          <Icon name="x-circle" size="sm" />
          {t.install.failed}
        </span>
        <Button
          variant="primary"
          icon="refresh"
          onClick={() => downloads.download(name)}
        >
          {t.install.retry}
        </Button>
      </>
    );
  } else if (installed === "yes") {
    state = (
      <>
        <span className={`${styles.chip} ${styles.ok}`}>
          <Icon name="check" size="sm" />
          {t.install.received}
        </span>
        <IconButton
          icon="trash"
          label={t.install.removeNamed(label)}
          onClick={() => remove(name)}
        />
      </>
    );
  } else {
    state = (
      <Button icon="download" onClick={() => downloads.download(name)}>
        {installed === "partial" ? t.install.resume : t.install.download}
      </Button>
    );
  }

  return (
    <tr>
      <td>
        <b>{label}</b>{" "}
        <span className={styles.muted}>{t.install.weightSize[size] ?? ""}</span>
      </td>
      <td className={styles.num}>{formatBytes(bytes)}</td>
      <td className={styles.r}>
        <span className={styles.state}>{state}</span>
      </td>
    </tr>
  );
}

/** H15: switch the CPU build to the GPU build after a new driver arrived. */
export function SwitchBanner({
  engine,
  onSwitch,
}: Readonly<{ engine: EngineStatus | undefined; onSwitch: () => void }>) {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);

  if (
    !engine ||
    engine.installing ||
    engine.installed?.variant !== "win-cpu" ||
    engine.choice.variant !== "win-cuda"
  ) {
    return null;
  }

  return (
    <div className={styles.banner} role="status">
      <Icon name="gpu" size="sm" />
      <b>{t.install.switchTitle}</b>
      <span>{t.install.switchNote}</span>
      <span className={styles.grow} />
      <Button variant="primary" onClick={() => setAsking(true)}>
        {t.install.switchAction}
      </Button>
      {asking && (
        <Dialog
          kind="alert"
          title={t.install.switchAsk}
          description={t.install.switchBody}
          onClose={() => setAsking(false)}
          footer={
            <>
              <Button onClick={() => setAsking(false)}>
                {t.install.later}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setAsking(false);
                  onSwitch();
                }}
              >
                {t.install.switchConfirm}
              </Button>
            </>
          }
        />
      )}
    </div>
  );
}

/** S18b: the installed engine doesn't match this app; dismissible. */
export function UpdateBanner({
  engine,
  onOpen,
}: Readonly<{ engine: EngineStatus | undefined; onOpen: () => void }>) {
  const { t } = useI18n();
  const [closed, setClosed] = useState(false);

  if (!engine?.updateNeeded || engine.installing || closed) {
    return null;
  }

  return (
    <div className={styles.banner} role="status">
      <Icon name="info" size="sm" />
      <b>{t.install.updateTitle}</b>
      <span>{t.install.updateNote}</span>
      <span className={styles.grow} />
      <Button variant="primary" icon="package" onClick={onOpen}>
        {t.install.toInstall}
      </Button>
      <IconButton
        icon="close"
        label={t.install.close}
        onClick={() => setClosed(true)}
      />
    </div>
  );
}

/** S18a (H13): a training command without a usable engine. */
export function EngineMissingDialog({
  reason,
  onClose,
  onOpen,
}: Readonly<{
  reason: "train" | "data";
  onClose: () => void;
  onOpen: () => void;
}>) {
  const { t } = useI18n();

  return (
    <Dialog
      kind="alert"
      title={t.install.missingTitle}
      description={
        reason === "data" ? t.install.missingData : t.install.missingTrain
      }
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t.install.close}</Button>
          <Button variant="primary" icon="package" onClick={onOpen}>
            {t.install.toInstall}
          </Button>
        </>
      }
    />
  );
}
