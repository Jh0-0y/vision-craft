import { useState } from "react";

import appIcon from "@/assets/appicon/inapp-M.svg";
import NewProjectSheet from "@/domain/workspace/components/NewProjectSheet";
import styles from "@/domain/workspace/components/Workspace.module.css";
import {
  useForgetRecent,
  useOpenProject,
  usePickWorkspace,
  useRecentProjects,
} from "@/domain/workspace/queries/workspace";
import ErrorAlert from "@/shared/components/error/ErrorAlert";
import Button from "@/shared/components/ui/Button";
import { Note } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import { NotificationBell } from "@/shared/components/ui/NotificationCenter";
import TitleBar from "@/shared/components/ui/TitleBar";
import useMenuEvent, { MENU } from "@/shared/hooks/useMenuEvent";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { errorMessage } from "@/utils/errorMessage";

/** UI-01: no project open. `lost` is the remembered project that could not be opened. */
export default function Welcome({
  lost,
  onRetry,
}: Readonly<{ lost?: { path: string; code: string }; onRetry: () => void }>) {
  // hooks
  const { t } = useI18n();
  const p = t.project;
  const [sheet, setSheet] = useState<"empty" | "yolo" | null>(null);

  // queries
  const recent = useRecentProjects();
  const { pick } = usePickWorkspace();
  const { open } = useOpenProject();
  const forget = useForgetRecent();

  // File › New Project…, Open Project…, Start from YOLO Folder… before any project is open.
  useMenuEvent(MENU.command, (c) => {
    if (document.querySelector("dialog[open]")) return;
    if (c === "new_project") setSheet("empty");
    else if (c === "start_from_yolo") setSheet("yolo");
    else if (c === "open_project") pick();
  });

  return (
    <main className={styles.screen}>
      <TitleBar>
        <NotificationBell />
      </TitleBar>
      <div className={styles.center}>
        <div className={styles.welcome}>
          {lost && (
            <div className={styles.banner}>
              <Note
                tone="warning"
                actions={
                  <>
                    <Button onClick={onRetry}>{p.retry}</Button>
                    <Button onClick={() => pick()}>{p.locate}</Button>
                  </>
                }
              >
                {lost.code === "WORKSPACE_NOT_FOUND"
                  ? p.lastMissing(baseName(lost.path))
                  : errorMessage({ code: lost.code, message: "" }, t.errors)}
              </Note>
            </div>
          )}
          <img className={styles.appIcon} src={appIcon} alt="" />
          <h1>VisionCraft</h1>
          <ol className={styles.steps} aria-label={p.stepsLabel}>
            {p.steps.map((s, i) => (
              <li
                key={s}
                className={i === 0 ? styles.on : undefined}
                aria-current={i === 0 ? "step" : undefined}
              >
                <i>{i + 1}</i>
                {s}
              </li>
            ))}
          </ol>
          <p>{p.welcomeBody}</p>
          {/* The sheet shows its own failures. */}
          {!sheet && <ErrorAlert />}
          <div className={styles.actions}>
            <Button
              variant="primary"
              icon="folder-plus"
              autoFocus
              onClick={() => setSheet("empty")}
            >
              {p.newProject}
            </Button>
            <Button icon="folder-open" onClick={() => pick()}>
              {p.openProject}
            </Button>
            <Button icon="database-plus" onClick={() => setSheet("yolo")}>
              {p.fromYolo}
            </Button>
          </div>
          {recent.length > 0 && (
            <section className={styles.recent}>
              <h4>{p.recent}</h4>
              {recent.map((r) =>
                r.missing ? (
                  <div
                    key={r.path}
                    className={`${styles.row} ${styles.missing}`}
                  >
                    <Icon name="folder-x" size="md" />
                    <span className={styles.grow}>
                      <b>{r.name}</b>
                      <small>{p.missing(r.path)}</small>
                    </span>
                    <Button variant="plain" onClick={() => forget(r.path)}>
                      {p.remove}
                    </Button>
                  </div>
                ) : (
                  <button
                    key={r.path}
                    type="button"
                    className={styles.row}
                    onClick={() => open(r.path)}
                  >
                    <Icon name="folder" size="md" />
                    <span className={styles.grow}>
                      <b>{r.name}</b>
                      <small>{r.path}</small>
                    </span>
                  </button>
                ),
              )}
            </section>
          )}
        </div>
      </div>
      {sheet && (
        <NewProjectSheet
          yolo={sheet === "yolo"}
          onClose={() => setSheet(null)}
        />
      )}
    </main>
  );
}

function baseName(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}
