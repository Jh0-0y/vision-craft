import { useEffect, useState } from "react";

import {
  JOB_PROGRESS_EVENT,
  type RunProgress,
} from "@/domain/training/apis/run.dto";
import call from "@/shared/api";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

/** Rust asks here when the user quits while training runs (`app/quit.rs`); H12q. */
export default function QuitConfirm() {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  const [stopping, setStopping] = useState(false);
  // The epoch running now and the last one finished (resume starts after it).
  const [at, setAt] = useState<{ epoch: number; done: number | null }>({
    epoch: 1,
    done: null,
  });

  useEffect(() => {
    const unQuit = getCurrentWebviewWindow().listen(
      "app://quit-requested",
      () => setAsking(true),
    );
    const unProgress = listen<RunProgress>(JOB_PROGRESS_EVENT, (e) => {
      const p = e.payload;
      if (p.epoch_end !== undefined) {
        setAt((a) => ({ ...a, done: p.epoch_end! }));
      } else if (p.epoch !== undefined) {
        // A resumed run's first epoch follows a checkpoint this window never saw end.
        setAt((a) => ({
          epoch: p.epoch!,
          done: a.done ?? (p.epoch! > 1 ? p.epoch! - 1 : null),
        }));
      }
    });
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
