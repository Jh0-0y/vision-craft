import { useEffect } from "react";

import {
  type Downloads,
  type EngineInstall,
  useComponentRows,
} from "@/domain/components/queries/componentRows";
import type { EngineStatus } from "@/domain/engine/apis/engine.dto";
import styles from "@/domain/workspace/components/Workspace.module.css";
import Button from "@/shared/components/ui/Button";
import { Badge } from "@/shared/components/ui/Chip";
import { ProgressBar } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import { NotificationBell } from "@/shared/components/ui/NotificationCenter";
import TitleBar from "@/shared/components/ui/TitleBar";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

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
  const { rows, components, loaded } = useComponentRows(
    engine,
    engineInstall,
    downloads,
  );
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

  return (
    <main className={styles.screen}>
      <TitleBar>
        <NotificationBell />
      </TitleBar>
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
              size="lg"
              icon="download"
              autoFocus
              disabled={toGet.length === 0}
              onClick={() => toGet.forEach((r) => r.get())}
            >
              {p.getAll}
            </Button>
            <Button variant="plain" size="lg" onClick={onDone}>
              {p.skip}
            </Button>
          </div>
        </div>
      </div>
    </main>
  );
}
