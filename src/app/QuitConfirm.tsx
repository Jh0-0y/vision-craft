import { useEffect, useState } from "react";

import {
  JOB_PROGRESS_EVENT,
  type RunProgress,
} from "@/domain/training/apis/run.dto";
import call from "@/shared/api";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { QUIT_AT_START, type QuitAt, quitAt } from "@/utils/trainingRun";

import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

/** Rust asks here when the user quits while training runs (`app/quit.rs`); H12q. */
export default function QuitConfirm() {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [at, setAt] = useState<QuitAt>(QUIT_AT_START);

  useEffect(() => {
    const unQuit = getCurrentWebviewWindow().listen(
      "app://quit-requested",
      () => setAsking(true),
    );
    const unProgress = listen<RunProgress>(JOB_PROGRESS_EVENT, (e) =>
      setAt((a) => quitAt(a, e.payload)),
    );
    return () => {
      void unQuit.then((fn) => fn());
      void unProgress.then((fn) => fn());
    };
  }, []);

  if (!asking) {
    return null;
  }

  return (
    <Dialog
      kind="alert"
      title={t.quit.title}
      description={
        at.done !== null
          ? t.quit.withCheckpoint(at.epoch, at.done + 1)
          : t.quit.noCheckpoint
      }
      onClose={() => !stopping && setAsking(false)}
      footer={
        <>
          <Button disabled={stopping} onClick={() => setAsking(false)}>
            {t.quit.cancel}
          </Button>
          <Button
            variant="destructive"
            disabled={stopping}
            onClick={() => {
              setStopping(true);
              void call("quit_after_stop");
            }}
          >
            {stopping ? t.quit.stopping : t.quit.confirm}
          </Button>
        </>
      }
    />
  );
}
