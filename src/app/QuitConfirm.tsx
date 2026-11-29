import { useEffect, useState } from "react";

import {
  JOB_PROGRESS_EVENT,
  type RunProgress,
} from "@/domain/training/apis/run.dto";
import call from "@/shared/api";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { Conseq } from "@/shared/components/ui/DialogParts";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { QUIT_AT_START, type QuitAt, quitAt } from "@/utils/trainingRun";

import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

type Asking = "train" | "autolabel" | "extract" | "download";

/** Rust asks here when the user quits while training, auto-label, frame extraction or a
 * download runs (`app/quit.rs`); H12q, UI-74, Q38. */
export default function QuitConfirm() {
  const { t } = useI18n();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [stopping, setStopping] = useState(false);
  const [at, setAt] = useState<QuitAt>(QUIT_AT_START);

  useEffect(() => {
    const unQuit = getCurrentWebviewWindow().listen<Asking>(
      "app://quit-requested",
      (e) => setAsking(e.payload),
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

  const other = asking === "train" ? null : t.quit.others[asking];

  return (
    <Dialog
      size="alert"
      title={other ? other.title : t.quit.askTitle}
      busy={stopping}
      onClose={() => !stopping && setAsking(null)}
      footer={
        <>
          <Button disabled={stopping} onClick={() => setAsking(null)}>
            {other ? other.cancel : t.quit.cancel}
          </Button>
          <Button
            variant="destructive"
            busy={stopping}
            onClick={() => {
              setStopping(true);
              void call("quit_after_stop");
            }}
          >
            {stopping ? t.quit.stoppingNow : t.quit.stopQuit}
          </Button>
        </>
      }
    >
      <Conseq
        rows={[
          other
            ? { icon: "check-circle", text: other.text }
            : at.done !== null
              ? {
                  icon: "check-circle",
                  text: t.quit.keepLine(at.done, at.done + 1),
                }
              : { icon: "info", text: t.quit.noneLine },
        ]}
      />
    </Dialog>
  );
}
