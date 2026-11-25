import { useEffect } from "react";

import type { ComponentState } from "@/domain/components/apis/components.dto";
import {
  type useDownloads,
  useComponents,
} from "@/domain/components/queries/components";
import type { EngineStatus } from "@/domain/engine/apis/engine.dto";
import type { useEngineInstall } from "@/domain/engine/queries/engine";
import styles from "@/domain/workspace/components/Workspace.module.css";
import Button from "@/shared/components/ui/Button";
import { Badge } from "@/shared/components/ui/Chip";
import { ProgressBar } from "@/shared/components/ui/Feedback";
import Icon, { type IconName } from "@/shared/components/ui/Icon";
import TitleBar from "@/shared/components/ui/TitleBar";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { formatBytes } from "@/utils/bytes";
import { errorMessage } from "@/utils/errorMessage";

type Downloads = ReturnType<typeof useDownloads>;
type EngineInstall = ReturnType<typeof useEngineInstall>;
type Row = {
  key: string;
  icon: IconName;
  name: string;
  meta: string;
  state: "ok" | "run" | "err" | "off" | "get";
  /** 0~1 for a download, null for the engine (uv gives lines, not a share). */
  share: number | null;
  line: string;
  error: string;
  resume: boolean;
  get: () => void;
  cancel: () => void;
};

/** UI-02: step 2 of a new project. Moves on by itself once nothing is left to get. */
export default function SetupComponents({
  engine,
  engineInstall,
  downloads,
  onDone,
}: Readonly<{
  engine: EngineStatus;
  engineInstall: EngineInstall;
  downloads: Downloads;
  onDone: () => void;
}>) {
  const { t } = useI18n();
  const p = t.project;
  const { components, loaded } = useComponents();
  const ffmpeg = components.find((c) => c.kind === "ffmpeg");
  const weight = components.find((c) => c.kind === "weight");

  const engineBusy = engine.installing || engineInstall.line !== null;
  const rows: Row[] = [
    {
      key: "engine",
      icon: "cpu",
      name: t.install.engine,
      meta: p.engineMeta(
        engine.downloadBytes === null ? "" : formatBytes(engine.downloadBytes),
      ),
      state:
        engine.installed && !engine.updateNeeded
          ? "ok"
          : engineBusy
            ? "run"
            : engineInstall.error
              ? "err"
              : engine.choice.variant === null
                ? "off"
                : "get",
      share: null,
      line: engineInstall.line || t.install.installing,
      error: engineInstall.error
        ? errorMessage(engineInstall.error, t.errors)
        : "",
      resume: false,
      get: () => engineInstall.install(engine.installed?.variant),
      cancel: engineInstall.cancel,
    },
    ...(
      [
        [ffmpeg, "film", "FFmpeg", p.ffmpegMeta],
        [weight, "download", p.weightsName, null],
      ] as const
    ).flatMap(([c, icon, name, meta]) =>
      c ? [componentRow(c, icon, name, meta)] : [],
    ),
  ];
  const allDone =
    components.length > 0 &&
    rows.every((r) => r.state === "ok" || r.state === "off");
  const toGet = rows.filter((r) => r.state === "get" || r.state === "err");

  useEffect(() => {
    if (!allDone) return;
    // A beat to see the last Installed badge (app.js getComp).
    const id = setTimeout(onDone, 500);
    return () => clearTimeout(id);
  }, [allDone, onDone]);

  // Not before the list: the Get All button would start disabled and miss its autofocus.
  if (!loaded) return null;

  function componentRow(
    c: ComponentState,
    icon: IconName,
    name: string,
    meta: ((size: string) => string) | null,
  ): Row {
    const prog = downloads.progress[c.name];
    const failed = downloads.failed[c.name];
    const total = prog?.total || c.bytes;
    const size = total > 0 ? formatBytes(total) : "";
    return {
      key: c.name,
      icon,
      name,
      meta: meta ? meta(size) : p.weightsMeta(c.name, size),
      state:
        c.installed === "yes"
          ? "ok"
          : prog
            ? "run"
            : failed
              ? "err"
              : c.installed === "unavailable"
                ? "off"
                : "get",
      share: prog && total > 0 ? prog.done / total : 0,
      line:
        prog && total > 0
          ? t.install.progress(formatBytes(prog.done), formatBytes(total))
          : "",
      error: failed ? errorMessage(failed, t.errors) : "",
      resume: c.installed === "partial",
      get: () => downloads.download(c.name),
      cancel: () => downloads.cancel(c.name),
    };
  }

  return (
    <main className={styles.screen}>
      <TitleBar />
      <div className={styles.center}>
        <div className={styles.welcome}>
          <ol className={styles.steps} aria-label={p.stepsLabel}>
            {p.steps.map((s, i) => (
              <li
                key={s}
                className={
                  i === 0 ? styles.done : i === 1 ? styles.on : undefined
                }
                aria-current={i === 1 ? "step" : undefined}
              >
                <i>{i === 0 ? <Icon name="check" size="sm" /> : i + 1}</i>
                {s}
              </li>
            ))}
          </ol>
          <h1 className={styles.setupTitle}>{p.setupTitle}</h1>
          <p>{p.setupBody}</p>
          <ul className={styles.comps} aria-label={p.setupList}>
            {rows.map((r) => (
              <li key={r.key} className={styles.comp}>
                <span
                  className={`${styles.compIcon} ${r.state === "ok" ? styles.ok : ""}`}
                >
                  <Icon name={r.icon} size="md" />
                </span>
                <span>
                  <b>{r.name}</b>
                  <span className={styles.muted}>{r.meta}</span>
                  {r.state === "err" && (
                    <span className={styles.compError} role="alert">
                      {r.error}
                    </span>
                  )}
                </span>
                <span className={styles.compSide}>
                  {r.state === "ok" && (
                    <Badge tone="ok">
                      <Icon name="check" size="sm" />
                      {t.install.installed}
                    </Badge>
                  )}
                  {r.state === "off" && (
                    <span className={styles.muted}>{t.install.comingSoon}</span>
                  )}
                  {r.state === "run" && (
                    <Button icon="close" onClick={r.cancel}>
                      {t.install.cancel}
                    </Button>
                  )}
                  {r.state === "err" && (
                    <Button icon="refresh" onClick={r.get}>
                      {t.install.retry}
                    </Button>
                  )}
                  {r.state === "get" && (
                    <Button icon="download" onClick={r.get}>
                      {r.resume ? t.install.resume : t.install.download}
                    </Button>
                  )}
                </span>
                {r.state === "run" && (
                  <div className={styles.compProg}>
                    {r.share === null ? (
                      <div
                        className={styles.indeterminate}
                        role="progressbar"
                        aria-label={r.name}
                      >
                        <i />
                      </div>
                    ) : (
                      <ProgressBar value={r.share} max={1} label={r.name} />
                    )}
                    <span className={styles.muted}>
                      {r.share === null ? "" : `${Math.round(r.share * 100)}%`}
                    </span>
                    <span className={`${styles.muted} ${styles.compLine}`}>
                      {r.line}
                    </span>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <div className={styles.actions}>
            <Button
              variant="primary"
              icon="download"
              autoFocus
              disabled={toGet.length === 0}
              onClick={() => toGet.forEach((r) => r.get())}
            >
              {p.getAll}
            </Button>
            <Button variant="plain" onClick={onDone}>
              {p.skip}
            </Button>
          </div>
        </div>
      </div>
    </main>
  );
}
