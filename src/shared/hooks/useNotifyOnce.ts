import { useEffect, useEffectEvent } from "react";

import type { NotifyState } from "@/shared/store/notify/notify.state";
import { useStore } from "@/shared/store/rootStore";

// Ended-job objects already announced; also absorbs StrictMode's second effect run.
const sent = new WeakSet<object>();

/** Sends `make()` to the inbox once per ended-job object `end` (null: nothing ended yet). */
export default function useNotifyOnce(
  end: object | null | undefined,
  make: () => Parameters<NotifyState["notify"]>[0],
  how?: Parameters<NotifyState["notify"]>[1],
) {
  const notify = useStore((s) => s.notify);
  const send = useEffectEvent((e: object) => {
    if (sent.has(e)) return;
    sent.add(e);
    notify(make(), how);
  });
  useEffect(() => {
    if (end) send(end);
  }, [end]);
}
