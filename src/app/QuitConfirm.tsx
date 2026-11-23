import { useEffect, useState } from "react";

import call from "@/shared/api";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

/** Rust asks here when the user quits while training runs (`app/quit.rs`). */
export default function QuitConfirm() {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    const unlisten = getCurrentWebviewWindow().listen(
      "app://quit-requested",
      () => setAsking(true),
    );

    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  if (!asking) {
    return null;
  }

  return (
    <Dialog
      kind="alert"
      title={t.quit.title}
      onClose={() => setAsking(false)}
      footer={
        <>
          <Button onClick={() => setAsking(false)}>{t.quit.cancel}</Button>
          <Button
            variant="danger"
            onClick={() => {
              setAsking(false);
              void call("quit_after_stop");
            }}
          >
            {t.quit.confirm}
          </Button>
        </>
      }
    />
  );
}
